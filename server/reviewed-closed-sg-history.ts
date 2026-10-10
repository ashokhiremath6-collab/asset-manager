// Approved position evidence, not a purchase transaction or an assumed purchase date.
export const sgClosedScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "22b57e95-5a4a-448f-b3e8-115cc43f21ed",
  currency: "INR", isin: "INE385F01024",
  noteId: "8af6b1a6-ba2b-41a3-911f-c0687858411e",
  saleDate: "2026-05-14", throughDate: "2026-10-10",
  quantity: 10500, cost: 4466826.5, netProceeds: 6254260.836303711,
  fillCount: 297,
  holdingIds: [
    "4d6bf437-163a-408d-85da-4d8e7aae1654",
    "88c99ac2-ba71-4579-a90c-646fe233d173",
    "8c0e9cd7-e62a-47f3-8d9e-014c01600cf3",
  ],
};
type Row = Record<string, any>;
const owned = (row: Row) => row.tenantId === sgClosedScope.tenantId
  && row.portfolioId === sgClosedScope.portfolioId && row.entityId === sgClosedScope.entityId
  && row.currency === sgClosedScope.currency;
const source = (row: Row) => owned(row) && row.contractNoteImportId === sgClosedScope.noteId
  && row.isin === sgClosedScope.isin;
export function reviewedSgOpeningForRows(rows: Row[]) {
  if (rows.length !== sgClosedScope.fillCount || !rows.every(source)
    || new Set(rows.map(row => row.id)).size !== sgClosedScope.fillCount
    || !rows.every(row => row.action === "SELL" && row.tradeDate === sgClosedScope.saleDate)
    || rows.reduce((sum, row) => sum + Number(row.quantity), 0) !== sgClosedScope.quantity
    || Math.abs(rows.reduce((sum, row) => sum + Math.fround(Number(row.amount)), 0) - sgClosedScope.netProceeds) > 0.02)
    return null;
  return { quantity: sgClosedScope.quantity, cost: sgClosedScope.cost, purchaseDate: null,
    sourceHoldingIds: sgClosedScope.holdingIds };
}

export function projectReviewedClosedSgHistory<T extends Row>(rows: T[]): T[] {
  const fills = rows.filter(source);
  if (!fills.length) return rows;
  const complete = reviewedSgOpeningForRows(fills);
  return rows.map(row => source(row) ? {
    ...row, positionLinkHistorical: !!complete,
    ...(!complete ? { positionLinkBlocked: true } : {}),
    positionHistoryKey: `reviewed-closed:${sgClosedScope.portfolioId}:${sgClosedScope.entityId}:${sgClosedScope.isin}`,
    positionLinkReason: complete
      ? "Approved 10,500-share opening position fully sold. Purchase date is unavailable; no purchase cash flow was created."
      : "Protected SG Mart broker evidence differs from the accepted sale; explicit review is required.",
  } : row);
}

export function reviewedSgMutationBlocked(row: Row, kind: "create" | "update" | "delete") {
  if (kind !== "create") return source(row);
  return owned(row) && row.tradeDate && row.tradeDate <= sgClosedScope.throughDate
    && (row.isin === sgClosedScope.isin || sgClosedScope.holdingIds.includes(row.appliedHoldingId));
}
export function reviewedSgPositionMutationBlocked(tenantId: string, holding: Row, changes: Row) {
  if (tenantId !== sgClosedScope.tenantId
    || !sgClosedScope.holdingIds.includes(holding.positionId || holding.id)) return false;
  return ["entityId", "companyName", "currency", "accountId", "isin", "ticker", "securityId",
    "positionId", "quantity", "purchaseValue", "avgCost", "purchaseDate", "rawRowJson"]
    .some(key => key in changes && JSON.stringify(changes[key] ?? null) !== JSON.stringify(holding[key] ?? null));
}
