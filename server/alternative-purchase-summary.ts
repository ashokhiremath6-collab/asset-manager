/** Read-only projection of saved purchase evidence, never inferred transactions. */
export function alternativePurchaseSummary(
  holdings: Array<{ purchaseValue?: number | null; purchaseDate?: string | null; quantity?: number | null; avgCost?: number | null; marketPrice?: number | null }>,
  portfolioDate: string | null | undefined,
  currentValue: number | null,
) {
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const complete = holdings.length > 0 && holdings.every(h => finite(h.purchaseValue));
  const purchaseValue = complete ? holdings.reduce((sum, h) => sum + h.purchaseValue!, 0) : null;
  const single = holdings.length === 1 ? holdings[0] : null;
  const gainValue = purchaseValue != null && finite(currentValue) ? currentValue - purchaseValue : null;
  return {
    purchaseValue,
    purchaseDate: portfolioDate || single?.purchaseDate || null,
    quantity: finite(single?.quantity) && single!.quantity! > 0 ? single!.quantity : null,
    avgCost: finite(single?.avgCost) ? single!.avgCost : null,
    marketPrice: finite(single?.marketPrice) ? single!.marketPrice : null,
    gainValue,
    gainPct: gainValue != null && purchaseValue != null && purchaseValue > 0 ? gainValue / purchaseValue * 100 : null,
  };
}