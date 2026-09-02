export function selectHoldingXirr(
  livePriced: boolean,
  storedIrr: number | null | undefined,
  estimatedIrr: number | null,
): number | null {
  const validStored = storedIrr != null && Number.isFinite(storedIrr) ? storedIrr : null;
  if (livePriced) return validStored;
  return validStored ?? (estimatedIrr != null && Number.isFinite(estimatedIrr) ? estimatedIrr : null);
}