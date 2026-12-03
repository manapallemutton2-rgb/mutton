export type SizeOption = { label: string; multiplier: number };

export const SIZE_OPTIONS: SizeOption[] = [
  { label: "500g", multiplier: 0.5 },
  { label: "750g", multiplier: 0.75 },
  { label: "1kg", multiplier: 1 },
];

// Fish, prawns, and crab products are sold only in 1kg portions.
export function getCategorySizeOptions(categorySlug: string, productName: string): SizeOption[] {
  const haystack = `${categorySlug} ${productName}`.toLowerCase();
  if (/(fish|prawns?|crab)/.test(haystack)) {
    return [{ label: "1kg", multiplier: 1 }];
  }
  return SIZE_OPTIONS;
}

export function multiplierForUnit(unit: string): number {
  return SIZE_OPTIONS.find((s) => s.label === unit)?.multiplier ?? 1;
}
