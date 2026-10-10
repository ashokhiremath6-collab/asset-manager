// User-approved closed cycle. Keep all source rows; never manufacture a zeroing trade.
export const cholaClosedScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  isin: "INE149A01033", currency: "INR",
  holdingId: "dcf7578e-064a-44de-ba64-f92fe60cd165",
  throughDate: "2026-10-10",
};
type Row = Record<string, any>;
export const cholaDuplicateSaleId = "4c2dff9b-bd27-404e-a6a2-c3828a10f2e5";
export const cholaManualReceipts: Array<[string, string, string, number, number]> = [
  ["d3e954b7-ff4a-4400-b733-c51a7dd1fd9b", "BUY", "2022-12-01", 4200, 2517228],
  ["9717b72e-7168-4052-b126-1ffe1afbdb1e", "BUY", "2022-12-12", 1455, 872607.1],
  ["da8479ca-a0b8-4ea7-908f-6cea2a053eb9", "BUY", "2023-01-11", 4600, 3374928],
  ["91adf14c-ee4d-4530-9a8d-384b9558f01d", "DIVIDEND", "2023-08-03", 0, 10255],
  ["fb5e8da9-55e7-4b6d-9def-8fead480f2c8", "BUY", "2023-12-01", 4000, 3894480],
  ["063fc606-e509-46d5-b530-d7707da5cc1b", "BUY", "2023-12-14", 3250, 3352505],
  ["78b88b0d-aeb0-4665-9cac-6b1eb7ad5e67", "DIVIDEND", "2024-08-02", 0, 9627.75],
  ["dc0b221c-f457-4fa7-bab4-7dbcdb0c6869", "DIVIDEND", "2024-08-02", 0, 9628],
  ["9f097226-3732-407d-a3a4-7c539539f4de", "DIVIDEND", "2025-07-28", 0, 22756.5],
  ["4cefce34-7471-4d50-8624-685ee12a9289", "DIVIDEND", "2025-08-01", 0, 22756.5],
  ["5fdf7177-2a52-4a46-9725-fd3c85bc5ef6", "SELL", "2026-08-07", 5000, 8154800],
  ["6266374e-016c-4b0c-ae3c-0ec7f3ccd992", "SELL", "2026-09-11", 4080, 6120000],
];
export const cholaBrokerReceipts = [
  { id: "2d9bc53a-1e9d-42a1-9d94-87535f297001", date: "2026-07-30", count: 237, units: 1670, cash: 2508408.380126953 },
  { id: "5aaffc74-ceb8-4b5c-8a10-6794581785b2", date: "2026-09-15", count: 374, units: 6755, cash: 10215468.911865234 },
];
const manualIds = new Set(cholaManualReceipts.map(row => row[0]));
const protectedIds = new Set([...manualIds, cholaDuplicateSaleId, "d823f9eb-0cd3-4aef-a148-2dc7f88de517"]);
const owned = (row: Row) => row.tenantId === cholaClosedScope.tenantId
  && row.portfolioId === cholaClosedScope.portfolioId && row.entityId === cholaClosedScope.entityId
  && row.currency === "INR";
const broker = (row: Row) => row.isin === cholaClosedScope.isin
  && cholaBrokerReceipts.some(receipt => receipt.id === row.contractNoteImportId);
function matchesBrokerReceipt(rows: Row[], receipt: typeof cholaBrokerReceipts[number]) {
  const group = rows.filter(row => row.contractNoteImportId === receipt.id && row.isin === cholaClosedScope.isin);
  return group.length === receipt.count && new Set(group.map(row => row.id)).size === receipt.count
    && group.every(row => row.action === "SELL" && row.tradeDate === receipt.date)
    && group.reduce((sum, row) => sum + Number(row.quantity), 0) === receipt.units
    // Compare at PostgreSQL REAL storage precision, not its shortened exported decimal.
    && Math.abs(group.reduce((sum, row) => sum + Math.fround(Number(row.amount)), 0) - receipt.cash) < 0.02;
}

/** Shared reads retire the exact duplicate only when its genuine broker fills are present. */
export function projectReviewedCholaTrades<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== cholaClosedScope.tenantId) return rows;
  const complete = matchesBrokerReceipt(rows.filter(owned), cholaBrokerReceipts[0]);
  return rows.map(row => owned(row) && row.id === cholaDuplicateSaleId ? {
    ...row, reconciliationLockExcluded: complete,
    positionLinkReason: complete
      ? "Approved duplicate of the 30 July broker sale; retained as audit evidence. Broker net proceeds are authoritative."
      : "Protected broker sale evidence is incomplete or changed; review required.",
    ...(!complete ? { positionLinkBlocked: true } : {}),
  } : row);
}

/** Run after current-version selection and ordinary snapshot linking. */
export function projectReviewedClosedCholaHistory<T extends Row>(rows: T[]): T[] {
  const scoped = rows.filter(owned);
  const accepted = scoped.filter(row => manualIds.has(row.id) || broker(row));
  const valid = cholaManualReceipts.every(([id, action, date, quantity, amount]) => {
    const found = accepted.filter(row => row.id === id);
    return found.length === 1 && found[0].action === action && found[0].tradeDate === date
      && Number(found[0].quantity) === quantity && Math.fround(Number(found[0].amount)) === Math.fround(amount);
  }) && cholaBrokerReceipts.every(receipt => matchesBrokerReceipt(scoped, receipt))
    && accepted.reduce((sum, row) => sum + (row.action === "BUY" ? Number(row.quantity)
      : row.action === "SELL" ? -Number(row.quantity) : 0), 0) === 0;
  if (!valid) return rows.map(row => owned(row) && (manualIds.has(row.id) || broker(row)) ? {
    ...row, positionLinkHistorical: false, positionLinkBlocked: true,
    positionLinkReason: "Protected closed history differs from the accepted receipts; explicit review is required.",
  } : row);
  return rows.map(row => owned(row) && (manualIds.has(row.id) || broker(row)) ? {
    ...row, positionLinkHistorical: true,
    positionHistoryKey: `reviewed-closed:${cholaClosedScope.portfolioId}:${cholaClosedScope.entityId}:${cholaClosedScope.isin}`,
    positionLinkReason: "User-approved complete working history: 17,505 shares purchased and sold; zero closing balance.",
  } : row);
}

export function reviewedCholaMutationBlocked(row: Row, kind: "create" | "update" | "delete"): boolean {
  if (row.tenantId !== cholaClosedScope.tenantId) return false;
  const target = kind === "create" ? row.correctionOfTransactionId || row.reversalOfTransactionId : row.id;
  if (protectedIds.has(target)) return true;
  if (!owned(row)) return false;
  if (kind !== "create") return broker(row);
  return !!row.tradeDate && row.tradeDate <= cholaClosedScope.throughDate
    && (row.isin === cholaClosedScope.isin || row.appliedHoldingId === cholaClosedScope.holdingId);
}
