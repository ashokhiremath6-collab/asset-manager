// User-approved association only. Broker cash and the promoter position stay unchanged.
export const astecPromoterReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  positionId: "55a3ae4b-0c49-4207-b573-92fb64deefca",
  isin: "INE563J01010", throughDate: "2026-10-10",
  notes: [
    { id: "a4e2b65a-b1ba-4c3d-817e-1c66b3c3398a", date: "2025-12-02", count: 82, units: 5100, cash: 4088551.5874023438 },
    { id: "3228f93c-88c0-4fa0-a6ca-c3f32c29d9d6", date: "2025-12-03", count: 586, units: 94900, cash: 81078230.34881592 },
  ],
};
type Row = Record<string, any>;
const source = (row: Row) => row.tenantId === astecPromoterReview.tenantId
  && row.portfolioId === astecPromoterReview.portfolioId && row.currency === "INR"
  && row.isin === astecPromoterReview.isin
  && (!row.entityId || row.entityId === astecPromoterReview.entityId)
  && astecPromoterReview.notes.some(note => note.id === row.contractNoteImportId);

export function projectReviewedAstecPromoterTrades<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== astecPromoterReview.tenantId) return rows;
  const evidence = rows.filter(source);
  const complete = astecPromoterReview.notes.every(note => {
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
    positionLinkReason: "Approved Astec promoter sale evidence differs; explicit review is required.",
  } : {
    ...row, entityId: astecPromoterReview.entityId, entityName: "Ashok Hiremath",
    portfolioType: "PROMOTER", appliedHoldingId: astecPromoterReview.positionId,
    positionLinkBlocked: false, positionLinkSourceMissing: false,
    reviewedOriginalScope: row.reviewedOriginalScope || {
      entityId: row.entityId, portfolioId: row.portfolioId,
      portfolioType: row.portfolioType, appliedHoldingId: row.appliedHoldingId,
    },
    positionLinkReason: "Approved partial sales linked to Ashok's existing promoter position; 290,802 retained shares and original broker cash remain unchanged.",
  });
}

export function reviewedAstecPromoterMutationBlocked(row: Row, kind: "create" | "update" | "delete") {
  if (source(row)) return true;
  return kind === "create" && row.tenantId === astecPromoterReview.tenantId
    && row.entityId === astecPromoterReview.entityId && row.currency === "INR"
    && (row.isin === astecPromoterReview.isin || row.appliedHoldingId === astecPromoterReview.positionId)
    && row.tradeDate && row.tradeDate <= astecPromoterReview.throughDate;
}
