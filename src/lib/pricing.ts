export const PLATFORM_FEE_RATE = 0.02;
export const GST_RATE = 0.05;

export type PriceBreakdown = {
  subtotal: number;
  platformFee: number;
  gst: number;
  total: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function calculatePriceBreakdown(subtotal: number): PriceBreakdown {
  const platformFee = round2(subtotal * PLATFORM_FEE_RATE);
  const gst = round2(subtotal * GST_RATE);
  const total = round2(subtotal + platformFee + gst);
  return { subtotal, platformFee, gst, total };
}

export function formatMoney(n: number): string {
  return `INR ${Math.round(n)}`;
}
