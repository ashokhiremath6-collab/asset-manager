/** User-approved read-time materiality policy. Does not authorize financial writes. */
export const IMMATERIAL_DIFFERENCE_INR = 2000;

export function isImmaterialInrDifference(difference: number, currency: string | null | undefined): boolean {
  return currency?.trim().toUpperCase() === "INR"
    && Number.isFinite(difference) && Math.abs(difference) < IMMATERIAL_DIFFERENCE_INR;
}

export function isImmaterialUnitDifference(left: number, right: number,
  unitValue: number | null | undefined, currency: string | null | undefined): boolean {
  // Missing pricing or foreign currency cannot be assumed to be a small rupee gap.
  return Number.isFinite(left) && Number.isFinite(right)
    && typeof unitValue === "number" && Number.isFinite(unitValue) && unitValue > 0
    && isImmaterialInrDifference((left - right) * unitValue, currency);
}
