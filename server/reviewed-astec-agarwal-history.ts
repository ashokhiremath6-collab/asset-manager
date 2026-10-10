type Row = Record<string, any>;
export const astecAgarwalReview = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  originalAshokId: "385d6231-c13c-476c-85b1-5e5035137e62",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe", isin: "INE934C01018",
  purchases: [
    { date: "2022-11-02", quantity: 220, price: 1319.30 },
    { date: "2022-11-04", quantity: 1109, price: 1448.42 },
    { date: "2022-11-10", quantity: 843, price: 1400.85 },
    { date: "2022-11-11", quantity: 4, price: 1388.75 },
    { date: "2024-07-02", quantity: 850, price: 3244.86 },
  ],
  sales: [
    { id: "7752638f-0243-4516-aaef-7ffe97343d8a", date: "2025-07-15", count: 8, units: 2200, cash: 9664918.158691406, reportedPrice: 4393.14 },
    { id: "1afff7bb-04b8-4498-be04-4fedc6fd15fc", date: "2025-07-17", count: 1, units: 826, cash: 3671011.25, reportedPrice: 4444.32 },
  ],
};
const scope = astecAgarwalReview;
const purchaseId = (date: string) => `reviewed-astec-agarwal-buy:${date}`;
const scoped = (row: Row) => row.tenantId === scope.tenantId && row.portfolioId === scope.portfolioId
  && row.isin === scope.isin && row.currency === "INR";
const source = (row: Row) => scoped(row) && scope.sales.some((note, index) =>
  row.contractNoteImportId === note.id && (row.entityId === scope.entityId
    || (index === 0 && row.entityId === scope.originalAshokId)));
const approvedBuy = (row: Row) => scoped(row) && row.entityId === scope.entityId
  && scope.purchases.some(purchase => row.id === purchaseId(purchase.date));
const cost = (purchase: typeof scope.purchases[number]) => Math.round(purchase.quantity * purchase.price * 100) / 100;

/** Run before Ashok's screenshot baseline retires its disputed 2,200-share sale. */
export function projectReviewedAstecAgarwalHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== scope.tenantId) return rows;
  const affected = rows.filter(row => source(row) || approvedBuy(row)
    || (scoped(row) && row.entityId === scope.entityId && row.tradeDate <= "2026-10-10"));
  const affectedIds = new Set(affected.map(row => row.id));
  const valid = scope.sales.every(note => {
    const fills = affected.filter(row => source(row) && row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === "SELL" && row.tradeDate === note.date && row.quantity > 0
        && Number.isFinite(row.amount) && row.amount > 0 && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
      && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
  }) && new Set(affected.map(row => row.id)).size === affected.length
    && affected.every(row => source(row) || (approvedBuy(row) && scope.purchases.some(purchase =>
      row.id === purchaseId(purchase.date) && row.action === "BUY" && row.tradeDate === purchase.date
      && row.quantity === purchase.quantity && row.price === purchase.price && row.amount === cost(purchase)
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId)))
    && !rows.some(row => affectedIds.has(row.correctionOfTransactionId) || affectedIds.has(row.reversalOfTransactionId)
      || scope.purchases.some(purchase => [row.correctionOfTransactionId, row.reversalOfTransactionId].includes(purchaseId(purchase.date))));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${scope.portfolioId}:${scope.entityId}:${scope.isin}`,
    positionLinkReason: valid
      ? "User-confirmed Astec Dr Agarwal history: 3,026 bought and sold; zero remaining. The July 15 sale belongs to Astec, not Ashok."
      : "Approved Astec Dr Agarwal receipts differ; explicit review required.",
  };
  const result = rows.map(row => !affected.includes(row) ? row : !valid ? { ...row, ...annotation } : {
    ...row, ...annotation, entityId: scope.entityId, entityName: "Astec Crop Care Pvt Ltd", appliedHoldingId: null,
    reviewedAstecAgarwalHistory: true,
    ...(source(row) ? {
      reviewedOriginalScope: row.reviewedOriginalScope || {
        entityId: row.entityId, entityName: row.entityName, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId,
      },
      reviewedReportedSalePrice: scope.sales.find(note => note.id === row.contractNoteImportId)!.reportedPrice,
    } : {}),
  });
  if (valid) for (const purchase of scope.purchases) {
    const id = purchaseId(purchase.date);
    if (rows.some(row => row.id === id)) continue;
    result.push({
      id, tenantId, entityId: scope.entityId, entityName: "Astec Crop Care Pvt Ltd",
      portfolioId: scope.portfolioId, name: "Dr Agarwals Eye Hospital Ltd.", isin: scope.isin, currency: "INR",
      action: "BUY", tradeDate: purchase.date, quantity: purchase.quantity, price: purchase.price, amount: cost(purchase),
      appliedHoldingId: null, entryMode: "HISTORY_ONLY", assetType: "equity", reviewedAstecAgarwalHistory: true,
      sourceReference: "USER_CONFIRMED_HISTORY",
      notes: "User-supplied purchase date, quantity and unit price; price-derived cash. Separate brokerage and charges not supplied.",
      evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE", reportedPrice: purchase.price, quantity: purchase.quantity },
      correctionOfTransactionId: null, reversalOfTransactionId: null, createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
    } as unknown as T);
  }
  return result;
}

export function reviewedAstecAgarwalMutationBlocked(row: Row, kind: string) {
  if (row.tenantId !== scope.tenantId) return false;
  return source(row) || scope.purchases.some(purchase =>
    [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].includes(purchaseId(purchase.date)))
    || (kind === "create" && scoped(row) && row.entityId === scope.entityId && row.tradeDate && row.tradeDate <= "2026-10-10");
}
