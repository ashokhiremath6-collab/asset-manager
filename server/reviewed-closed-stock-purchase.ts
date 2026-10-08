import type { DirectEquityHoldingRow, DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

type Row = DirectEquityLedgerRow & Record<string, any>;
export type ClosedStockPurchaseReview = {
  tenantId: string; portfolioId: string; entityId: string; holdingId: string;
  snapshotId: string; saleId: string; saleDate: string; quantity: number;
  saleAmount: number; salePrice: number; reportedAverageCost: number; reportedGain: number;
  purchaseDate: string; purchaseAmount: number;
};

// Individually approved purchase evidence and complete exit, 2026-10-08.
// This is not a reconstructed snapshot, a persisted trade, or a name matcher.
export const approvedClosedStockPurchases: ClosedStockPurchaseReview[] = [{
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
  holdingId: "50fbcf9e-3d86-464f-bcd7-78f5425fbef5",
  snapshotId: "faa5eb74-5e41-4610-a588-c2b29034d2da",
  saleId: "0b794809-4125-40f1-ae65-7a1df7a9d456",
  saleDate: "2026-09-01", quantity: 1704,
  saleAmount: 104216.640625, salePrice: 61.16,
  reportedAverageCost: 39.06, reportedGain: 37658.4,
  purchaseDate: "2022-11-21", purchaseAmount: 60832.8,
}];

/** Read-only evidence projection. Any changed, corrected or reopened source fails closed. */
export function projectReviewedClosedStockPurchases(
  current: DirectEquityHoldingRow[], rows: DirectEquityLedgerRow[],
  reviews = approvedClosedStockPurchases,
): DirectEquityLedgerRow[] {
  const active = selectCurrentLedgerVersions(rows);
  const additions: DirectEquityLedgerRow[] = [];
  for (const review of reviews) {
    const evidenceId = `reviewed-purchase:${review.saleId}`;
    if (rows.some(row => row.id === evidenceId)) continue;
    const group = active.filter(row => row.appliedHoldingId === review.holdingId);
    if (group.length !== 1) continue;
    const sale = group[0] as Row;
    const realEquals = (actual: unknown, expected: number) =>
      typeof actual === "number" && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
    if (sale.id !== review.saleId || sale.tenantId !== review.tenantId
      || sale.portfolioId !== review.portfolioId || sale.entityId !== review.entityId
      || sale.appliedSnapshotId !== review.snapshotId || sale.currency !== "INR"
      || sale.portfolioType !== "DIRECT_EQUITY" || sale.assetType !== "equity"
      || sale.action !== "SELL" || sale.entryMode !== "APPLIED"
      || sale.tradeDate !== review.saleDate || sale.quantity !== review.quantity
      || !realEquals(sale.amount, review.saleAmount) || !realEquals(sale.price, review.salePrice)
      || !realEquals(sale.avgCostAtSale, review.reportedAverageCost)
      || !realEquals(sale.realizedGain, review.reportedGain)
      || sale.positionLinkBlocked !== true || sale.positionLinkSourceMissing !== true
      || sale.positionLinkHistorical || sale.positionLinkSourceVerified
      || sale.contractNoteImportId || sale.isin || sale.ticker || sale.accountId
      || sale.charges != null || sale.signedCashAmount != null || sale.valueDate
      || sale.legKind || sale.linkedEventId || sale.sourceFileHash
      || sale.grossAmount != null || sale.withholdingTax != null
      || sale.correctionOfTransactionId || sale.reversalOfTransactionId
      || rows.some(row => row.correctionOfTransactionId === sale.id || row.reversalOfTransactionId === sale.id)
      || current.some(h => h.id === review.holdingId || (h as any).positionId === review.holdingId)
      || !(review.purchaseAmount > 0) || !(review.quantity > 0)
      || review.purchaseDate >= review.saleDate) continue;
    additions.push({
      id: evidenceId, entityId: sale.entityId, entityName: sale.entityName,
      portfolioId: sale.portfolioId, portfolioName: sale.portfolioName,
      appliedHoldingId: sale.appliedHoldingId,
      action: "BUY", name: sale.name, currency: "INR",
      tradeDate: review.purchaseDate, quantity: review.quantity,
      amount: review.purchaseAmount, price: review.purchaseAmount / review.quantity,
      entryMode: "HISTORY_ONLY", positionLinkBlocked: true, positionLinkSourceMissing: true,
      evidenceJson: {
        kind: "USER_CONFIRMED_CLOSED_PURCHASE", approvedOn: "2026-10-08",
        saleTransactionId: sale.id,
        note: "User-confirmed purchase and complete exit. Historical calculation only; no current holding or persisted purchase transaction was created. The sale's original average cost and reported gain remain unchanged as audit evidence. Unrecorded charges are not included.",
        originalSaleAverageCost: sale.avgCostAtSale, originalSaleReportedGain: sale.realizedGain,
      },
    });
  }
  return additions.length ? [...rows, ...additions] : rows;
}
