type Row = Record<string, any>;
export const astecEnteroReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  holdingPortfolioId: "e9a015c4-f619-4757-93da-70d34214b3c0",
  holdingId: "ba6c95ab-518f-4b30-a3f5-09979050c623",
  noteId: "562288cf-dd19-44be-9a20-db436eb23ae8",
  isin: "INE010601016", units: 5730, fillCount: 189,
  sourceDate: "2025-09-08", purchaseDate: "2025-08-08",
  purchaseCash: 6972454.720703125, reportedPurchasePrice: 1216.83,
  saleDate: "2026-07-29", salePrice: 1232.51, saleAmount: 7062282.30,
  throughDate: "2026-10-10", saleId: "reviewed-astec-entero-sale:2026-07-29",
};
const scoped = (row: Row) => row.tenantId === astecEnteroReview.tenantId
  && row.portfolioId === astecEnteroReview.portfolioId && row.entityId === astecEnteroReview.entityId
  && row.currency === "INR" && row.isin === astecEnteroReview.isin;
const source = (row: Row) => scoped(row) && row.contractNoteImportId === astecEnteroReview.noteId;

export function projectReviewedAstecEnteroHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== astecEnteroReview.tenantId) return rows;
  const buys = rows.filter(source);
  const sales = rows.filter(row => scoped(row) && row.action === "SELL" && row.tradeDate === astecEnteroReview.saleDate);
  const affected = rows.filter(row => scoped(row) && row.tradeDate <= astecEnteroReview.throughDate);
  const valid = buys.length === astecEnteroReview.fillCount
    && new Set(buys.map(row => row.id)).size === astecEnteroReview.fillCount
    && buys.every(row => row.action === "BUY" && row.quantity > 0 && Number.isFinite(row.amount) && row.amount > 0
      && !row.positionLinkBlocked && !row.correctionOfTransactionId && !row.reversalOfTransactionId
      && (row.tradeDate === astecEnteroReview.sourceDate || (row.tradeDate === astecEnteroReview.purchaseDate
        && row.reviewedEnteroHistory && row.reviewedOriginalTradeDate === astecEnteroReview.sourceDate)))
    && buys.reduce((sum, row) => sum + row.quantity, 0) === astecEnteroReview.units
    && Math.abs(buys.reduce((sum, row) => sum + Math.fround(row.amount), 0) - astecEnteroReview.purchaseCash) < 0.02
    && (!sales.length || (new Set(sales.map(row => row.id)).size === sales.length
      && sales.every(row => row.quantity > 0 && Number.isFinite(row.amount) && !row.positionLinkBlocked
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
      && sales.reduce((sum, row) => sum + row.quantity, 0) === astecEnteroReview.units
      && Math.abs(sales.reduce((sum, row) => sum + row.amount, 0) - astecEnteroReview.saleAmount) < 0.02))
    && affected.every(row => source(row) || sales.some(sale => sale.id === row.id))
    && !rows.some(row => [...buys, ...sales].some(receipt => row.reversalOfTransactionId === receipt.id
      || row.correctionOfTransactionId === receipt.id));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${astecEnteroReview.portfolioId}:${astecEnteroReview.entityId}:${astecEnteroReview.isin}`,
    positionLinkReason: valid
      ? "User-confirmed Astec Entero cycle: 5,730 bought 8 August 2025 and all sold 29 July 2026; zero remaining."
      : "Approved Astec Entero evidence differs; explicit review is required.",
  };
  const result = rows.map(row => {
    if (!affected.includes(row)) return row;
    if (!valid) return { ...row, ...annotation };
    return { ...row, ...annotation, reviewedEnteroHistory: true, ...(source(row) ? {
      tradeDate: astecEnteroReview.purchaseDate,
      reviewedOriginalTradeDate: astecEnteroReview.sourceDate,
      reviewedReportedPurchasePrice: astecEnteroReview.reportedPurchasePrice,
      reviewedDateCorrectionReason: "User explicitly confirmed 8 August 2025, correcting the saved September date. Original broker cash and source evidence retained.",
    } : {}) };
  });
  if (valid && !sales.length) result.push({
    id: astecEnteroReview.saleId, tenantId, portfolioId: astecEnteroReview.portfolioId,
    entityId: astecEnteroReview.entityId, entityName: "Astec Crop Care Pvt Ltd",
    name: "Entero Healthcare Solutions Ltd", isin: astecEnteroReview.isin, currency: "INR",
    action: "SELL", tradeDate: astecEnteroReview.saleDate, quantity: astecEnteroReview.units,
    price: astecEnteroReview.salePrice, amount: astecEnteroReview.saleAmount,
    entryMode: "HISTORY_ONLY", assetType: "equity", appliedHoldingId: null,
    sourceReference: "USER_CONFIRMED_HISTORY", reviewedEnteroHistory: true,
    notes: "User-confirmed full sale at ₹1,232.51 per share. ₹70,62,282.30 derived from 5,730 × reported price; separate brokerage, charges and broker net settlement were not supplied.",
    evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE",
      reportedPrice: astecEnteroReview.salePrice, quantity: astecEnteroReview.units },
    correctionOfTransactionId: null, reversalOfTransactionId: null,
    createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
  } as unknown as T);
  return result;
}

export function reviewedAstecEnteroMutationBlocked(row: Row, kind: string) {
  if (row.tenantId !== astecEnteroReview.tenantId) return false;
  if ([row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].includes(astecEnteroReview.saleId)) return true;
  return source(row) || (scoped(row) && (kind === "create"
    ? row.tradeDate && row.tradeDate <= astecEnteroReview.throughDate
    : row.action === "SELL" && row.tradeDate === astecEnteroReview.saleDate));
}

/** Hide only the reviewed, stale open snapshot; retain its source for historical reports. */
export function isReviewedAstecEnteroExitedHolding(row: Row, tenantId: string) {
  return tenantId === astecEnteroReview.tenantId && row.entityId === astecEnteroReview.entityId
    && (row.positionId || row.id) === astecEnteroReview.holdingId
    && row.quantity === astecEnteroReview.units;
}
