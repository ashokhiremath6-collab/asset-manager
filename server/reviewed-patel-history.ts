import { sgClosedReviews } from "./reviewed-closed-sg-history";

type Row = Record<string, any>;
type Receipt = { date: string; quantity: number; price: number; amount: number };
export const patelReview = {
  ...sgClosedReviews.find(review => review.isin === "INE244B01030")!,
  purchases: [
    { date: "2025-04-21", quantity: 47000, price: 42.80, amount: 2011600 },
    { date: "2025-12-23", quantity: 8225, price: 27, amount: 222075 },
  ],
  reportedSalePrice: 24.02,
  purchaseIdPrefix: "reviewed-patel-purchase",
  additionalSales: [] as Receipt[],
};
export const siemensReview = {
  ...sgClosedReviews.find(review => review.isin === "INE003A01024")!,
  purchases: [
    { date: "2025-04-21", quantity: 710, price: 2804.20, amount: 1990982 },
    { date: "2025-06-12", quantity: 300, price: 3318.36, amount: 995508 },
  ],
  reportedSalePrice: 3016.75,
  purchaseIdPrefix: "reviewed-siemens-purchase",
  additionalSales: [] as Receipt[],
};
export const southIndianBankReview = {
  ...sgClosedReviews.find(review => review.isin === "INE683A01023")!,
  purchases: [
    { date: "2022-10-25", quantity: 150000, price: 13.56, amount: 2034000 },
    { date: "2025-06-12", quantity: 32500, price: 30.50, amount: 991250 },
  ],
  additionalSales: [{ date: "2022-12-09", quantity: 150000, price: 18.16, amount: 2724000 }],
  reportedSalePrice: 34.61,
  purchaseIdPrefix: "reviewed-south-indian-bank-purchase",
};
export const zeeReview = {
  ...sgClosedReviews.find(review => review.isin === "INE256A01028")!,
  purchases: [{ date: "2025-06-12", quantity: 7400, price: 134.90, amount: 998260 }],
  reportedSalePrice: 69.73,
  purchaseIdPrefix: "reviewed-zee-purchase",
  additionalSales: [] as Receipt[],
};
export const iolReview = {
  ...sgClosedReviews.find(review => review.isin === "INE485C01029")!,
  purchases: [{ date: "2025-04-21", quantity: 28500, price: 68.14, amount: 1941990 }],
  reportedSalePrice: 77.02,
  purchaseIdPrefix: "reviewed-iol-purchase",
  additionalSales: [] as Receipt[],
};
function receipts(review: typeof patelReview) {
  return [
    ...review.purchases.map(row => ({ ...row, action: "BUY" })),
    ...review.additionalSales.map(row => ({ ...row, action: "SELL" })),
  ];
}
function matchers(review: typeof patelReview) {
  const receiptId = (receipt: Receipt & { action: string }) => receipt.action === "BUY"
    ? `${review.purchaseIdPrefix}:${receipt.date}`
    : `${review.purchaseIdPrefix.replace(/-purchase$/, "-sale")}:${receipt.date}`;
  const owned = (row: Row) => row.tenantId === review.tenantId
    && row.portfolioId === review.portfolioId && row.entityId === review.entityId
    && row.currency === review.currency && row.isin === review.isin;
  const saleSource = (row: Row) => owned(row) && row.contractNoteImportId === review.noteId;
  const buySource = (row: Row) => owned(row)
    && receipts(review).some(receipt => row.id === receiptId(receipt));
  return { receiptId, owned, saleSource, buySource };
}

