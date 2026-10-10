type Row = Record<string, any>;
export const jyotiReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55", entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe", isin: "INE197A01024",
  manualId: "1934ce63-887a-4507-b28a-ca1ab45c3902",
  holdingIds: ["f6098bea-7078-4c79-9350-29a3bf47a53f", "7418ad7c-384d-4c89-bb4f-a62d6f9aa713", "20c43fe1-ac4e-4809-a2ad-b3edfa0cf810"],
  notes: [
    { id: "dd66de39-3754-4306-a912-63f28ad8d31a", action: "BUY", date: "2025-10-16", count: 49, cash: 679516.6183815002 },
    { id: "5aaffc74-ceb8-4b5c-8a10-6794581785b2", action: "SELL", date: "2026-09-15", count: 1, cash: 451269.1875 },
  ],
};
const source = (r: Row) => r.tenantId === jyotiReview.tenantId && r.portfolioId === jyotiReview.portfolioId
  && r.currency === "INR" && (!r.entityId || r.entityId === jyotiReview.entityId)
  && (r.id === jyotiReview.manualId || (r.isin === jyotiReview.isin && jyotiReview.notes.some(n => n.id === r.contractNoteImportId)));
export function projectReviewedJyotiHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== jyotiReview.tenantId) return rows;
  const manual = rows.filter(r => source(r) && r.id === jyotiReview.manualId);
  const complete = manual.length <= 1 && manual.every(r => r.action === "BUY"
    && r.tradeDate === "2025-10-16" && r.quantity === 46000 && Math.fround(r.amount) === Math.fround(679420)
    && !r.correctionOfTransactionId && !r.reversalOfTransactionId) && jyotiReview.notes.every(n => {
    const fills = rows.filter(r => source(r) && r.contractNoteImportId === n.id && r.isin === jyotiReview.isin);
    return fills.length === n.count && new Set(fills.map(r => r.id)).size === n.count
      && fills.every(r => r.action === n.action && r.tradeDate === n.date && !r.correctionOfTransactionId && !r.reversalOfTransactionId
        && Number.isFinite(r.quantity) && r.quantity > 0 && Number.isFinite(r.amount) && r.amount > 0)
      && fills.reduce((s, r) => s + Number(r.quantity), 0) === 46000
      && Math.abs(fills.reduce((s, r) => s + Math.fround(Number(r.amount)), 0) - n.cash) < 0.02;
  });
  return rows.map(r => !source(r) ? r : !complete ? { ...r, positionLinkBlocked: true } : {
    ...r, entityId: jyotiReview.entityId, entityName: "Astec Crop Care Pvt Ltd", isin: jyotiReview.isin,
    reconciliationLockExcluded: r.id === jyotiReview.manualId,
    positionLinkHistorical: true, positionLinkBlocked: false,
    positionHistoryKey: `reviewed-closed:${jyotiReview.portfolioId}:${jyotiReview.entityId}:${jyotiReview.isin}`,
    positionLinkReason: r.id === jyotiReview.manualId ? "Approved duplicate purchase retained as audit evidence."
      : "Approved 46,000-share broker purchase and full sale; zero remaining shares.",
  });
}
export function reviewedJyotiMutationBlocked(r: Row, kind: string) {
  return source(r) || (kind === "create" && r.tenantId === jyotiReview.tenantId && r.entityId === jyotiReview.entityId
    && r.currency === "INR" && (r.isin === jyotiReview.isin || jyotiReview.holdingIds.includes(r.appliedHoldingId))
    && r.tradeDate && r.tradeDate <= "2026-10-10");
}
export function isReviewedJyotiExitedHolding(r: Row, tenantId: string) {
  return tenantId === jyotiReview.tenantId && r.entityId === jyotiReview.entityId && jyotiReview.holdingIds.includes(r.positionId || r.id);
}
