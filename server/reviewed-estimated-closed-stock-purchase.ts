import type { DirectEquityHoldingRow, DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

// Individually approved estimated history only. Neither a persisted purchase
// nor evidence that the current same-security positions were sold.
export const approvedEstimatedClosedStockPurchase = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
  holdingId: "b825c208-663c-49fc-acad-c903651e750a",
  snapshotId: "faa5eb74-5e41-4610-a588-c2b29034d2da",
  purchaseDate: "2022-11-21",
  averageCost: 1824.4996337890625,
  sales: [
    { id: "4250141e-a848-42eb-87b6-bb0a69faaf14", date: "2026-08-25",
      quantity: 37352, amount: 200559696, price: 5369.45, reportedGain: 132410984 },
    { id: "720e7bf6-28c8-4840-8e1a-02f9206b2e2e", date: "2026-09-03",
      quantity: 27298, amount: 146575248, price: 5369.45, reportedGain: 96770056 },
  ],
};

/** Fail closed on any changed sale, active history, ownership or source evidence. */
export function projectReviewedEstimatedClosedStockPurchases(
  current: DirectEquityHoldingRow[], rows: DirectEquityLedgerRow[],
): DirectEquityLedgerRow[] {
  const review = approvedEstimatedClosedStockPurchase;
  const id = `reviewed-estimated-purchase:${review.holdingId}`;
  if (rows.some(row => row.id === id) ||
    current.some(h => h.id === review.holdingId || (h as any).positionId === review.holdingId)) return rows;
  const group = selectCurrentLedgerVersions(rows).filter(row => row.appliedHoldingId === review.holdingId);
  if (group.length !== review.sales.length) return rows;
  const realEquals = (actual: unknown, expected: number) =>
    typeof actual === "number" && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
  for (const expected of review.sales) {
    const sale = group.find(row => row.id === expected.id) as (DirectEquityLedgerRow & Record<string, any>) | undefined;
    if (!sale || sale.tenantId !== review.tenantId || sale.portfolioId !== review.portfolioId
      || sale.entityId !== review.entityId || sale.appliedSnapshotId !== review.snapshotId
      || sale.portfolioType !== "DIRECT_EQUITY" || sale.assetType !== "equity"
      || sale.currency !== "INR" || sale.action !== "SELL" || sale.entryMode !== "APPLIED"
      || sale.tradeDate !== expected.date || sale.quantity !== expected.quantity
      || !realEquals(sale.amount, expected.amount) || !realEquals(sale.price, expected.price)
      || !realEquals(sale.avgCostAtSale, review.averageCost) || !realEquals(sale.realizedGain, expected.reportedGain)
      || sale.positionLinkBlocked !== true || sale.positionLinkSourceMissing !== true
      || sale.positionLinkHistorical || sale.positionLinkSourceVerified
      || sale.contractNoteImportId || sale.isin || sale.ticker || sale.accountId
      || sale.charges != null || sale.signedCashAmount != null || sale.valueDate
      || sale.legKind || sale.linkedEventId || sale.sourceFileHash
      || sale.grossAmount != null || sale.withholdingTax != null
      || sale.correctionOfTransactionId || sale.reversalOfTransactionId
      || rows.some(row => row.correctionOfTransactionId === sale.id || row.reversalOfTransactionId === sale.id)) return rows;
  }
  const first = group[0];
  const quantity = review.sales.reduce((sum, sale) => sum + sale.quantity, 0);
  const amount = quantity * review.averageCost;
  return [...rows, {
    id, entityId: first.entityId, entityName: first.entityName,
    portfolioId: first.portfolioId, portfolioName: first.portfolioName,
    appliedHoldingId: review.holdingId, action: "BUY", name: first.name, currency: "INR",
    tradeDate: review.purchaseDate, quantity, amount, price: review.averageCost,
    entryMode: "HISTORY_ONLY", positionLinkBlocked: true, positionLinkSourceMissing: true,
    evidenceJson: {
      kind: "USER_APPROVED_ESTIMATED_CLOSED_PURCHASE", approvedOn: "2026-10-08",
      assumedPurchaseDate: review.purchaseDate, estimatedPurchaseCost: amount,
      saleTransactionIds: review.sales.map(sale => sale.id),
      note: "Estimated gain and XIRR: user-approved assumed purchase date 21 November 2022 and estimated total purchase cost ₹11,79,53,901.32, derived from the sales' recorded average cost. Original acquisition history and complete dividend/fee coverage are unavailable. This is separate closed history, not a verified purchase or a persisted transaction. Original sales, audit evidence and all current positions remain unchanged.",
    },
  }];
}
