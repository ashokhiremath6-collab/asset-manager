type Row = Record<string, any>;
export const ashEnteroReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  isin: "INE010601016", throughDate: "2026-10-10",
  purchases: [
    { date: "2025-06-12", quantity: 4150, price: 1200.16, amount: 4980664 },
    { date: "2025-06-17", quantity: 1326, price: 1167.61, amount: 1548250.86 },
    { date: "2025-06-23", quantity: 7313, price: 1118, amount: 8175934 },
    { date: "2025-06-24", quantity: 1687, price: 1146.26, amount: 1933740.62 },
  ],
  sales: [
    { id: "5c6a7feb-024e-45ad-a594-400624687a68", date: "2025-09-08", count: 20, units: 11000, cash: 13112329.293945312, reportedPrice: 1192.03 },
    { id: "22e99355-755e-4324-b22a-e1730e5ff2d0", date: "2025-09-09", count: 18, units: 3476, cash: 4078190.7193603516, reportedPrice: 1173.24 },
  ],
  saleDate: "2025-09-08",
};
const purchaseId = (date: string) => `reviewed-ashok-entero-buy:${date}`;
const scoped = (row: Row) => row.tenantId === ashEnteroReview.tenantId
  && row.portfolioId === ashEnteroReview.portfolioId && row.currency === "INR" && row.isin === ashEnteroReview.isin;
const saleSource = (row: Row) => scoped(row)
  && ashEnteroReview.sales.some((note, index) => row.contractNoteImportId === note.id
    && (row.entityId === ashEnteroReview.entityId || (index === 0 && !row.entityId)));
const reviewedBuy = (row: Row) => scoped(row) && row.entityId === ashEnteroReview.entityId
  && ashEnteroReview.purchases.some(purchase => row.id === purchaseId(purchase.date));

/** Explicitly supplied purchases, exact retained broker sales, and audited owner/date corrections. */
export function projectReviewedAshokEnteroHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== ashEnteroReview.tenantId) return rows;
  const evidence = rows.filter(saleSource);
  const purchases = rows.filter(reviewedBuy);
  const affected = rows.filter(row => saleSource(row) || reviewedBuy(row)
    || (scoped(row) && row.entityId === ashEnteroReview.entityId && row.tradeDate <= ashEnteroReview.throughDate));
  const evidenceIds = new Set([...evidence, ...purchases].map(row => row.id));
  const valid = ashEnteroReview.sales.every(note => {
    const fills = evidence.filter(row => row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === "SELL" && row.quantity > 0 && Number.isFinite(row.amount)
        && !row.positionLinkBlocked && !row.correctionOfTransactionId && !row.reversalOfTransactionId
        && (row.tradeDate === note.date || (row.reviewedAshokEntero && row.tradeDate === ashEnteroReview.saleDate
          && row.reviewedOriginalTradeDate === note.date)))
      && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
  }) && purchases.every(row => {
    const receipt = ashEnteroReview.purchases.find(purchase => row.id === purchaseId(purchase.date))!;
    return row.action === "BUY" && row.tradeDate === receipt.date && row.quantity === receipt.quantity
      && row.price === receipt.price && row.amount === receipt.amount
      && !row.positionLinkBlocked && !row.correctionOfTransactionId && !row.reversalOfTransactionId;
  }) && new Set(purchases.map(row => row.id)).size === purchases.length
    && affected.every(row => saleSource(row) || reviewedBuy(row))
    && !rows.some(row => evidenceIds.has(row.correctionOfTransactionId) || evidenceIds.has(row.reversalOfTransactionId)
      || ashEnteroReview.purchases.some(purchase => [row.correctionOfTransactionId, row.reversalOfTransactionId].includes(purchaseId(purchase.date))));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${ashEnteroReview.portfolioId}:${ashEnteroReview.entityId}:${ashEnteroReview.isin}`,
    positionLinkReason: valid
      ? "User-confirmed Ashok Entero history: four June 2025 purchases, 14,476 shares sold 8 September 2025; zero remaining."
      : "Approved Ashok Entero evidence differs; explicit review required.",
  };
  const result = rows.map(row => !affected.includes(row) ? row : !valid ? { ...row, ...annotation } : {
    ...row, ...annotation, reviewedAshokEntero: true,
    ...(saleSource(row) ? {
      entityId: ashEnteroReview.entityId, entityName: "Ashok Hiremath", tradeDate: ashEnteroReview.saleDate,
      reviewedOriginalTradeDate: row.reviewedOriginalTradeDate || row.tradeDate,
      reviewedOriginalScope: row.reviewedOriginalScope || { entityId: row.entityId, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId },
      reviewedReportedSalePrice: ashEnteroReview.sales.find(note => note.id === row.contractNoteImportId)!.reportedPrice,
      reviewedDateCorrectionReason: "User supplied both sales as 8 September 2025; original broker date and actual settlement amounts retained.",
    } : {}),
  });
  if (valid) for (const purchase of ashEnteroReview.purchases) {
    const id = purchaseId(purchase.date);
    if (purchases.some(row => row.id === id)) continue;
    result.push({
      id, tenantId, portfolioId: ashEnteroReview.portfolioId, entityId: ashEnteroReview.entityId,
      entityName: "Ashok Hiremath", name: "Entero Healthcare Solutions Ltd", isin: ashEnteroReview.isin,
      currency: "INR", action: "BUY", tradeDate: purchase.date, quantity: purchase.quantity,
      price: purchase.price, amount: purchase.amount, entryMode: "HISTORY_ONLY", assetType: "equity",
      appliedHoldingId: null, sourceReference: "USER_CONFIRMED_HISTORY", reviewedAshokEntero: true,
      notes: "User-supplied purchase date, shares and price. Cash derived from quantity × reported price; separate brokerage and charges not supplied.",
      evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE",
        reportedPrice: purchase.price, quantity: purchase.quantity },
      correctionOfTransactionId: null, reversalOfTransactionId: null,
      createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
    } as unknown as T);
  }
  return result;
}

export function reviewedAshokEnteroMutationBlocked(row: Row, kind: string) {
  if (row.tenantId !== ashEnteroReview.tenantId) return false;
  if (ashEnteroReview.purchases.some(purchase =>
    [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].includes(purchaseId(purchase.date)))) return true;
  return saleSource(row) || (kind === "create" && scoped(row) && row.entityId === ashEnteroReview.entityId
    && row.tradeDate && row.tradeDate <= ashEnteroReview.throughDate);
}
