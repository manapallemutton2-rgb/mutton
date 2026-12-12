import { createServerFn } from "@tanstack/react-start";
import { createHmac, timingSafeEqual } from "crypto";
import { calculatePriceBreakdown } from "@/lib/pricing";

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

type Admin = Awaited<ReturnType<typeof getAdminClient>>;

type OrderItemInput = {
  product_id: string;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

type OrderInput = {
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  packing_note: string | null;
  community_id: string;
  block_id: string;
  community_name: string;
  block_name: string;
  total: number;
};

type PaymentInput = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

const UNIT_TO_KG: Record<string, number> = {
  "500g": 0.5,
  "750g": 0.75,
  "1kg": 1,
  kg: 1,
};

function getRazorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new Error("Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.");
  }
  return { keyId, keySecret };
}

type NormalizedItem = {
  product_id: string;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

/**
 * Validates cart items against the products table and computes the subtotal
 * from CURRENT database prices — the client-supplied prices/amount are never
 * trusted for charging. Mirrors the client-side pricing exactly
 * (product-sizes multiplier + Math.round).
 */
async function validateItemsAndPrice(
  admin: Admin,
  items: OrderItemInput[],
): Promise<{ subtotal: number; normalized: NormalizedItem[] }> {
  let subtotal = 0;
  const normalized: NormalizedItem[] = [];

  for (const item of items) {
    if (!item || typeof item.product_id !== "string" || !item.product_id) {
      throw new Error("Invalid cart item");
    }
    if (
      typeof item.quantity !== "number" ||
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new Error(`Invalid quantity for "${item.product_name}"`);
    }
    if (typeof item.unit !== "string" || !item.unit) {
      throw new Error(`Invalid unit for "${item.product_name}"`);
    }

    const { data: product, error } = await admin
      .from("products")
      .select("name, unit, stock, price")
      .eq("id", item.product_id)
      .single();

    if (error || !product) {
      throw new Error(`Product not found: ${item.product_name}`);
    }

    // The unit must belong to this product (stops price/stock tampering).
    let multiplier = 1;
    if (product.unit === "kg") {
      const m = UNIT_TO_KG[item.unit];
      if (m == null) {
        throw new Error(`Invalid unit for "${product.name}"`);
      }
      multiplier = m;
    } else if (item.unit !== product.unit) {
      throw new Error(`Invalid unit for "${product.name}"`);
    }

    // Price is always recomputed from the database, exactly like the UI does.
    const unitPrice =
      product.unit === "kg"
        ? Math.round(Number(product.price) * multiplier)
        : Math.round(Number(product.price));
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new Error(`Product "${product.name}" has an invalid price`);
    }
    subtotal += unitPrice * item.quantity;

    const isPiece = product.unit === "piece" || product.unit === "dozen" || product.unit === "tray";
    const convertedQty = isPiece ? item.quantity : item.quantity * (UNIT_TO_KG[item.unit] ?? 1);

    if (product.stock != null && product.stock < convertedQty) {
      throw new Error(`Insufficient stock for "${product.name}". Only ${product.stock} available.`);
    }

    normalized.push({
      product_id: item.product_id,
      product_name: product.name,
      unit: item.unit,
      price: unitPrice,
      quantity: item.quantity,
    });
  }

  return { subtotal, normalized };
}

