// User-approved complete broker history. All source evidence remains stored.
import { isReviewedAstecGmrPurchase, reviewedAstecGmrHolding, reviewedAstecGmrPositionBlocked } from "./reviewed-astec-gmr-history";
export const gmrReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE776C01039", throughDate: "2026-10-10",
  holdingIds: ["7a4612bf-b6cc-46e4-9f40-94f4cac3d96e", "d960eb1c-12c8-41e6-b8fa-df6c7624dc7b", "9691ab4f-caf8-443a-ae84-30a69ec0adfa"],
  notes: [
    { id: "7752638f-0243-4516-aaef-7ffe97343d8a", action: "BUY", date: "2025-07-15", count: 156, units: 54000, cash: 4943033.131401062, reportedPrice: 91.54, rejected: true },
    { id: "edc3e3e6-e19a-49cc-b184-0e6992c6cef8", action: "BUY", date: "2025-07-18", count: 39, units: 52600, cash: 4986961.285812378, reportedPrice: 94.81, rejected: false },
    { id: "70fc81c7-d3cc-4222-8c97-46dec28cc64e", action: "SELL", date: "2026-03-24", count: 130, units: 52600, cash: 4674395.368560791, reportedPrice: 88.87, rejected: false },
  ],
};
type Row = Record<string, any>;
const owned = (row: Row) => row.tenantId === gmrReview.tenantId && row.portfolioId === gmrReview.portfolioId
  && row.entityId === gmrReview.entityId && row.isin === gmrReview.isin && row.currency === "INR";
const source = (row: Row) => owned(row) && gmrReview.notes.some(note => note.id === row.contractNoteImportId);
export function projectReviewedGmrHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== gmrReview.tenantId) return rows;
  const evidence = rows.filter(row => source(row) || isReviewedAstecGmrPurchase(row));
  const complete = gmrReview.notes.every(note => {
    const fills = evidence.filter(row => row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === note.action && row.tradeDate === note.date
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId
        && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount))
      && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
  }) && !rows.some(row => evidence.some(original => row.correctionOfTransactionId === original.id || row.reversalOfTransactionId === original.id));
  return rows.map(row => !source(row) ? row : !complete ? {
    ...row, positionLinkBlocked: true, positionLinkHistorical: false,
    positionLinkReason: "Approved GMR evidence differs; explicit review is required.",
  } : {
    ...row, reconciliationLockExcluded: gmrReview.notes.find(note => note.id === row.contractNoteImportId)!.rejected,
    reviewedReportedUnitPrice: gmrReview.notes.find(note => note.id === row.contractNoteImportId)!.reportedPrice,
    positionLinkHistorical: true, positionLinkBlocked: false, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${gmrReview.portfolioId}:${gmrReview.entityId}:${gmrReview.isin}`,
    positionLinkReason: "User-approved Ashok GMR history: 52,600 bought and sold; the separate 54,000-share Astec purchase is excluded from Ashok's cycle, raw evidence retained.",
  });
}
export function reviewedGmrHolding<T extends Row>(row: T): T {
  const astec = reviewedAstecGmrHolding(row);
  if (astec !== row) return astec;
  if (row.entityId !== gmrReview.entityId || !gmrReview.holdingIds.includes(row.positionId || row.id)
    || row.isin !== gmrReview.isin || (row.tenantId && row.tenantId !== gmrReview.tenantId)) return row;
  return { ...row, quantity: 0, currentValue: 0, purchaseValue: 0, avgCost: 0,
    rawRowJson: { ...row.rawRowJson, __removedDirectStock: true },
    reviewedExitReason: "User confirmed GMR fully sold on 24 March 2026; original snapshot retained." };
}
export function reviewedGmrMutationBlocked(row: Row, kind: string) {
  return source(row) || kind === "create" && owned(row) && row.tradeDate && row.tradeDate <= gmrReview.throughDate;
}
export function reviewedGmrPositionBlocked(tenantId: string, row: Row, changes: Row) {
  return reviewedAstecGmrPositionBlocked(tenantId, row, changes) || tenantId === gmrReview.tenantId && row.entityId === gmrReview.entityId
    && gmrReview.holdingIds.includes(row.positionId || row.id)
    && ["quantity", "purchaseValue", "avgCost", "purchaseDate", "entityId", "isin", "ticker", "currency"].some(key => key in changes);
}
