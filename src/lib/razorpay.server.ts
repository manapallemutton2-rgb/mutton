import { createServerFn } from "@tanstack/react-start";
import { createHmac, timingSafeEqual } from "crypto";

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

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

async function checkStock(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  items: OrderItemInput[],
) {
  for (const item of items) {
    const { data: product, error } = await admin
      .from("products")
      .select("name, unit, stock")
      .eq("id", item.product_id)
      .single();

    if (error || !product) {
      throw new Error(`Product not found: ${item.product_name}`);
    }

    const isPiece = product.unit === "piece" || product.unit === "dozen" || product.unit === "tray";
    const convertedQty = isPiece ? item.quantity : item.quantity * (UNIT_TO_KG[item.unit] ?? 1);

    if (product.stock != null && product.stock < convertedQty) {
      throw new Error(`Insufficient stock for "${product.name}". Only ${product.stock} available.`);
    }
  }
}

export const createRazorpayOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { amount: number; items: OrderItemInput[] };
    if (!d || typeof d.amount !== "number" || !Number.isFinite(d.amount) || d.amount <= 0) {
      throw new Error("Invalid amount");
    }
    if (!Array.isArray(d.items) || d.items.length === 0) {
      throw new Error("Cart is empty");
    }
    return { amount: d.amount, items: d.items };
  })
  .handler(async ({ data }) => {
    const { keyId, keySecret } = getRazorpayCredentials();
    const admin = await getAdminClient();

    // Pre-validate stock before taking payment.
    await checkStock(admin, data.items);

    const amountPaise = Math.round(data.amount * 100);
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

    // Prevent reuse of the same payment.
    const { data: existing } = await admin
      .from("orders")
      .select("id")
      .eq("razorpay_payment_id", payment.razorpay_payment_id)
      .maybeSingle();
    if (existing) {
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
    if (rzpPayment.currency !== "INR" || rzpPayment.amount !== Math.round(order.total * 100)) {
      throw new Error("Payment amount mismatch");
    }
    if (rzpPayment.status !== "captured" && rzpPayment.status !== "authorized") {
      throw new Error(`Payment not completed (status: ${rzpPayment.status})`);
    }

    // Create order.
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

    // Insert order items.
    const orderItems = items.map((i) => ({
      order_id: createdOrder.id,
      product_id: i.product_id,
      product_name: i.product_name,
      unit: i.unit,
      price: i.price,
      quantity: i.quantity,
    }));

    const { error: iErr } = await admin.from("order_items").insert(orderItems);
    if (iErr) {
      await admin.from("orders").delete().eq("id", createdOrder.id);
      throw new Error(iErr.message);
    }

    // Deduct stock (restore on failure).
    const callRpc = (fn: string, params: Record<string, unknown>) =>
      (
        admin as unknown as {
          rpc: (
            fn: string,
            params: Record<string, unknown>,
          ) => Promise<{ data: unknown; error: unknown }>;
        }
      ).rpc(fn, params);

    const convertedItems: { product_id: string; product_name: string; convertedQty: number }[] = [];

    for (const item of items) {
      const { data: product } = await admin
        .from("products")
        .select("unit")
        .eq("id", item.product_id)
        .single();

      const productUnit = product?.unit || "kg";
      const isPiece = productUnit === "piece" || productUnit === "dozen" || productUnit === "tray";
      const convertedQty = isPiece ? item.quantity : item.quantity * (UNIT_TO_KG[item.unit] ?? 1);

      convertedItems.push({
        product_id: item.product_id,
        product_name: item.product_name,
        convertedQty,
      });
    }

    const deducted: { product_id: string; quantity: number }[] = [];

    for (const ci of convertedItems) {
      const { data: updated, error: sErr } = await callRpc("deduct_product_stock", {
        p_product_id: ci.product_id,
        p_quantity: ci.convertedQty,
      });

      if (sErr) {
        for (const d of deducted) {
          await callRpc("restore_product_stock", {
            p_product_id: d.product_id,
            p_quantity: d.quantity,
          });
        }
        await admin.from("orders").delete().eq("id", createdOrder.id);
        throw new Error(`Stock error: ${(sErr as { message?: string })?.message || "Unknown"}`);
      }

      const result = Array.isArray(updated)
        ? (updated as Record<string, unknown>[])[0]
        : (updated as Record<string, unknown>);
      if (!result || !result.success) {
        for (const d of deducted) {
          await callRpc("restore_product_stock", {
            p_product_id: d.product_id,
            p_quantity: d.quantity,
          });
        }
        await admin.from("orders").delete().eq("id", createdOrder.id);
        const productName = (result?.product_name as string) || ci.product_name;
        throw new Error(
          `Insufficient stock for "${productName}". Only ${(result?.available ?? 0) as number} available.`,
        );
      }

      deducted.push({ product_id: ci.product_id, quantity: ci.convertedQty });
    }

    return { success: true, orderNumber: createdOrder.order_number };
  });
