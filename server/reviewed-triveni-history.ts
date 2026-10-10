// Explicitly approved broker-only full exit. Original ownership remains audit evidence.
export const triveniReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  isin: "INE256C01024", throughDate: "2026-10-10",
  notes: [
    { id: "1668b093-17e9-4607-ada3-b42efec742c4", action: "BUY", date: "2025-07-18", count: 5, units: 23000, cash: 8338487.792938232 },
    { id: "bb4fe101-e5ca-41ed-a283-063fdb404785", action: "SELL", date: "2026-02-18", count: 56, units: 3173, cash: 1228267.943572998 },
    { id: "c11ce676-16ea-46cd-b538-08fa0fce0c7f", action: "SELL", date: "2026-03-04", count: 668, units: 19827, cash: 8069327.041564941 },
  ],
};
type Row = Record<string, any>;
const source = (row: Row) => row.tenantId === triveniReview.tenantId
  && row.portfolioId === triveniReview.portfolioId && row.currency === "INR"
  && row.isin === triveniReview.isin
  && triveniReview.notes.some((note, index) => note.id === row.contractNoteImportId
    && (row.entityId === triveniReview.entityId || (index === 2 && !row.entityId)));

export function projectReviewedTriveniHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== triveniReview.tenantId) return rows;
  const evidence = rows.filter(source);
  const complete = triveniReview.notes.every(note => {
    const fills = evidence.filter(row => row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === note.action && row.tradeDate === note.date
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId
        && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount))
      && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
  }) && !rows.some(row => row.correctionOfTransactionId && evidence.some(e => e.id === row.correctionOfTransactionId)
    || row.reversalOfTransactionId && evidence.some(e => e.id === row.reversalOfTransactionId));
  return rows.map(row => !source(row) ? row : !complete ? {
    ...row, positionLinkBlocked: true, positionLinkHistorical: false,
    positionLinkReason: "Approved Triveni evidence differs; explicit review is required.",
  } : {
    ...row, entityId: triveniReview.entityId, entityName: "Astec Crop Care Pvt Ltd",
    positionLinkHistorical: true, positionLinkBlocked: false, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${triveniReview.portfolioId}:${triveniReview.entityId}:${triveniReview.isin}`,
    reviewedOriginalScope: row.reviewedOriginalScope || {
      entityId: row.entityId, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId,
    },
    positionLinkReason: "User-approved Astec Triveni history: 23,000 bought, 3,173 and 19,827 sold; zero remaining.",
  });
}
export function reviewedTriveniMutationBlocked(row: Row, kind: "create" | "update" | "delete") {
  if (source(row)) return true;
  return kind === "create" && row.tenantId === triveniReview.tenantId
    && row.entityId === triveniReview.entityId && row.currency === "INR"
    && row.isin === triveniReview.isin && row.tradeDate && row.tradeDate <= triveniReview.throughDate;
}
