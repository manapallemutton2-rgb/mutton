export const PLATFORM_FEE_RATE = 0.02;

export type PriceBreakdown = {
  subtotal: number;
  platformFee: number;
  total: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function calculatePriceBreakdown(subtotal: number): PriceBreakdown {
  const platformFee = round2(subtotal * PLATFORM_FEE_RATE);
  const total = round2(subtotal + platformFee);
  return { subtotal, platformFee, total };
}
