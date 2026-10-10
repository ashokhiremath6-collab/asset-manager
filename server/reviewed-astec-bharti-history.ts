import { astecIsinSwap, astecIsinReceipts } from "./reviewed-astec-isin-swap";

type Row = Record<string, any>;
export const astecBhartiReview = {
  ...astecIsinSwap, isin: "INE397D01024", units: 530,
  buyDate: "2026-03-06", saleDate: "2026-07-29", salePrice: 1934.90,
  saleAmount: 1025497, throughDate: "2026-10-10",
  saleId: "reviewed-astec-bharti-sale:2026-07-29",
};
const receipts = new Map(astecIsinReceipts.filter(row => row[3] === astecBhartiReview.isin)
  .map(row => [row[0], row]));
const scoped = (row: Row) => row.tenantId === astecBhartiReview.tenantId
  && row.portfolioId === astecBhartiReview.portfolioId && row.entityId === astecBhartiReview.entityId
  && row.currency === "INR" && row.isin === astecBhartiReview.isin;

/** Reuse all five saved purchases; add only the explicitly reported missing sale. */
export function projectReviewedAstecBhartiHistory<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== astecBhartiReview.tenantId) return rows;
  const buys = rows.filter(row => scoped(row) && receipts.has(row.id));
  const sales = rows.filter(row => scoped(row) && row.action === "SELL" && row.tradeDate === astecBhartiReview.saleDate);
  const affected = rows.filter(row => scoped(row) && row.tradeDate <= astecBhartiReview.throughDate);
  const valid = buys.length === 5 && new Set(buys.map(row => row.id)).size === 5
    && buys.every(row => {
      const receipt = receipts.get(row.id)!;
      return !row.positionLinkBlocked && row.contractNoteImportId === astecBhartiReview.noteId
        && row.name === receipt[1] && row.action === "BUY" && row.tradeDate === astecBhartiReview.buyDate
        && row.quantity === receipt[4] && Math.fround(row.amount) === Math.fround(receipt[5])
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId;
    })
    && (!sales.length || (new Set(sales.map(row => row.id)).size === sales.length
      && sales.every(row => row.quantity > 0 && Number.isFinite(row.amount)
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId && !row.positionLinkBlocked)
      && sales.reduce((sum, row) => sum + row.quantity, 0) === astecBhartiReview.units
      && Math.abs(sales.reduce((sum, row) => sum + row.amount, 0) - astecBhartiReview.saleAmount) < 0.02))
    && affected.every(row => receipts.has(row.id) || sales.some(sale => sale.id === row.id))
    && !rows.some(row => [...buys, ...sales].some(source =>
      row.correctionOfTransactionId === source.id || row.reversalOfTransactionId === source.id));
  const annotation = {
    positionLinkHistorical: valid, positionLinkBlocked: !valid,
    positionLinkSourceMissing: false,
    positionHistoryKey: `reviewed-closed:${astecBhartiReview.portfolioId}:${astecBhartiReview.entityId}:${astecBhartiReview.isin}`,
    positionLinkReason: valid
      ? "User-confirmed Astec Bharti Airtel cycle: 530 bought 6 March 2026 and all sold 29 July 2026; zero remaining. Original broker purchase cash retained."
      : "Approved Astec Bharti Airtel evidence differs; explicit review is required.",
  };
  const result = rows.map(row => affected.includes(row) ? { ...row, ...annotation } : row);
  if (valid && !sales.length) result.push({
    id: astecBhartiReview.saleId, tenantId, portfolioId: astecBhartiReview.portfolioId,
    entityId: astecBhartiReview.entityId, entityName: "Astec Crop Care Pvt Ltd",
    name: "Bharti Airtel Ltd.", isin: astecBhartiReview.isin, currency: "INR",
    action: "SELL", tradeDate: astecBhartiReview.saleDate, quantity: astecBhartiReview.units,
    price: astecBhartiReview.salePrice, amount: astecBhartiReview.saleAmount,
    entryMode: "HISTORY_ONLY", assetType: "equity", appliedHoldingId: null,
    sourceReference: "USER_CONFIRMED_HISTORY",
    notes: "User-confirmed sale at ₹1,934.90 per share. ₹10,25,497 derived from 530 × reported price; separate brokerage, charges and broker net settlement were not supplied.",
    evidenceJson: { source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE",
      reportedPrice: astecBhartiReview.salePrice, quantity: astecBhartiReview.units },
    correctionOfTransactionId: null, reversalOfTransactionId: null,
    createdAt: new Date("2026-10-10T00:00:00Z"), ...annotation,
  } as unknown as T);
  return result;
}

export function reviewedAstecBhartiMutationBlocked(row: Row, kind: string) {
  if (row.tenantId !== astecBhartiReview.tenantId) return false;
  if ([row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].includes(astecBhartiReview.saleId)) return true;
  return scoped(row) && (receipts.has(row.id) || (kind === "create"
    ? row.tradeDate && row.tradeDate <= astecBhartiReview.throughDate
    : row.action === "SELL" && row.tradeDate === astecBhartiReview.saleDate));
}
