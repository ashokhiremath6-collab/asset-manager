// User-confirmed owner correction only; never manufactures an opening or exit.
export const astecNiftySaleReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  originalEntityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  noteId: "29089f9b-4e05-42ad-8ba3-aefed158eff1",
  isin: "INF204KB14I2", date: "2026-04-10",
  fills: 10, units: 26320, cash: 7135162.4052734375,
};
type Row = Record<string, any>;
const scope = (row: Row) => row.tenantId === astecNiftySaleReview.tenantId
  && row.portfolioId === astecNiftySaleReview.portfolioId
  && row.contractNoteImportId === astecNiftySaleReview.noteId
  && row.isin === astecNiftySaleReview.isin && row.currency === "INR";
export function projectReviewedAstecNiftySale<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== astecNiftySaleReview.tenantId) return rows;
  const fills = rows.filter(scope);
  const complete = fills.length === astecNiftySaleReview.fills
    && new Set(fills.map(row => row.id)).size === astecNiftySaleReview.fills
    && fills.every(row => [astecNiftySaleReview.originalEntityId, astecNiftySaleReview.entityId].includes(row.entityId)
      && row.action === "SELL" && row.tradeDate === astecNiftySaleReview.date
      && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount)
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
    && fills.reduce((sum, row) => sum + row.quantity, 0) === astecNiftySaleReview.units
    && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - astecNiftySaleReview.cash) < 0.02
    && !rows.some(row => fills.some(fill => fill.id === row.correctionOfTransactionId || fill.id === row.reversalOfTransactionId));
  return rows.map(row => !scope(row) ? row : !complete ? {
    ...row, positionLinkBlocked: true,
    positionLinkReason: "Approved Astec Nifty BeES sale evidence differs; explicit review is required.",
  } : {
    ...row, entityId: astecNiftySaleReview.entityId, entityName: "Astec Crop Care Pvt Ltd",
    appliedHoldingId: null,
    reviewedOriginalScope: row.reviewedOriginalScope || {
      entityId: row.entityId, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId,
    },
    positionLinkBlocked: false,
    positionLinkReason: "User-confirmed Astec Nifty BeES sale: 26,320 units on 10 April 2026; original proceeds retained. Earlier purchase history remains incomplete.",
  });
}
export function reviewedAstecNiftySaleMutationBlocked(row: Row) {
  return scope(row);
}
