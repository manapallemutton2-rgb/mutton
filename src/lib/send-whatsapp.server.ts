import { createServerFn } from "@tanstack/react-start";

type OrderItemInput = {
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

type SendInput = {
  phone: string;
  customer_name: string;
  order_number: string;
  flat_no: string;
  community_name: string;
  block_name: string;
  total: number;
  packing_note?: string | null;
  items: OrderItemInput[];
};

function normalizeTo91(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length === 11 && digits.startsWith("0")) return "91" + digits.slice(1);
  if (digits.length === 10) return "91" + digits;
  return digits;
}

function buildMessage(order: SendInput): string {
  const lines = order.items.map((i) => {
    const amt = Math.round(Number(i.price) * Number(i.quantity));
    return `• ${i.product_name} (${i.unit} x${i.quantity}) - Rs.${amt}`;
  });
  return [
    `Hello ${order.customer_name || "Customer"}!`,
    `Thank you for ordering from MANAPALLE PRODUCTS!`,
    ``,
    `Order ID: ${order.order_number}`,
    `${order.flat_no}, ${order.community_name} / ${order.block_name}`,
    ...(order.packing_note ? [`Note: ${order.packing_note}`] : []),
    ``,
    `Your order:`,
    ...lines,
    ``,
    `Subtotal: Rs.${Math.round(order.items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0))}`,
    `Platform fee (2%): Rs.${Math.round(order.items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0) * 0.02)}`,
    `GST (5%): Rs.${Math.round(order.items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0) * 0.05)}`,
    `Total: Rs.${Math.round(Number(order.total))} (Free delivery)`,
    ``,
    `We will deliver soon. Need help? Call 9030 90 1233.`,
    `Thank you! Visit again!`,
  ].join("\n");
}

/**
 * Auto-send thank-you + order details to the CUSTOMER's WhatsApp via AiSensy.
 *
 * Server env (in .env.local, never exposed to browser):
 *   AISENSY_API_KEY=...        (Manage > API Key in AiSensy dashboard)
 *   AISENSY_CAMPAIGN_NAME=...  (exact name of your LIVE API campaign, e.g. order_confirmation)
 *
 * AiSensy endpoint: POST https://backend.aisensy.com/campaign/t1/api/v2
 * Your template's {{params}} are filled from templateParams below.
 * If env is missing it returns not-configured and is simply skipped —
 * ordering never breaks.
 */
export const sendOrderWhatsApp = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as SendInput;
    if (!d || typeof d !== "object" || typeof d.order_number !== "string" || !d.order_number.trim()) {
      throw new Error("Missing order number");
    }
    // Bound the payload: this runs on every order confirmation.
    const items = Array.isArray(d.items) ? d.items.slice(0, 100) : [];
    return {
      ...d,
      phone: String(d.phone || "").slice(0, 20),
      customer_name: String(d.customer_name || "").slice(0, 120),
      order_number: d.order_number.trim().slice(0, 40),
      flat_no: String(d.flat_no || "").slice(0, 60),
      community_name: String(d.community_name || "").slice(0, 120),
      block_name: String(d.block_name || "").slice(0, 120),
      total: Number(d.total) || 0,
      items,
    };
  })
  .handler(async ({ data }) => {
    // Anti-abuse: only ever message about a REAL, recent order, and always to
    // the phone number stored on that order. Without this, anyone could use
    // this endpoint to blast arbitrary numbers through your AiSensy account.
    let payload: SendInput = data;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: order } = await supabaseAdmin
        .from("orders")
        .select("id, phone, customer_name, flat_no, community_name, block_name, total, created_at")
        .eq("order_number", data.order_number)
        .maybeSingle();
      if (!order) {
        return { sent: false, reason: "unverified-order" as const, waLink: "", message: "" };
      }
      const ageMs = Date.now() - new Date(order.created_at).getTime();
      if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 48 * 60 * 60 * 1000) {
        return { sent: false, reason: "unverified-order" as const, waLink: "", message: "" };
      }
      const { data: dbItems } = await supabaseAdmin
        .from("order_items")
        .select("product_name, unit, price, quantity")
        .eq("order_id", order.id)
        .limit(100);
      payload = {
        ...data,
        phone: order.phone,
        customer_name: order.customer_name || data.customer_name,
        flat_no: order.flat_no,
        community_name: order.community_name,
        block_name: order.block_name,
        total: Number(order.total) || data.total,
        items: dbItems?.length ? dbItems : data.items,
      };
    } catch (e) {
      console.error("[WhatsApp] order verification failed:", e);
      return { sent: false, reason: "unverified-order" as const, waLink: "", message: "" };
    }

    const message = buildMessage(payload);
    const destination = normalizeTo91(payload.phone);
    const shopNumber = process.env.SHOP_WHATSAPP_NUMBER || "919030901233";
    const waLink = `https://wa.me/${shopNumber}?text=${encodeURIComponent(message)}`;

    const apiKey = process.env.AISENSY_API_KEY;
    const campaignName = process.env.AISENSY_CAMPAIGN_NAME;

    if (!apiKey || !campaignName) {
      return { sent: false, reason: "not-configured" as const, waLink, message };
    }

    // Short item summary for the template (template params have length limits)
    const itemsSummary = payload.items
      .map((i) => `${i.product_name} ${i.unit} x${i.quantity}`)
      .join(", ")
      .slice(0, 250);
    const totalStr = `Rs.${Math.round(Number(payload.total))}`;

    try {
      const res = await fetch("https://backend.aisensy.com/campaign/t1/api/v2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey,
          campaignName,
          destination,
          userName: payload.customer_name || "Customer",
          templateParams: [payload.customer_name || "Customer", payload.order_number, itemsSummary, totalStr],
          source: process.env.AISENSY_SOURCE || "website-order",
          attributes: {
            order_number: payload.order_number,
            total: totalStr,
            flat_no: payload.flat_no,
            community: payload.community_name,
            block: payload.block_name,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error("[AiSensy] send failed:", JSON.stringify(json));
        const detail =
          (json as { message?: string; error?: string })?.message ||
          (json as { error?: string })?.error ||
          `HTTP ${res.status}`;
        return { sent: false, reason: "api-error" as const, detail, waLink, message };
      }
      const ok = (json as { success?: boolean })?.success !== false;
      if (!ok) {
        console.error("[AiSensy] rejected:", JSON.stringify(json));
        return {
          sent: false,
          reason: "api-error" as const,
          detail: JSON.stringify(json).slice(0, 300),
          waLink,
          message,
        };
      }
      return { sent: true as const, reason: "sent" as const, waLink, message };
    } catch (e) {
      console.error("[AiSensy] send exception:", e);
      return {
        sent: false,
        reason: "exception" as const,
        detail: e instanceof Error ? e.message : "Unknown",
        waLink,
        message,
      };
    }
  });
