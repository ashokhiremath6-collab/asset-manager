import { normalizeIntelligenceName } from "./intelligence-name-match";
import type { ScopedStock, StockTrade } from "./intelligence-stock-performance";

export interface StockIdentityLink {
  id: string; normalizedIsin: string | null; providerTicker: string | null;
  currency: string | null;
}
export interface StockHoldingRecord {
  companyName: string; ticker?: string | null; isin?: string | null; securityId?: string | null;
  exchange?: string | null; market?: string | null; currency?: string | null;
  entityId?: string | null; quantity?: number | null;
}
interface Book {
  name: string; currency: string; market?: string | null; entityId?: string | null;
  portfolioIds: string[]; snapshots: Array<{ id: string; date: string }>;
}
/** Resolve only explicit venue tickers or an approved exact identity; never name-search. */
export function listedStockSymbol(record: StockHoldingRecord, links: StockIdentityLink[], currency: string) {
  const isin = record.isin?.trim().toUpperCase();
  const linked = links.filter(l => (record.securityId && l.id === record.securityId) ||
    (isin && l.normalizedIsin === isin));
  const symbols = Array.from(new Set(linked.map(l => l.providerTicker).filter((s): s is string => !!s)));
  if (symbols.length > 1) return { symbol: null, issue: "Conflicting approved security identities; review the link." };
  if (linked.some(l => l.currency && l.currency !== currency))
    return { symbol: null, issue: "The approved listing currency conflicts with the saved position." };
  const raw = record.ticker?.trim().toUpperCase();
  const exchange = record.exchange?.toUpperCase();
  let explicit: string | null = null;
  if (raw && /^[A-Z0-9^][A-Z0-9.^=-]{0,30}$/.test(raw)) {
    if (/\.(NS|BO|L|HK|SI|TO|AX|DE|PA|AS|SW|T)$/.test(raw)) explicit = raw;
    else if (exchange === "NSE") explicit = `${raw}.NS`;
    else if (exchange === "BSE" && /^\d{6}$/.test(raw)) explicit = `${raw}.BO`;
    else if (["NYSE", "NASDAQ", "AMEX"].includes(exchange || "") && currency === "USD") explicit = raw;
  }
  if (symbols[0] && explicit && symbols[0].toUpperCase() !== explicit)
    return { symbol: null, issue: "Stored ticker and approved ISIN listing disagree; review the exchange identity." };
  return { symbol: symbols[0] || explicit, issue: undefined };
}

export async function scopedStockRecords(
  books: Book[], transactions: StockTrade[], links: StockIdentityLink[],
  loadHoldings: (id: string) => Promise<StockHoldingRecord[]>,
  matches: (entityId: string | null | undefined) => boolean,
  ownerName: (entityId: string | null | undefined) => string,
): Promise<ScopedStock[]> {
  const result: ScopedStock[] = [];
  for (const book of books) {
    const stocks = new Map<string, ScopedStock>();
    const position = (h: StockHoldingRecord) => {
      const ownerId = h.entityId ?? book.entityId;
      if (!matches(ownerId)) return null;
      const currency = h.currency || book.currency;
      const { symbol, issue } = listedStockSymbol(h, links, currency);
      const key = JSON.stringify([ownerId || "", currency, symbol || h.isin?.toUpperCase() || `unresolved:${normalizeIntelligenceName(h.companyName)}`]);
      let stock = stocks.get(key);
      if (!stock) {
        stock = { name: h.companyName, symbol, currency, account: book.name, owner: ownerName(ownerId),
          anchors: [], trades: [], identityIssue: issue };
        stocks.set(key, stock);
      }
      return stock;
    };
    for (const snapshot of book.snapshots) {
      for (const holding of await loadHoldings(snapshot.id)) {
        const stock = position(holding);
        if (!stock || holding.quantity == null || !Number.isFinite(holding.quantity) || holding.quantity < 0) continue;
        const anchor = stock.anchors.find(a => a.date === snapshot.date);
        if (anchor) anchor.quantity += holding.quantity;
        else stock.anchors.push({ date: snapshot.date, quantity: holding.quantity });
      }
    }
    const ids = new Set(book.portfolioIds);
    for (const trade of transactions) {
      if (!trade.portfolioId || !ids.has(trade.portfolioId)) continue;
      const stock = position({ companyName: trade.name || "Unnamed stock", ticker: trade.ticker,
        isin: trade.isin, entityId: trade.entityId, currency: trade.currency, exchange: trade.exchange });
      if (stock) stock.trades.push({
        id: trade.id, tradeDate: trade.tradeDate, action: trade.action, quantity: trade.quantity,
        amount: trade.amount, charges: trade.charges, currency: trade.currency,
        reversalOfTransactionId: trade.reversalOfTransactionId, needsReview: trade.needsReview,
      });
    }
    result.push(...Array.from(stocks.values()));
  }
  return result.sort((a, b) => a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner));
}