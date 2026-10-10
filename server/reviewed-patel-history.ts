import { sgClosedReviews } from "./reviewed-closed-sg-history";

type Row = Record<string, any>;
export const patelReview = {
  ...sgClosedReviews.find(review => review.isin === "INE244B01030")!,
  purchases: [
    { date: "2025-04-21", quantity: 47000, price: 42.80, amount: 2011600 },
    { date: "2025-12-23", quantity: 8225, price: 27, amount: 222075 },
  ],
  reportedSalePrice: 24.02,
};
const purchaseId = (date: string) => `reviewed-patel-purchase:${date}`;
const owned = (row: Row) => row.tenantId === patelReview.tenantId
  && row.portfolioId === patelReview.portfolioId && row.entityId === patelReview.entityId
  && row.currency === patelReview.currency && row.isin === patelReview.isin;
const saleSource = (row: Row) => owned(row) && row.contractNoteImportId === patelReview.noteId;
const buySource = (row: Row) => owned(row)
  && patelReview.purchases.some(purchase => row.id === purchaseId(purchase.date));

/** Reuse the four protected broker sale fills; add only the two approved missing buys. */
export function projectReviewedPatelHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== patelReview.tenantId) return rows;
  const sales = rows.filter(saleSource), buys = rows.filter(buySource);
  const affected = rows.filter(row => owned(row) && row.tradeDate <= patelReview.throughDate);
  const ids = new Set([...sales.map(row => row.id), ...patelReview.purchases.map(p => purchaseId(p.date))]);
  const valid = sales.length === patelReview.fillCount
    && new Set(sales.map(row => row.id)).size === patelReview.fillCount
    && sales.every(row => row.action === "SELL" && row.tradeDate === patelReview.saleDate
      && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount) && row.amount > 0
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId && !row.reconciliationLockExcluded)
    && sales.reduce((sum, row) => sum + row.quantity, 0) === patelReview.quantity
    && Math.abs(sales.reduce((sum, row) => sum + Math.fround(row.amount), 0) - patelReview.netProceeds) < 0.02
    && new Set(buys.map(row => row.id)).size === buys.length
    && buys.every(row => {
      const purchase = patelReview.purchases.find(p => purchaseId(p.date) === row.id)!;
      return row.action === "BUY" && row.tradeDate === purchase.date && row.quantity === purchase.quantity
        && row.price === purchase.price && row.amount === purchase.amount
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId;
    })
    && affected.every(row => saleSource(row) || buySource(row))
    && !rows.some(row => ids.has(row.correctionOfTransactionId) || ids.has(row.reversalOfTransactionId));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${patelReview.portfolioId}:${patelReview.entityId}:${patelReview.isin}`,
    positionLinkReason: valid
      ? "Approved Patel history: two dated purchases totalling 55,225 shares, fully sold 24 March 2026; zero remain."
      : "Approved Patel history evidence differs; explicit review is required.",
  };
  const result = rows.map(row => !affected.includes(row) ? row : {
    ...row, ...annotation,
    ...(saleSource(row) ? { reviewedReportedSalePrice: patelReview.reportedSalePrice } : {}),
  });
  if (valid) for (const purchase of patelReview.purchases) {
    const id = purchaseId(purchase.date);
    if (buys.some(row => row.id === id)) continue;
    result.push({
      id, tenantId, portfolioId: patelReview.portfolioId, entityId: patelReview.entityId,
      entityName: "Ashok Hiremath", name: patelReview.securityName, isin: patelReview.isin,
      currency: "INR", action: "BUY", tradeDate: purchase.date, quantity: purchase.quantity,
      price: purchase.price, amount: purchase.amount, entryMode: "HISTORY_ONLY", assetType: "equity",
      appliedHoldingId: null, sourceReference: "USER_CONFIRMED_HISTORY",
      evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE",
        reportedPrice: purchase.price, quantity: purchase.quantity },
      notes: "User-confirmed purchase. Cash = shares × reported price; separate charges not supplied. Original snapshot cost retained as evidence.",
      correctionOfTransactionId: null, reversalOfTransactionId: null,
      createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
    } as unknown as T);
  }
  return result;
}

export function reviewedPatelMutationBlocked(row: Row, kind: string) {
  if (row.tenantId !== patelReview.tenantId) return false;
  if (patelReview.purchases.some(p => [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId]
    .includes(purchaseId(p.date)))) return true;
  return (kind !== "create" && saleSource(row))
    || (kind === "create" && owned(row) && row.tradeDate <= patelReview.throughDate);
}
