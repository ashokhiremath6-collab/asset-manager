/**
 * A parsed broker trade ID is not globally unique, even within a note.
 * Preserve separate orders, securities, owners and different fill economics.
 * This key detects repeated source rows; it never merges economic events
 * merely because they occurred on the same day.
 */
export function brokerFillSourceKey(row: {
  sourceFileHash?: string | null; brokerTradeId?: string | null; brokerOrderId?: string | null;
  tenantId?: string | null; portfolioId?: string | null; entityId?: string | null;
  isin?: string | null; ticker?: string | null; name?: string | null;
  currency?: string | null; action?: string | null; tradeDate?: string | null;
  quantity?: number | null; price?: number | null; amount?: number | null; signedCashAmount?: number | null;
}): string | null {
  const clean = (v: string | null | undefined) => (v || "").trim();
  const source = clean(row.sourceFileHash);
  const trade = clean(row.brokerTradeId);
  const order = clean(row.brokerOrderId);
  if (!source || (!trade && !order)) return null;
  // With only an order ID, different fills of that order are not duplicates
  // unless their dated price/quantity evidence is also present.
  if (!trade && (!row.tradeDate || !row.action || row.quantity == null || row.price == null)) return null;
  return JSON.stringify([
    "broker-fill", source, trade, order,
    clean(row.tenantId), clean(row.portfolioId), clean(row.entityId),
    clean(row.isin).toUpperCase() || clean(row.ticker).toUpperCase() || clean(row.name),
    clean(row.currency).toUpperCase(), row.tradeDate || "", row.action || "",
    row.quantity ?? null, row.price ?? null, row.amount ?? null, row.signedCashAmount ?? null,
  ]);
}