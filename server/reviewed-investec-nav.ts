/** User-reviewed total NAV; source records and cash flows remain unchanged. */
export const investecNavReview = Object.freeze({
  portfolioId: "1797329a-e295-42a7-8e85-89d0afe91d98",
  snapshotId: "2f9c8179-5af4-4fa7-978e-c6aa8d5a4c52",
  holdingId: "0c729096-b92a-43c2-aaf3-b8c0efad81ba",
  originalValue: 17737904,
  value: 17686529.52,
  date: "2026-09-30",
});
export function reviewedInvestecSnapshot<T extends { id: string; portfolioId: string | null; totalValue: number | null; asOfDate: string }>(row: T): T {
  const r = investecNavReview;
  if (row.id !== r.snapshotId || row.portfolioId !== r.portfolioId
    || row.totalValue !== r.originalValue || row.asOfDate !== "2026-09-23") return row;
  return { ...row, totalValue: r.value, asOfDate: r.date };
}
export function reviewedInvestecHolding<T extends { id: string; snapshotId: string; currentValue: number | null; quantity: number | null; purchaseValue: number | null }>(row: T): T {
  const r = investecNavReview;
  if (row.id !== r.holdingId || row.snapshotId !== r.snapshotId || row.currentValue !== r.originalValue) return row;
  const gain = row.purchaseValue == null ? null : r.value - row.purchaseValue;
  return { ...row, currentValue: r.value,
    marketPrice: row.quantity ? r.value / row.quantity : null,
    gainValue: gain, gainPct: gain != null && row.purchaseValue ? gain / row.purchaseValue * 100 : null };
}
