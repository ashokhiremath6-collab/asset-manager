/** Change denomination only. Never change totals or create financial flows. */
export function alternativeUnitCorrection(
  before: { purchaseValue?: unknown; currentValue?: unknown },
  quantity: unknown,
) {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Units must be a positive number.");
  }
  const cost = before.purchaseValue;
  const value = before.currentValue;
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0 ||
      typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Saved investment cost and value are required before correcting units.");
  }
  const avgCost = cost / quantity;
  const marketPrice = value / quantity;
  if (!Number.isFinite(avgCost) || !Number.isFinite(marketPrice)) {
    throw new Error("Enter a larger valid unit quantity.");
  }
  return { quantity, avgCost, marketPrice };
}
