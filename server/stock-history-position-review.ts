/** Explicit position correction accompanying an atomic, full-history replacement. */
export function reviewedStockHistoryPosition(holding: any, review: any, netQuantity: number) {
  if (!review || review.confirm !== true || typeof review.reason !== "string" || !review.reason.trim())
    throw new Error("Confirm the position correction and enter its reason.");
  if (!Number.isFinite(review.expectedQuantity) || !Number.isFinite(review.expectedPurchaseValue)
    || review.expectedQuantity !== Number(holding.quantity)
    || review.expectedPurchaseValue !== Number(holding.purchaseValue))
    throw new Error("The saved quantity or purchase cost changed. Reload the position before confirming.");
  if (!Number.isFinite(review.quantity) || review.quantity <= 0
    || !Number.isFinite(review.purchaseValue) || review.purchaseValue < 0)
    throw new Error("Enter a positive closing share quantity and a non-negative closing purchase cost.");
  if (Math.abs(netQuantity - review.quantity) > 1e-6)
    throw new Error(`Net transactions are ${netQuantity} shares, not the reviewed closing quantity ${review.quantity}.`);
  const oldQuantity = Number(holding.quantity);
  const price = holding.marketPrice != null && Number.isFinite(Number(holding.marketPrice))
    ? Number(holding.marketPrice)
    : oldQuantity > 0 && holding.currentValue != null ? Number(holding.currentValue) / oldQuantity : NaN;
  const currentValue = Number.isFinite(price) && price >= 0 ? review.quantity * price : null;
  return {
    quantity: review.quantity, purchaseValue: review.purchaseValue,
    avgCost: review.purchaseValue / review.quantity, currentValue,
    gainValue: currentValue == null ? null : currentValue - review.purchaseValue,
    gainPct: currentValue == null || review.purchaseValue === 0 ? null
      : (currentValue - review.purchaseValue) / review.purchaseValue * 100,
  };
}