/** Reuse protected broker sale fills; add only the approved missing buys. */
export function projectReviewedPatelHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  return projectReviewedPurchases(rows, tenantId, patelReview);
}
export function projectReviewedSiemensHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  return projectReviewedPurchases(rows, tenantId, siemensReview);
}
export function projectReviewedSouthIndianBankHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  return projectReviewedPurchases(rows, tenantId, southIndianBankReview);
}
export function projectReviewedZeeHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  return projectReviewedPurchases(rows, tenantId, zeeReview);
}
export function projectReviewedIolHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  return projectReviewedPurchases(rows, tenantId, iolReview);
}
function projectReviewedPurchases<T extends Row>(rows: T[], tenantId: string, patelReview: typeof siemensReview): T[] {
  const { receiptId, owned, saleSource, buySource } = matchers(patelReview);
  const approvedReceipts = receipts(patelReview);
  if (tenantId !== patelReview.tenantId) return rows;
  const sales = rows.filter(saleSource), buys = rows.filter(buySource);
  const affected = rows.filter(row => owned(row) && row.tradeDate <= patelReview.throughDate);
  const ids = new Set([...sales.map(row => row.id), ...approvedReceipts.map(receiptId)]);
  const valid = sales.length === patelReview.fillCount
    && new Set(sales.map(row => row.id)).size === patelReview.fillCount
    && sales.every(row => row.action === "SELL" && row.tradeDate === patelReview.saleDate
      && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount) && row.amount > 0
      && !row.correctionOfTransactionId && !row.reversalOfTransactionId && !row.reconciliationLockExcluded)
    && sales.reduce((sum, row) => sum + row.quantity, 0) === patelReview.quantity
    && Math.abs(sales.reduce((sum, row) => sum + Math.fround(row.amount), 0) - patelReview.netProceeds) < 0.02
    && new Set(buys.map(row => row.id)).size === buys.length
    && buys.every(row => {
      const purchase = approvedReceipts.find(p => receiptId(p) === row.id)!;
      return row.action === purchase.action && row.tradeDate === purchase.date && row.quantity === purchase.quantity
        && row.price === purchase.price && row.amount === purchase.amount
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId;
    })
    && affected.every(row => saleSource(row) || buySource(row))
    && !rows.some(row => ids.has(row.correctionOfTransactionId) || ids.has(row.reversalOfTransactionId));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid, positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${patelReview.portfolioId}:${patelReview.entityId}:${patelReview.isin}`,
    positionLinkReason: valid
      ? `Approved ${patelReview.securityName} history: dated purchases totalling ${patelReview.purchases.reduce((sum, row) => sum + row.quantity, 0)} shares, fully sold through ${patelReview.saleDate}; zero remain.`
      : `Approved ${patelReview.securityName} history evidence differs; explicit review is required.`,
  };
  const result = rows.map(row => !affected.includes(row) ? row : {
    ...row, ...annotation,
    ...(saleSource(row) ? { reviewedReportedSalePrice: patelReview.reportedSalePrice } : {}),
  });
  if (valid) for (const purchase of approvedReceipts) {
    const id = receiptId(purchase);
    if (buys.some(row => row.id === id)) continue;
    result.push({
      id, tenantId, portfolioId: patelReview.portfolioId, entityId: patelReview.entityId,
      entityName: "Ashok Hiremath", name: patelReview.securityName, isin: patelReview.isin,
      currency: "INR", action: purchase.action, tradeDate: purchase.date, quantity: purchase.quantity,
      price: purchase.price, amount: purchase.amount, entryMode: "HISTORY_ONLY", assetType: "equity",
      appliedHoldingId: null, sourceReference: "USER_CONFIRMED_HISTORY",
      evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE",
        reportedPrice: purchase.price, quantity: purchase.quantity },
      notes: `User-confirmed ${purchase.action.toLowerCase()}. Cash = shares × reported price; separate charges not supplied. Original snapshot cost retained as evidence.`,
      correctionOfTransactionId: null, reversalOfTransactionId: null,
      createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
    } as unknown as T);
  }
  return result;
}

export function reviewedPatelMutationBlocked(row: Row, kind: string) {
  return [patelReview, siemensReview, southIndianBankReview, zeeReview, iolReview].some(review => {
    if (row.tenantId !== review.tenantId) return false;
    const { receiptId, owned, saleSource } = matchers(review);
    if (receipts(review).some(p => [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId]
      .includes(receiptId(p)))) return true;
    return (kind !== "create" && saleSource(row))
      || (kind === "create" && owned(row) && row.tradeDate <= review.throughDate);
  });
}
