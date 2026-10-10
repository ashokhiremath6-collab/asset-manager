// Explicitly approved cost-only correction. Imported evidence and trades remain immutable.
const review = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
  positionId: "6c855b0b-dd72-4786-870e-8a98d11d4880",
  purchaseId: "bf73ad0f-c855-44db-85bf-ff4702d4b142",
  quantity: 64650, originalCost: 347396775, cost: 51720000, price: 800,
};

export function reviewedVarunPurchaseCost<T extends Record<string, any>>(holding: T): T {
  if ((holding.positionId || holding.id) !== review.positionId
    || holding.entityId !== review.entityId || holding.quantity !== review.quantity
    || holding.purchaseDate !== "2022-04-01" || holding.avgCost !== 5373.5
    || holding.purchaseValue !== review.originalCost) return holding;
  const gain = holding.currentValue == null ? null : Number(holding.currentValue) - review.cost;
  return { ...holding, avgCost: review.price, purchaseValue: review.cost,
    gainValue: gain, gainPct: gain == null ? null : gain / review.cost * 100 };
}

export function reviewedVarunCostLock<T extends Record<string, any>>(lock: T): T {
  if (lock.tenantId !== review.tenantId || lock.portfolioId !== review.portfolioId
    || lock.entityId !== review.entityId || lock.positionId !== review.positionId
    || lock.currency !== "INR" || lock.baseline?.quantity !== review.quantity
    || lock.baseline?.purchaseValue !== review.originalCost
    || !lock.transactions?.some((row: any) => row.id === review.purchaseId
      && row.action === "BUY" && row.quantity === review.quantity && row.price === review.price
      && row.amount === review.cost && row.tradeDate === "2022-04-01")) return lock;
  return { ...lock, baseline: { ...lock.baseline, purchaseValue: review.cost } };
}
