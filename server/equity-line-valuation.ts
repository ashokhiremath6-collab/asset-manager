import { isQuoteCurrent, quoteDate, type DailyQuote } from "./daily-quote";
import { assetDateToIso } from "@shared/asset-date";

/** Read-time only: never overwrite source holdings with provider prices. */
export function valueEquityLine<T extends Record<string, any>>(
  row: T, symbol: string | undefined, quote: DailyQuote | undefined, now = new Date(),
): T & Record<string, any> {
  if (!["PROMOTER", "IIFL"].includes(row.bucket)) return row;
  const date = symbol ? quoteDate(quote, symbol) : null;
  const sourceDate = assetDateToIso(row.asOfDate || row.rawRowJson?.asOfDate || row.rawRowJson?.["Valuation Date"]);
  const usable = !!symbol && !!date && quote?.currency === "INR"
    && Number.isFinite(quote.price) && quote.price > 0
    && Date.parse(quote.observedAt!) <= now.getTime() && (!sourceDate || date >= sourceDate)
    && typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity >= 0;
  const current = usable && isQuoteCurrent(quote, symbol!, now);
  return {
    ...row,
    ...(usable ? {
      marketPrice: quote!.price, currentValue: Math.round(row.quantity * quote!.price * 100) / 100,
      asOfDate: date,
    } : {}),
    priceStatus: usable ? current ? "current" : "stale" : "statement",
    priceSource: usable ? quote!.source || "Market quote" : "Saved statement",
    priceMessage: usable
      ? `${current ? "Market price" : "Older market price"} · ${date} · ${quote!.source || "provider"}`
      : "Statement value — no suitable dated market quote available",
    // Imported annualized returns are not recalculated by a price overlay.
    ...(usable ? { irrPct: null, reportedXirr: row.irrPct ?? null } : {}),
  };
}