const callRpc = (admin: Admin, fn: string, params: Record<string, unknown>) =>
  (
    admin as unknown as {
      rpc: (
        fn: string,
        params: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>;
    }
  ).rpc(fn, params);

/**
 * Deduct stock for every item of an order (reads order_items from the DB).
 * Restores anything already deducted if one of the items fails.
 * THROWS on failure — callers decide what to do with the (already paid) order.
 */
export async function deductOrderStock(admin: Admin, orderId: string): Promise<void> {
  const { data: rows, error } = await admin
    .from("order_items")
    .select("product_id, product_name, unit, quantity")
    .eq("order_id", orderId);
  if (error) {
    throw new Error(error.message);
  }
  if (!rows || rows.length === 0) return;

  const deducted: { product_id: string; quantity: number }[] = [];

  for (const item of rows) {
    const productId = item.product_id;
    if (!productId) continue;

    const { data: product } = await admin
      .from("products")
      .select("unit")
      .eq("id", productId)
      .single();

    const productUnit = product?.unit || "kg";
    const isPiece = productUnit === "piece" || productUnit === "dozen" || productUnit === "tray";
    const convertedQty = isPiece ? item.quantity : item.quantity * (UNIT_TO_KG[item.unit] ?? 1);

    const { data: updated, error: sErr } = await callRpc(admin, "deduct_product_stock", {
      p_product_id: productId,
      p_quantity: convertedQty,
    });

    if (sErr) {
      for (const d of deducted) {
        await callRpc(admin, "restore_product_stock", {
          p_product_id: d.product_id,
          p_quantity: d.quantity,
        });
      }
      throw new Error(`Stock error: ${(sErr as { message?: string })?.message || "Unknown"}`);
    }

    const result = Array.isArray(updated)
      ? (updated as Record<string, unknown>[])[0]
      : (updated as Record<string, unknown>);
    if (!result || !result.success) {
      for (const d of deducted) {
        await callRpc(admin, "restore_product_stock", {
          p_product_id: d.product_id,
          p_quantity: d.quantity,
        });
      }
      const productName = (result?.product_name as string) || item.product_name;
      throw new Error(
        `Insufficient stock for "${productName}". Only ${(result?.available ?? 0) as number} available.`,
      );
    }

    deducted.push({ product_id: productId, quantity: convertedQty });
  }
}

/** Row shape of public.pending_orders (pre-payment staging, no MM number). */
export type PendingRow = {
  id: string;
  razorpay_order_id?: string | null;
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  packing_note: string | null;
  community_id: string | null;
  block_id: string | null;
  community_name: string | null;
  block_name: string | null;
  total: number;
  /** jsonb column — validated with Array.isArray at runtime. */
  items: unknown;
  payment_status?: string;
};

/**
 * Creates the real order (+ items, MM number) from a claimed staging row.
 * Called exactly once per payment, after the atomic pending→completed claim,
 * from either the webhook or the browser callback — never both.
 * THROWS on failure; callers revert the staging claim so a retry can work.
 */
export async function createOrderFromPending(
  admin: Admin,
  pending: PendingRow,
  payment: { id: string; signature?: string | null },
): Promise<{ orderId: string; orderNumber: string }> {
  const { data: createdOrder, error: oErr } = await admin
    .from("orders")
    .insert({
      phone: pending.phone,
      customer_name: pending.customer_name,
      flat_no: pending.flat_no,
      alt_phone: pending.alt_phone,
      packing_note: pending.packing_note,
      community_id: pending.community_id,
      block_id: pending.block_id,
      community_name: pending.community_name ?? "",
      block_name: pending.block_name ?? "",
      total: Number(pending.total),
      status: "paid",
      payment_status: "paid",
      payment_method: "razorpay",
      razorpay_order_id: pending.razorpay_order_id ?? null,
      razorpay_payment_id: payment.id,
      razorpay_signature: payment.signature ?? null,
    })
    .select()
    .single();
  if (oErr || !createdOrder) {
    throw new Error(oErr?.message || "Failed to create order");
  }

  const items = Array.isArray(pending.items) ? (pending.items as NormalizedItem[]) : [];
  if (items.length > 0) {
    const { error: iErr } = await admin.from("order_items").insert(
      items.map((i) => ({
        order_id: createdOrder.id,
        product_id: i.product_id,
        product_name: i.product_name,
        unit: i.unit,
        price: i.price,
        quantity: i.quantity,
      })),
    );
    if (iErr) {
      // The payment is captured and the order exists — NEVER delete it.
      console.error("Failed to insert order items for paid order", createdOrder.order_number, iErr);
    }
  }

  return { orderId: createdOrder.id, orderNumber: createdOrder.order_number };
}

/**
 * Waits briefly for the paid order to appear — used when the OTHER path
 * (webhook vs browser) won the atomic claim and is mid-insert.
 * Returns the paid order, or null if it never showed up.
 */
export async function waitForPaidOrder(
  admin: Admin,
  razorpayOrderId: string,
  tries = 5,
  delayMs = 400,
): Promise<{ id: string; order_number: string } | null> {
  for (let i = 0; i < tries; i++) {
    const { data } = await admin
      .from("orders")
      .select("id, order_number, payment_status")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();
    if (data?.payment_status === "paid") {
      return { id: data.id, order_number: data.order_number };
    }
    if (i < tries - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return null;
}

export const createRazorpayOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { amount: number; items: OrderItemInput[]; order: OrderInput };
    if (!d || typeof d.amount !== "number" || !Number.isFinite(d.amount) || d.amount <= 0) {
      throw new Error("Invalid amount");
    }
    if (!Array.isArray(d.items) || d.items.length === 0) {
      throw new Error("Cart is empty");
    }
    const o = d.order;
    if (
      !o ||
      typeof o.phone !== "string" ||
      !o.phone.trim() ||
      typeof o.customer_name !== "string" ||
      !o.customer_name.trim() ||
      typeof o.flat_no !== "string" ||
      typeof o.community_id !== "string" ||
      typeof o.block_id !== "string"
    ) {
      throw new Error("Invalid order data");
    }
    return { amount: d.amount, items: d.items, order: o };
  })
  .handler(async ({ data }) => {
    const { keyId, keySecret } = getRazorpayCredentials();
    const admin = await getAdminClient();

    // Enforce the orders-open switch server-side too (the UI can be bypassed).
    const { data: openSetting } = await admin
      .from("settings")
      .select("value")
      .eq("key", "orders_open")
      .maybeSingle();
    if (openSetting?.value === "false") {
      throw new Error("Orders are currently closed");
    }

    // Validate items and compute the total from DB prices — the client's
    // amount is never trusted. Also re-checks stock before taking payment.
    const { subtotal, normalized } = await validateItemsAndPrice(admin, data.items);
    const serverTotal = calculatePriceBreakdown(subtotal).total;
    const amountPaise = Math.round(serverTotal * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      throw new Error("Invalid amount");
    }
    const receipt = `rcpt_${Date.now()}`;

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt,
        checkout_config_id: "config_U8Sx5GgMunQ348",
        notes: { source: "manapalle-products" },
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed to create Razorpay order: ${text}`);
    }

    const rzpOrder = (await res.json()) as {
      id: string;
      amount: number;
      currency: string;
    };

    // Save the attempt BEFORE taking payment so the payment.captured webhook
    // can complete it even if the browser never calls back. It goes to the
    // pending_orders staging table — the MM order number is only generated
    // when the real orders row is inserted after the money is confirmed, so
    // failed/abandoned payments never get an MM number.
    const stagingPayload = {
      phone: data.order.phone,
      customer_name: data.order.customer_name,
      flat_no: data.order.flat_no,
      alt_phone: data.order.alt_phone,
      packing_note: data.order.packing_note,
      community_id: data.order.community_id,
      block_id: data.order.block_id,
      community_name: data.order.community_name,
      block_name: data.order.block_name,
      total: serverTotal,
      items: normalized,
      razorpay_order_id: rzpOrder.id,
      payment_status: "pending",
    };

    const { error: sErr } = await admin.from("pending_orders").insert(stagingPayload);

    if (sErr) {
      const tableMissing = sErr.code === "42P01" || /does not exist/i.test(sErr.message || "");
      if (!tableMissing) {
        throw new Error(sErr.message);
      }

      // Migration 014 not applied yet — legacy fallback: placeholder row in
      // orders (gets an MM number up-front). Same behaviour as before.
      const { data: pendingOrder, error: pErr } = await admin
        .from("orders")
        .insert({
          phone: data.order.phone,
          customer_name: data.order.customer_name,
          flat_no: data.order.flat_no,
          alt_phone: data.order.alt_phone,
          packing_note: data.order.packing_note,
          community_id: data.order.community_id,
          block_id: data.order.block_id,
          community_name: data.order.community_name,
          block_name: data.order.block_name,
          total: serverTotal,
          status: "pending",
          payment_status: "pending",
          razorpay_order_id: rzpOrder.id,
        })
        .select()
        .single();

      if (pErr || !pendingOrder) {
        throw new Error(pErr?.message || "Failed to create order");
      }

      const { error: piErr } = await admin.from("order_items").insert(
        normalized.map((i) => ({
          order_id: pendingOrder.id,
          product_id: i.product_id,
          product_name: i.product_name,
          unit: i.unit,
          price: i.price,
          quantity: i.quantity,
        })),
      );
      if (piErr) {
        // No money has been taken yet — safe to roll back.
        await admin.from("orders").delete().eq("id", pendingOrder.id);
        throw new Error(piErr.message);
      }
    }

    return {
      orderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      keyId,
    };
  });

export const placePaidOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as {
      order: OrderInput;
      items: OrderItemInput[];
      payment: PaymentInput;
    };
    if (!d.order || !d.items || d.items.length === 0) {
      throw new Error("Invalid order data");
    }
    const p = d.payment;
    if (
      !p ||
      typeof p.razorpay_order_id !== "string" ||
      typeof p.razorpay_payment_id !== "string" ||
      typeof p.razorpay_signature !== "string"
    ) {
      throw new Error("Invalid payment details");
    }
    return d;
  })
  .handler(async ({ data }) => {
    const { keySecret } = getRazorpayCredentials();
    const { order, items, payment } = data;

    // Verify Razorpay signature.
    const expected = createHmac("sha256", keySecret)
      .update(`${payment.razorpay_order_id}|${payment.razorpay_payment_id}`)
      .digest("hex");

    const sigBuf = Buffer.from(payment.razorpay_signature, "hex");
    const expBuf = Buffer.from(expected, "hex");
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new Error("Payment verification failed");
    }

    const admin = await getAdminClient();

    // Preferred path: the attempt was saved in pending_orders before payment
    // (no MM number exists until the money is confirmed).
    const { data: staging, error: stgErr } = await admin
      .from("pending_orders")
      .select(
        "id, razorpay_order_id, phone, customer_name, flat_no, alt_phone, packing_note, community_id, block_id, community_name, block_name, total, items, payment_status",
      )
      .eq("razorpay_order_id", payment.razorpay_order_id)
      .maybeSingle();
    if (stgErr) {
      throw new Error(stgErr.message);
    }

    // Legacy placeholder row (created before migration 014 was applied).
    const { data: existingOrder } = await admin
      .from("orders")
      .select("id, order_number, payment_status, total")
      .eq("razorpay_order_id", payment.razorpay_order_id)
      .maybeSingle();

    // Idempotent: the webhook (or an earlier retry) may have already completed
    // this order — just report success so the customer still sees the
    // confirmation screen.
    if (existingOrder && existingOrder.payment_status === "paid") {
      return { success: true, orderNumber: existingOrder.order_number };
    }

    // The webhook claimed the staging row and is inserting the order right
    // now — wait for it instead of racing it.
    if (staging && staging.payment_status === "completed") {
      const won = await waitForPaidOrder(admin, payment.razorpay_order_id);
      if (won) {
        return { success: true, orderNumber: won.order_number };
      }
      throw new Error("Payment received — the order is being confirmed shortly");
    }

    // Prevent reuse of the same payment on a *different* order.
    const { data: reused } = await admin
      .from("orders")
      .select("id")
      .eq("razorpay_payment_id", payment.razorpay_payment_id)
      .maybeSingle();
    if (reused && reused.id !== existingOrder?.id) {
      throw new Error("This payment has already been used for an order");
    }

    // Verify the payment against Razorpay's records (amount, order, status).
    const { keyId } = getRazorpayCredentials();
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const pres = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.razorpay_payment_id)}`,
      { headers: { Authorization: `Basic ${auth}` } },
    );
    if (!pres.ok) {
      throw new Error("Could not verify payment with Razorpay");
    }
    const rzpPayment = (await pres.json()) as {
      id: string;
      order_id: string;
      amount: number;
      currency: string;
      status: string;
    };
    if (rzpPayment.id !== payment.razorpay_payment_id) {
      throw new Error("Payment verification failed");
    }
    if (rzpPayment.order_id !== payment.razorpay_order_id) {
      throw new Error("Payment does not belong to this order");
    }
    // Verify against the server-computed total (staging row first, then the
    // legacy placeholder); only fall back to the client total for payments
    // started before either existed.
    const expectedTotal = staging
      ? Number(staging.total)
      : existingOrder
        ? Number(existingOrder.total)
        : order.total;
    if (rzpPayment.currency !== "INR" || rzpPayment.amount !== Math.round(expectedTotal * 100)) {
      throw new Error("Payment amount mismatch");
    }

    // If the payment is only "authorized" (account auto-capture off), capture
    // it explicitly so the money actually settles.
    if (rzpPayment.status === "authorized") {
      const capRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.razorpay_payment_id)}/capture`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      if (capRes.ok) {
        const cap = (await capRes.json()) as { status?: string };
        if (cap.status) rzpPayment.status = cap.status;
      }
    }

    if (rzpPayment.status !== "captured") {
      throw new Error(`Payment not completed (status: ${rzpPayment.status})`);
    }

    let orderNumber: string;
    let orderId: string;

    if (staging) {
      // Atomic claim on the staging row: only one of {webhook, browser} can
      // flip pending/failed → completed, so the order is created exactly once
      // (and orders.razorpay_order_id is UNIQUE as a final backstop).
      const { data: claimed, error: cErr } = await admin
        .from("pending_orders")
        .update({
          payment_status: "completed",
          razorpay_payment_id: payment.razorpay_payment_id,
        })
        .eq("id", staging.id)
        .in("payment_status", ["pending", "failed"])
        .select("id");
      if (cErr) {
        throw new Error(cErr.message);
      }

      if (!claimed || claimed.length === 0) {
        // The webhook won the race — wait for its order to appear.
        const won = await waitForPaidOrder(admin, payment.razorpay_order_id);
        if (won) {
          return { success: true, orderNumber: won.order_number };
        }
        throw new Error("Payment received — the order is being confirmed shortly");
      }

      try {
        const created = await createOrderFromPending(admin, staging, {
          id: payment.razorpay_payment_id,
          signature: payment.razorpay_signature,
        });
        orderId = created.orderId;
        orderNumber = created.orderNumber;
      } catch (createErr) {
        // Undo the claim so the webhook (or a retry) can create the order.
        await admin
          .from("pending_orders")
          .update({ payment_status: "pending" })
          .eq("id", staging.id)
          .eq("payment_status", "completed");
        throw createErr;
      }
    } else if (existingOrder) {
      // Mark the pre-created order as paid. The `.eq("payment_status",
      // "pending")` makes this an atomic claim — if the webhook won the race
      // we get 0 rows back and just report success.
      const { data: updatedRows, error: uErr } = await admin
        .from("orders")
        .update({
          status: "paid",
          payment_status: "paid",
          payment_method: "razorpay",
          razorpay_payment_id: payment.razorpay_payment_id,
          razorpay_signature: payment.razorpay_signature,
        })
        .eq("id", existingOrder.id)
        .in("payment_status", ["pending", "failed"])
        .select("id, order_number");

      if (uErr) {
        throw new Error(uErr.message);
      }
      if (!updatedRows || updatedRows.length === 0) {
        const { data: cur } = await admin
          .from("orders")
          .select("id, order_number, payment_status")
          .eq("razorpay_order_id", payment.razorpay_order_id)
          .maybeSingle();
        if (cur?.payment_status === "paid") {
          return { success: true, orderNumber: cur.order_number };
        }
        throw new Error("Failed to update order");
      }
      orderId = updatedRows[0].id;
      orderNumber = updatedRows[0].order_number;
      // order_items were already inserted before payment — nothing to insert.
    } else {
      // Fallback: the order wasn't saved up-front (e.g. a payment started
      // before this deploy). Create it now.
      const { data: createdOrder, error: oErr } = await admin
        .from("orders")
        .insert({
          phone: order.phone,
          customer_name: order.customer_name,
          flat_no: order.flat_no,
          alt_phone: order.alt_phone,
          packing_note: order.packing_note,
          community_id: order.community_id,
          block_id: order.block_id,
          community_name: order.community_name,
          block_name: order.block_name,
          total: order.total,
          status: "paid",
          payment_status: "paid",
          payment_method: "razorpay",
          razorpay_order_id: payment.razorpay_order_id,
          razorpay_payment_id: payment.razorpay_payment_id,
          razorpay_signature: payment.razorpay_signature,
        })
        .select()
        .single();

      if (oErr || !createdOrder) {
        throw new Error(oErr?.message || "Failed to create order");
      }
      orderId = createdOrder.id;
      orderNumber = createdOrder.order_number;

      const { error: iErr } = await admin.from("order_items").insert(
        items.map((i) => ({
          order_id: createdOrder.id,
          product_id: i.product_id,
          product_name: i.product_name,
          unit: i.unit,
          price: i.price,
          quantity: i.quantity,
        })),
      );
      if (iErr) {
        // The payment is captured and the order exists — NEVER delete it.
        console.error("Failed to insert order items for paid order", orderNumber, iErr);
      }
    }

    // Deduct stock. The payment is captured and the order is saved, so a stock
    // problem must NOT delete the order — log it for manual handling instead.
    try {
      await deductOrderStock(admin, orderId);
    } catch (stockErr) {
      console.error("Stock deduction failed for paid order", orderNumber, stockErr);
    }

    return { success: true, orderNumber };
  });

