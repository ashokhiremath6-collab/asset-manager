type Row = Record<string, any>;
export const astecGmrReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  originalAshokId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE776C01039", throughDate: "2026-10-10",
  noteId: "7752638f-0243-4516-aaef-7ffe97343d8a", count: 156,
  buyDate: "2025-07-15", buyPrice: 91.54, units: 54000, buyCash: 4943033.131401062,
  saleDate: "2026-08-07", salePrice: 106.50, saleAmount: 5751000,
  saleId: "reviewed-astec-gmr-sale:2026-08-07",
  holdingId: "68554020-a785-4e25-bbca-d25745f72a08",
  holdingPortfolioId: "e9a015c4-f619-4757-93da-70d34214b3c0",
};
const scope = astecGmrReview;
const scoped = (row: Row) => row.tenantId === scope.tenantId && row.portfolioId === scope.portfolioId
  && row.isin === scope.isin && row.currency === "INR";
const source = (row: Row) => scoped(row) && row.contractNoteImportId === scope.noteId
  && [scope.entityId, scope.originalAshokId].includes(row.entityId);

// Ashok's receipt guard must recognize this reviewed reassignment on subsequent reads.
export const isReviewedAstecGmrPurchase = (row: Row) => source(row)
  && row.entityId === scope.entityId && row.reviewedAstecGmrHistory === true;

export function projectReviewedAstecGmrHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== scope.tenantId) return rows;
  const buys = rows.filter(source);
  const affected = rows.filter(row => source(row)
    || (scoped(row) && row.entityId === scope.entityId && row.tradeDate <= scope.throughDate));
  const ids = new Set(affected.map(row => row.id));
  const sales = affected.filter(row => row.id === scope.saleId);
  const valid = buys.length === scope.count && new Set(buys.map(row => row.id)).size === scope.count
    && buys.every(row => row.action === "BUY" && row.tradeDate === scope.buyDate
      && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount) && row.amount > 0
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
    && buys.reduce((sum, row) => sum + row.quantity, 0) === scope.units
    && Math.abs(buys.reduce((sum, row) => sum + Math.fround(row.amount), 0) - scope.buyCash) < 0.02
    && sales.length <= 1 && sales.every(row => row.action === "SELL" && row.tradeDate === scope.saleDate
      && row.quantity === scope.units && row.price === scope.salePrice && row.amount === scope.saleAmount
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
    && ids.size === affected.length && affected.every(row => source(row) || row.id === scope.saleId)
    && !rows.some(row => ids.has(row.correctionOfTransactionId) || ids.has(row.reversalOfTransactionId)
      || row.correctionOfTransactionId === scope.saleId || row.reversalOfTransactionId === scope.saleId);
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${scope.portfolioId}:${scope.entityId}:${scope.isin}`,
    positionLinkReason: valid
      ? "User-confirmed Astec GMR: 54,000 bought 15 July 2025 and sold 7 August 2026; zero remain. Original purchase cash retained."
      : "Approved Astec GMR receipts differ; explicit review required.",
  };
  const result = rows.map(row => !affected.includes(row) ? row : !valid ? {
    ...row, ...annotation,
  } : {
    ...row, ...annotation, entityId: scope.entityId, entityName: "Astec Crop Care Pvt Ltd",
    appliedHoldingId: null, reconciliationLockExcluded: false, reviewedAstecGmrHistory: true,
    ...(source(row) ? { reviewedReportedPurchasePrice: scope.buyPrice,
      reviewedOriginalScope: row.reviewedOriginalScope || {
        entityId: row.entityId, entityName: row.entityName, portfolioId: row.portfolioId,
        appliedHoldingId: row.appliedHoldingId, reconciliationLockExcluded: row.reconciliationLockExcluded,
      } } : {}),
  });
  if (valid && !sales.length) result.push({
    id: scope.saleId, tenantId, portfolioId: scope.portfolioId, entityId: scope.entityId,
    entityName: "Astec Crop Care Pvt Ltd", name: "GMR Airports Limited", isin: scope.isin, currency: "INR",
    action: "SELL", tradeDate: scope.saleDate, quantity: scope.units, price: scope.salePrice,
    amount: scope.saleAmount, appliedHoldingId: null, reconciliationLockExcluded: false,
    entryMode: "HISTORY_ONLY", assetType: "equity", reviewedAstecGmrHistory: true,
    sourceReference: "USER_CONFIRMED_HISTORY",
    notes: "User-confirmed full sale on 7 August 2026. ₹57,51,000 derived from 54,000 × ₹106.50; separate broker net settlement and charges not supplied.",
    evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE", quantity: scope.units, reportedPrice: scope.salePrice },
    correctionOfTransactionId: null, reversalOfTransactionId: null,
    createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
  } as unknown as T);
  return result;
}
export function reviewedAstecGmrMutationBlocked(row: Row, kind: string) {
  return row.tenantId === scope.tenantId && (source(row)
    || [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].includes(scope.saleId)
    || (kind === "create" && scoped(row) && row.entityId === scope.entityId && row.tradeDate && row.tradeDate <= scope.throughDate));
}
const holdingMatches = (row: Row) => row.entityId === scope.entityId
  && (row.positionId || row.id) === scope.holdingId && (!row.tenantId || row.tenantId === scope.tenantId)
  && (!row.portfolioId || row.portfolioId === scope.holdingPortfolioId)
  && (!row.currency || row.currency === "INR") && (!row.isin || row.isin === scope.isin);
export function reviewedAstecGmrHolding<T extends Row>(row: T): T {
  if (!holdingMatches(row)) return row;
  return { ...row, quantity: 0, currentValue: 0, purchaseValue: 0, avgCost: 0,
    rawRowJson: { ...row.rawRowJson, __removedDirectStock: true },
    reviewedExitReason: "User confirmed Astec GMR fully sold on 7 August 2026; original snapshot retained." };
}
export const reviewedAstecGmrPositionBlocked = (tenantId: string, row: Row, changes: Row) =>
  tenantId === scope.tenantId && holdingMatches(row)
  && ["quantity", "purchaseValue", "avgCost", "purchaseDate", "entityId", "isin", "ticker", "currency"].some(key => key in changes);
