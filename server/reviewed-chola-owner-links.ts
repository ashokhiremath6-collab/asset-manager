// Approved ownership/link repair; no purchase, sale, balance or cash flow is created.
export const cholaOwnerReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  positionId: "e42f19ce-7901-4ebf-b797-7c0523a1a460",
  isin: "INE149A01033", throughDate: "2026-10-10",
  notes: [
    { id: "b246b5af-2ff1-44b0-a097-84963a7a64db", date: "2025-11-20", count: 15, units: 1235, cash: 2343214.925415039 },
    { id: "476756d2-bb8f-4a6b-8d9e-c15180c922fd", date: "2025-11-21", count: 284, units: 5165, cash: 9553516.037109375 },
  ],
};
type Row = Record<string, any>;
const source = (row: Row) => row.tenantId === cholaOwnerReview.tenantId
  && row.portfolioId === cholaOwnerReview.portfolioId && row.currency === "INR"
  && row.isin === cholaOwnerReview.isin
  && (!row.entityId || row.entityId === cholaOwnerReview.entityId)
  && cholaOwnerReview.notes.some(note => note.id === row.contractNoteImportId);

export function projectReviewedCholaOwnerTrades<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== cholaOwnerReview.tenantId) return rows;
  const evidence = rows.filter(source);
  const complete = cholaOwnerReview.notes.every(note => {
    const fills = evidence.filter(row => row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === "SELL" && row.tradeDate === note.date
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId
        && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount))
      && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
  });
  return rows.map(row => !source(row) ? row : !complete ? {
    ...row, positionLinkBlocked: true,
    positionLinkReason: "Approved Cholamandalam sale evidence differs; explicit review is required.",
  } : {
    ...row, entityId: cholaOwnerReview.entityId, entityName: "Ashok Hiremath",
    appliedHoldingId: cholaOwnerReview.positionId,
    positionLinkBlocked: false, positionLinkSourceMissing: false,
    reviewedOriginalScope: row.reviewedOriginalScope || {
      entityId: row.entityId, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId,
    },
    positionLinkReason: "User-confirmed November sales belong to Ashok's existing Cholamandalam holding; the saved 9,338 remaining shares and broker cash are unchanged.",
  });
}

export function reviewedCholaOwnerMutationBlocked(row: Row, kind: "create" | "update" | "delete") {
  if (source(row)) return true;
  return kind === "create" && row.tenantId === cholaOwnerReview.tenantId
    && row.entityId === cholaOwnerReview.entityId && row.currency === "INR"
    && (row.isin === cholaOwnerReview.isin || row.appliedHoldingId === cholaOwnerReview.positionId)
    && row.tradeDate && row.tradeDate <= cholaOwnerReview.throughDate;
}