/**
 * Cash on Delivery: no payment gateway involved. The order is created
 * immediately (gets an MM number), marked payment_status "unpaid" /
 * payment_method "cod", and stock is deducted right away — the shop
 * collects cash at delivery. Prices are recomputed from the DB exactly
 * like the online flow, so the client total is never trusted.
 *
 * Nothing has been paid when a step fails, so the order is rolled back
 * instead of leaving a half-placed order behind.
 */
export const placeCodOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { order: OrderInput; items: OrderItemInput[] };
    if (!d || !d.order || !Array.isArray(d.items) || d.items.length === 0) {
      throw new Error("Invalid order data");
    }
    const o = d.order;
    if (
      !o ||
      typeof o.phone !== "string" ||
      !o.phone.trim() ||
      typeof o.customer_name !== "string" ||
      !o.customer_name.trim() ||
      typeof o.flat_no !== "string" ||
      typeof o.community_id !== "string" ||
      typeof o.block_id !== "string"
    ) {
      throw new Error("Invalid order data");
    }
    return { order: o, items: d.items };
  })
  .handler(async ({ data }) => {
    const { order, items } = data;
    const admin = await getAdminClient();

    // Enforce the orders-open switch server-side (the UI can be bypassed).
    const { data: openSetting } = await admin
      .from("settings")
      .select("value")
      .eq("key", "orders_open")
      .maybeSingle();
    if (openSetting?.value === "false") {
      throw new Error("Orders are currently closed");
    }

    // Validate items and compute the total from DB prices.
    const { subtotal, normalized } = await validateItemsAndPrice(admin, items);
    const serverTotal = calculatePriceBreakdown(subtotal).total;

    const { data: createdOrder, error: oErr } = await admin
      .from("orders")
      .insert({
        phone: order.phone,
        customer_name: order.customer_name,
        flat_no: order.flat_no,
        alt_phone: order.alt_phone,
        packing_note: order.packing_note,
        community_id: order.community_id,
        block_id: order.block_id,
        community_name: order.community_name,
        block_name: order.block_name,
        total: serverTotal,
        status: "pending",
        payment_status: "unpaid",
        payment_method: "cod",
      })
      .select()
      .single();
    if (oErr || !createdOrder) {
      throw new Error(oErr?.message || "Failed to create order");
    }

    const { error: iErr } = await admin.from("order_items").insert(
      normalized.map((i) => ({
        order_id: createdOrder.id,
        product_id: i.product_id,
        product_name: i.product_name,
        unit: i.unit,
        price: i.price,
        quantity: i.quantity,
      })),
    );
    if (iErr) {
      // Nothing paid, nothing deducted — safe to roll back.
      await admin.from("orders").delete().eq("id", createdOrder.id);
      throw new Error(iErr.message);
    }

    try {
      await deductOrderStock(admin, createdOrder.id);
    } catch (stockErr) {
      // No money has been taken — undo the order so the customer can fix
      // the cart and retry instead of seeing a stuck "failed" order.
      await admin.from("order_items").delete().eq("order_id", createdOrder.id);
      await admin.from("orders").delete().eq("id", createdOrder.id);
      throw stockErr instanceof Error ? stockErr : new Error("Failed to reserve stock");
    }

    return { success: true, orderNumber: createdOrder.order_number as string };
  });
