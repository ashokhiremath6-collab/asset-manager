import { addDaysIso } from "./gains-statement";
import { matchIntelligenceName, normalizeIntelligenceName } from "./intelligence-name-match";
import { fetchIntelligenceStockChart } from "./historical-gains-valuation";
import { periodIrrPct } from "./period-performance";

export interface StockTrade {
  id?: string; portfolioId?: string | null; entityId?: string | null;
  tradeDate: string; action?: string; name?: string; isin?: string | null;
  ticker?: string | null; currency?: string | null; quantity?: number | null;
  amount?: number | null; charges?: number | null; reversalOfTransactionId?: string | null;
  needsReview?: boolean | null; exchange?: string | null;
}
export interface ScopedStock {
  name: string; symbol: string | null; currency: string; account: string; owner: string;
  anchors: Array<{ date: string; quantity: number }>;
  trades: StockTrade[]; identityIssue?: string;
}
export interface StockPerformanceQuery {
  target: string; months: number; openingDate: string | null; endDate: string | null;
  personal: boolean; offset: number;
}
type Quote = { date: string; close: number; adjusted: number | null };
export interface StockChart {
  quotes: Quote[]; splits: string[]; dividends: string[];
}
function iso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === value;
}
export function stockWindow(query: StockPerformanceQuery, today: string) {
  const closing = query.endDate || today;
  if (!iso(closing) || closing > today) throw new SyntaxError("Invalid stock performance closing date");
  const d = new Date(`${closing}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - query.months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  const opening = query.openingDate || d.toISOString().slice(0, 10);
  if (!iso(opening) || opening >= closing) throw new SyntaxError("Invalid stock performance opening date");
  return { opening, closing };
}
export function normalizeStockChart(raw: any, symbol: string, currency: string): StockChart {
  if (raw?.meta?.symbol?.toUpperCase() !== symbol.toUpperCase() || raw?.meta?.currency !== currency ||
      !raw?.meta?.exchangeTimezoneName)
    throw new Error("Historical price identity, currency or exchange timezone could not be verified.");
  const date = (value: unknown) => {
    const d = new Date(value as string);
    return Number.isFinite(+d) ? d.toLocaleDateString("en-CA", { timeZone: raw.meta.exchangeTimezoneName }) : "";
  };
  const quotes = (raw.quotes || []).flatMap((q: any) => {
    const day = date(q.date);
    return iso(day) && typeof q.close === "number" && q.close > 0 && Number.isFinite(q.close)
      ? [{ date: day, close: q.close, adjusted: typeof q.adjclose === "number" && q.adjclose > 0 && Number.isFinite(q.adjclose) ? q.adjclose : null }] : [];
  }).sort((a: Quote, b: Quote) => a.date.localeCompare(b.date));
  return { quotes,
    splits: Object.values(raw.events?.splits || {}).map((e: any) => date(e.date)).filter(iso),
    dividends: Object.values(raw.events?.dividends || {}).map((e: any) => date(e.date)).filter(iso) };
}
const near = (quotes: Quote[], boundary: string) => {
  const q = quotes.filter(q => q.date <= boundary).at(-1);
  return q && q.date >= addDaysIso(boundary, -7) ? q : null;
};
const unavailable = (reason: string) => ({ status: "unavailable", reason });

/** Ledger quantities must reconcile, not be invented from cost or purchase dates. */
export function recordedStockXirr(stock: ScopedStock, chart: StockChart, opening: string, closing: string) {
  const reversed = new Set(stock.trades.map(t => t.reversalOfTransactionId).filter(Boolean));
  const trades = stock.trades.filter(t => !t.reversalOfTransactionId && !reversed.has(t.id))
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || (a.action === "BUY" ? -1 : b.action === "BUY" ? 1 : 0));
  if (!trades.length) return unavailable("No linked purchase/sale ledger. A purchase-date field alone cannot establish personal XIRR.");
  if (trades.some(t => !iso(t.tradeDate) || t.needsReview || (t.currency && t.currency !== stock.currency) ||
      !["BUY", "SELL", "DIVIDEND"].includes(t.action || "")))
    return unavailable("A linked transaction has an invalid date, currency, review flag or unsupported movement.");
  if (!stock.anchors.length) return unavailable("Transactions exist, but no saved quantity anchor verifies this position. A sold position is not silently treated as a confirmed zero balance.");
  const first = trades[0].tradeDate;
  if (chart.splits.some(d => d >= first))
    return unavailable("Split/bonus activity requires share-unit reconciliation before personal XIRR; stock-level adjusted returns remain available.");
  let quantity = 0, openingUnits = 0, closingUnits = 0;
  const unitsAt = new Map<string, number>();
  const flows: Array<{ date: string; amount: number }> = [];
  for (const t of trades) {
    if (t.action !== "DIVIDEND") {
      if (!(Number.isFinite(t.quantity) && t.quantity! > 0))
        return unavailable("A purchase or sale is missing a positive share quantity.");
      quantity += (t.action === "BUY" ? 1 : -1) * t.quantity!;
      if (quantity < -0.000001) return unavailable("Recorded sales exceed recorded purchases: earlier shares or corporate actions are missing.");
    }
    unitsAt.set(t.tradeDate, quantity);
    if (t.tradeDate <= opening) openingUnits = quantity;
    if (t.tradeDate <= closing) closingUnits = quantity;
    if (t.tradeDate > opening && t.tradeDate <= closing) {
      if (!(Number.isFinite(t.amount) && t.amount! > 0) ||
          (t.charges != null && (!Number.isFinite(t.charges) || t.charges < 0)))
        return unavailable("A period cash flow is missing a valid amount or charge.");
      const amount = t.action === "BUY" ? -t.amount! - (t.charges || 0)
        : t.amount! - (t.charges || 0);
      flows.push({ date: t.tradeDate, amount });
    }
  }
  for (const anchor of stock.anchors) {
    const computed = Array.from(unitsAt.entries()).filter(([d]) => d <= anchor.date).at(-1)?.[1] || 0;
    if (Math.abs(computed - anchor.quantity) > Math.max(0.00001, Math.abs(anchor.quantity) * 1e-6))
      return unavailable("Purchase/sale quantities do not reconcile to a saved holdings statement. Check opening shares, missing trades or corporate actions.");
  }
  // Public dividend events establish that a payout occurred, not its investor
  // amount. Do not silently report a personal return that omits known income.
  for (const date of chart.dividends.filter(d => d > opening && d <= closing)) {
    const held = Array.from(unitsAt.entries()).filter(([d]) => d < date).at(-1)?.[1] || 0;
    if (held > 0 && !trades.some(t => t.action === "DIVIDEND" && t.tradeDate >= date && t.tradeDate <= addDaysIso(date, 90)))
      return unavailable("A public dividend event has no corresponding recorded payout. Record or reconcile the actual dividend; do not infer its cash amount from prices.");
  }
  const start = near(chart.quotes, opening), end = near(chart.quotes, closing);
  if ((openingUnits > 0 && !start) || (closingUnits > 0 && !end))
    return unavailable("Personal valuation needs a verified price near each non-zero boundary.");
  const openingValue = openingUnits * (start?.close || 0), closingValue = closingUnits * (end?.close || 0);
  const xirr = periodIrrPct(openingValue, opening, flows, closingValue, closing);
  return {
    status: xirr == null ? "unavailable" : "ok", reason: xirr == null ? "The recorded cash flows do not support a unique annualized XIRR." : undefined,
    xirr, openingUnits, closingUnits, openingValue, closingValue,
    openingPriceDate: openingUnits > 0 ? start!.date : null, closingPriceDate: closingUnits > 0 ? end!.date : null,
    recordedTransactions: trades.length,
    basis: "Recorded-ledger XIRR, with quantities reconciled to saved holdings. This is not an independent certification that every historical trade or dividend has been recorded.",
  };
}

export async function calculateScopedStockPerformance(stocks: ScopedStock[], query: StockPerformanceQuery, today: string,
  fetchChart = fetchIntelligenceStockChart) {
  const { opening, closing } = stockWindow(query, today);
  const matches = query.target ? matchIntelligenceName(query.target, stocks.flatMap(s => [s.name, s.account])) : null;
  const names = new Set(matches?.names.map(normalizeIntelligenceName));
  if (matches && names.size > 1) return { status: "clarification_required", candidates: matches.names };
  const selected = query.target ? stocks.filter(s => names.has(normalizeIntelligenceName(s.name)) || names.has(normalizeIntelligenceName(s.account))) : stocks;
  const page = selected.slice(query.offset, query.offset + 5);
  const rows = [];
  for (let i = 0; i < page.length; i += 3) {
    rows.push(...await Promise.all(page.slice(i, i + 3).map(async stock => {
      const base = { name: stock.name, account: stock.account, owner: stock.owner, symbol: stock.symbol, currency: stock.currency,
        recordedTransactions: stock.trades.length, firstRecordedTrade: stock.trades.map(t => t.tradeDate).sort()[0] || null };
      if (!stock.symbol || stock.identityIssue) return { ...base, ...unavailable(stock.identityIssue || "No approved exchange ticker or exact ISIN mapping; confirm the security identity, not another statement.") };
      try {
        const dates = query.personal ? stock.trades.map(t => t.tradeDate).filter(iso).concat(stock.anchors.map(a => a.date), opening) : [opening];
        const chart = normalizeStockChart(await fetchChart(stock.symbol, dates.sort()[0], today), stock.symbol, stock.currency);
        const start = near(chart.quotes, opening);
        // Allow the last available close, but expose staleness and do not claim
        // that an old valuation is a current or full requested-period return.
        const end = chart.quotes.filter(q => q.date <= closing).at(-1);
        const personal = query.personal ? recordedStockXirr(stock, chart, opening, closing) : undefined;
        if (!start || !end || end.date <= start.date) return { ...base, ...unavailable("Historical prices do not cover both requested boundaries."), personal };
        return {
          ...base, status: "ok", openingDate: start.date, closingDate: end.date,
          openingPrice: start.close, closingPrice: end.close,
          priceReturnPct: (end.close / start.close - 1) * 100,
          adjustedTotalReturnPct: start.adjusted && end.adjusted ? (end.adjusted / start.adjusted - 1) * 100 : null,
          closingLagDays: Math.round((+new Date(closing) - +new Date(end.date)) / 86400000),
          personal,
        };
      } catch {
        return { ...base, ...unavailable("Historical price service failed or its security/currency metadata could not be verified. This is not missing purchase history.") };
      }
    })));
  }
  return { requestedOpeningDate: opening, requestedClosingDate: closing, rows,
    matchedSpelling: matches?.fuzzy ? matches.names : undefined,
    nextOffset: query.offset + 5 < selected.length ? query.offset + 5 : null,
    basis: "Stock-level split-adjusted price return excludes dividends. Provider-adjusted total-return estimate includes provider dividend/split adjustments, not your actual cash receipts. Personal XIRR is separate and uses recorded transactions only. No combined portfolio return or ranking is calculated.",
    limitations: "Includes saved positions and linked ledger positions, including sold stocks. Disclose exclusions and actual dates. Do not average returns, rank different windows together, or present a partial page as the entire portfolio." };
}