import { createHmac, timingSafeEqual } from "crypto";
import { deductOrderStock } from "@/lib/razorpay.server";

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

type RazorpayEvent = {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
      };
    };
  };
};

/**
 * Razorpay webhook endpoint (payment.captured).
 *
 * This is the primary path for order completion: it runs server-side, so the
 * order is placed even if the customer closes the tab after paying. The
 * browser callback in placePaidOrder remains as an idempotent backup.
 */
export async function handleRazorpayWebhook(request: Request): Promise<Response> {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("RAZORPAY_WEBHOOK_SECRET is not set — webhook rejected");
    return new Response("Webhook secret not configured", { status: 500 });
  }

  // Razorpay signs the RAW body — verify before parsing.
  const body = await request.text();
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");
  const signatureBuf = Buffer.from(signature, "hex");
  if (expectedBuf.length !== signatureBuf.length || !timingSafeEqual(expectedBuf, signatureBuf)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let event: RazorpayEvent;
  try {
    event = JSON.parse(body) as RazorpayEvent;
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  if (event.event !== "payment.captured" && event.event !== "payment.failed") {
    return new Response("ok", { status: 200 });
  }

  const p = event.payload?.payment?.entity;
  if (!p?.id || !p.order_id || typeof p.amount !== "number") {
    return new Response("ok", { status: 200 });
  }

  const admin = await getAdminClient();

  // Payment failed (bank error, wrong OTP, etc.) — mark the placeholder so it
  // can never be mistaken for a real order. Never touch an already-paid order.
  if (event.event === "payment.failed") {
    const { error: fErr } = await admin
      .from("orders")
      .update({ payment_status: "failed" })
      .eq("razorpay_order_id", p.order_id)
      .eq("payment_status", "pending");
    if (fErr) {
      console.error("WEBHOOK: failed to mark payment failed", fErr);
      return new Response("error", { status: 500 });
    }
    return new Response("ok", { status: 200 });
  }

  const { data: order, error: fErr } = await admin
    .from("orders")
    .select("id, order_number, total, payment_status")
    .eq("razorpay_order_id", p.order_id)
    .maybeSingle();

  if (fErr) {
    console.error("WEBHOOK: failed to load order", fErr);
    return new Response("error", { status: 500 }); // Razorpay retries
  }

  // No order for this payment, or it's already completed (browser callback or
  // an earlier delivery) — idempotent success.
  if (!order || order.payment_status === "paid") {
    return new Response("ok", { status: 200 });
  }

  // Verify the money matches what we asked for before marking anything paid.
  if (p.currency !== "INR" || p.amount !== Math.round(Number(order.total) * 100)) {
    console.error("WEBHOOK: amount mismatch — NOT marking paid", { payment: p, order });
    return new Response("amount mismatch", { status: 500 });
  }

  // Atomically claim the order: only one of {webhook, browser} can flip
  // pending → paid, so the two paths can never both process it.
  const { data: updatedRows, error: uErr } = await admin
    .from("orders")
    .update({
      status: "paid",
      payment_status: "paid",
      payment_method: "razorpay",
      razorpay_payment_id: p.id,
    })
    .eq("id", order.id)
    .in("payment_status", ["pending", "failed"])
    .select("id, order_number");

  if (uErr) {
    console.error("WEBHOOK: failed to mark order paid", uErr);
    return new Response("error", { status: 500 });
  }
  if (!updatedRows || updatedRows.length === 0) {
    // Browser callback won the race — nothing left to do.
    return new Response("ok", { status: 200 });
  }

  try {
    await deductOrderStock(admin, order.id);
  } catch (stockErr) {
    // Money is captured and the order is saved — never fail the webhook over
    // stock; log loudly so it can be handled manually.
    console.error("WEBHOOK: stock deduction failed for paid order", order.order_number, stockErr);
  }

  return new Response("ok", { status: 200 });
}
