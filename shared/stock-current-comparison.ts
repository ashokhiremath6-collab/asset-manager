type Holding = { id: string; companyName?: string; entityId?: string | null; currency?: string | null;
  quantity?: number | null; currentValue?: number | null; valuation?: { asOfDate?: string | null }; priceDate?: string | null };
type HistoryRow = { currentHoldingId?: string | null; name: string; entityId?: string | null; currency: string;
  closingQuantity: number | null; endValue: number | null; endValuationDate?: string | null; status: string };

/** Exact source-row comparison only. Never match by a similar company name or fill missing values with zero. */
export function compareCurrentStockRows(current: Holding[], history: HistoryRow[]) {
  const key = (r: { entityId?: string | null; currency?: string | null }, id: string) =>
    JSON.stringify([r.entityId || null, r.currency || "INR", id]);
  const byId = new Map(history.filter(r => r.currentHoldingId).map(r => [key(r, r.currentHoldingId!), r]));
  const compared = new Set<HistoryRow>();
  const rows = current.map(h => {
    const r = byId.get(key(h, h.id));
    if (r) compared.add(r);
    const currentDate = h.valuation?.asOfDate || h.priceDate || null;
    const valueKnown = typeof h.currentValue === "number" && Number.isFinite(h.currentValue)
      && r?.status === "ok" && r.endValue != null;
    const quantityMatches = r?.closingQuantity != null && h.quantity != null && Math.abs(r.closingQuantity - h.quantity) < 1e-6;
    const reason = !r ? "Missing from reconstructed history" : r.status !== "ok" ? "History unresolved"
      : !quantityMatches ? "Share quantity differs" : !valueKnown ? "Valuation unavailable"
      : currentDate !== r.endValuationDate ? "Price observation dates differ"
      : Math.abs(r.endValue! - h.currentValue!) > 0.01 ? "Valuation differs" : null;
    return { name: h.companyName || r?.name || "Stock", currency: h.currency || "INR",
      currentValue: h.currentValue ?? null, historyValue: r?.endValue ?? null,
      currentQuantity: h.quantity ?? null, historyQuantity: r?.closingQuantity ?? null, reason };
  });
  for (const r of history) {
    if (compared.has(r) || (r.status === "ok" && r.closingQuantity === 0 && r.endValue === 0)) continue;
    rows.push({ name: r.name, currency: r.currency, currentValue: null, historyValue: r.endValue,
      currentQuantity: null, historyQuantity: r.closingQuantity, reason: "Not in the current holdings set" });
  }
  return { rows, differences: rows.filter(r => r.reason), matched: rows.filter(r => !r.reason).length };
}