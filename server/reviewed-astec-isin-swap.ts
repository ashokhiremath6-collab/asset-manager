// Approved identity-only correction. Original broker fills and money remain stored.
export const astecIsinSwap = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  noteId: "7a2a6d80-9263-44d4-84a0-075f4d851e65",
};
type Row = Record<string, any>;
type Receipt = [string, string, string, string, number, number];
export const astecIsinReceipts: Receipt[] = [
  ["027ee046-6aab-4dca-9777-e8e4c1a18b02", "BHARTI AIRTEL LTD.", "INF204KB14I2", "INE397D01024", 43, 80832.07],
  ["9bbe0349-880f-4928-8a3b-4e5c6dbba7ba", "BHARTI AIRTEL LTD.", "INF204KB14I2", "INE397D01024", 163, 306295.66],
  ["a49ea09e-dd0e-4df7-b572-79856a601d06", "BHARTI AIRTEL LTD.", "INF204KB14I2", "INE397D01024", 100, 187981.55],
  ["bb8ee802-5b4a-4638-88eb-d4d6a0444251", "BHARTI AIRTEL LTD.", "INF204KB14I2", "INE397D01024", 104, 195500.81],
  ["cf860751-0991-425c-b1de-159b34e93bc2", "BHARTI AIRTEL LTD.", "INF204KB14I2", "INE397D01024", 120, 225553.81],
  ["702c4583-2ae6-46e8-b91e-2577eb5a24cb", "NIP IND ETF NIFTY BE", "INE397D01024", "INF204KB14I2", 1774, 494267.1],
  ["e26efbc8-7852-4362-b1e2-d6beb48abab2", "NIP IND ETF NIFTY BE", "INE397D01024", "INF204KB14I2", 1806, 503182.84],
];
const receipts = new Map(astecIsinReceipts.map(receipt => [receipt[0], receipt]));
const scoped = (row: Row) => row.tenantId === astecIsinSwap.tenantId
  && row.entityId === astecIsinSwap.entityId && row.portfolioId === astecIsinSwap.portfolioId
  && row.contractNoteImportId === astecIsinSwap.noteId && row.currency === "INR";
export function projectReviewedAstecIsins<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== astecIsinSwap.tenantId) return rows;
  const targeted = rows.filter(row => receipts.has(row.id) && scoped(row));
  const complete = targeted.length === 7 && new Set(targeted.map(row => row.id)).size === 7
    && targeted.every(row => {
      const [, name, oldIsin, newIsin, quantity, amount] = receipts.get(row.id)!;
      return row.name === name && row.rawSourceText?.includes(name)
        && [oldIsin, newIsin].includes(row.isin) && row.action === "BUY" && row.tradeDate === "2026-03-06"
        && row.quantity === quantity && Math.fround(row.amount) === Math.fround(amount)
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId;
    }) && !rows.some(row => receipts.has(row.correctionOfTransactionId) || receipts.has(row.reversalOfTransactionId));
  return rows.map(row => {
    if (!receipts.has(row.id) || !scoped(row)) return row;
    if (!complete) return { ...row, positionLinkBlocked: true,
      positionLinkReason: "Approved Astec identity evidence differs; explicit review is required." };
    const receipt = receipts.get(row.id)!;
    return { ...row, isin: receipt[3], reviewedIsinCorrection: {
      originalIsin: receipt[2], approvedIsin: receipt[3],
      reason: "User-approved correction of swapped Nifty BeES and Bharti Airtel identifiers; original cash and source text retained.",
    } };
  });
}
export function reviewedAstecIsinMutationBlocked(row: Row) {
  return scoped(row) && receipts.has(row.id);
}
