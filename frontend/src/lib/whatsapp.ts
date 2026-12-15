export type WhatsAppOrderItem = {
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

export type WhatsAppOrder = {
  order_number: string;
  customer_name: string;
  flat_no: string;
  phone: string;
  community_name: string;
  block_name: string;
  total: number;
  packing_note?: string | null;
};

/** Shop number — override with NEXT_PUBLIC_SHOP_WHATSAPP_NUMBER (digits only, with country code). */
export const SHOP_WHATSAPP_NUMBER = process.env.NEXT_PUBLIC_SHOP_WHATSAPP_NUMBER || "919030901233";

export const SHOP_DISPLAY_NUMBER = "9030 90 1233";

/** Thank-you message with full order details. */
export function buildOrderThankYouMessage(
  order: WhatsAppOrder,
  items: WhatsAppOrderItem[],
): string {
  const lines = items.map((i) => {
    const amt = Math.round(Number(i.price) * Number(i.quantity));
    return `â€¢ ${i.product_name} (${i.unit} x${i.quantity}) - Rs.${amt}`;
  });

  const parts = [
    `Hello ${order.customer_name || "Customer"}! ðŸ™`,
    `Thank you for ordering from *MANAPALLE PRODUCTS*!`,
    ``,
    `ðŸ§¾ Order ID: ${order.order_number}`,
    `ðŸ“ ${order.flat_no}, ${order.community_name} / ${order.block_name}`,
    ...(order.packing_note ? [`ðŸ“ Note: ${order.packing_note}`] : []),
    ``,
    `Your order:`,
    ...lines,
    ``,
    `Subtotal: Rs.${Math.round(items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0))}`,
    `Platform fee (2%): Rs.${Math.round(items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0) * 0.02)}`,
    `GST (5%): Rs.${Math.round(items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0) * 0.05)}`,
    `*Total: Rs.${Math.round(Number(order.total))}* (Free delivery)`,
    ``,
    `We will deliver soon. Need help? Call ${SHOP_DISPLAY_NUMBER}.`,
    `Thank you! Visit again! ðŸ™`,
  ];
  return parts.join("\n");
}

/** wa.me click-to-chat link. Use shop number so the customer can confirm with one tap (works today, no API needed). */
export function buildShopWaLink(message: string, shopNumber = SHOP_WHATSAPP_NUMBER): string {
  return `https://wa.me/${shopNumber}?text=${encodeURIComponent(message)}`;
}
