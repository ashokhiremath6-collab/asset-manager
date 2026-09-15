import { expectedQuoteDate, isQuoteCurrent, quoteDate, type DailyQuote } from "./daily-quote";
import { assetDateToIso } from "@shared/asset-date";
import { buildValuationMark, type ValuationMark } from "@shared/valuation-mark";

/** Read-time only: never overwrite source holdings with provider prices. */
export function valueEquityLine<T extends Record<string, any>>(
  row: T, symbol: string | undefined, quote: DailyQuote | undefined, now = new Date(),
): T & Record<string, any> {
  const currency = String(row.currency || "INR").trim().toUpperCase() || "INR";
  const source = row.valuationSource === "manual" || row.source === "manual"
    || row.sourceKind === "manual" || row.rawRowJson?.sourceKind === "manual"
    ? "manual" as const
    : "statement" as const;
  const statementValue = typeof row.currentValue === "number" && Number.isFinite(row.currentValue)
    ? row.currentValue
    : null;
  const evidenceDates = [
    row.asOfDate,
    row.rawRowJson?.asOfDate,
    row.rawRowJson?.["Valuation Date"],
    row.rawRowJson?.valuationDate,
  ]
    .map((value) => assetDateToIso(value))
    .filter((value): value is string => !!value)
    .sort();
  const sourceDate = evidenceDates[evidenceDates.length - 1] || null;
  const expectedDate = symbol ? expectedQuoteDate(symbol, now) : null;
  const statementMark = (reason: string | null): ValuationMark => buildValuationMark({
    value: statementValue,
    currency,
    asOfDate: sourceDate,
    source,
    expectedDate,
    reason,
  }, now);
  if (!["PROMOTER", "IIFL"].includes(row.bucket)) {
    return { ...row, valuation: statementMark("Market close overlays are limited to promoter and IIFL lines") };
  }
  const date = symbol ? quoteDate(quote, symbol) : null;
  const usable = !!symbol && !!date && quote?.currency === "INR"
    && Number.isFinite(quote.price) && quote.price > 0
    && Date.parse(quote.observedAt!) <= now.getTime() && (!sourceDate || date >= sourceDate)
    && typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity >= 0;
  const current = usable && isQuoteCurrent(quote, symbol!, now);
  const liveValue = usable ? Math.round(row.quantity * quote!.price * 100) / 100 : statementValue;
  const liveValuation = buildValuationMark({
    value: liveValue,
    currency,
    asOfDate: usable ? date : sourceDate,
    source: usable ? "market-close" : source,
    expectedDate,
    reason: usable
      ? null
      : sourceDate && date && date < sourceDate
        ? "Market quote is older than the dated statement value"
        : "Statement value — no suitable dated market quote available",
  }, now);
  return {
    ...row,
    ...(usable ? {
      marketPrice: quote!.price, currentValue: liveValue,
      asOfDate: date,
    } : {}),
    priceStatus: usable ? current ? "current" : "stale" : "statement",
    priceSource: usable ? quote!.source || "Market quote" : "Saved statement",
    priceMessage: usable
      ? `${current ? "Market price" : "Older market price"} · ${date} · ${quote!.source || "provider"}`
      : "Statement value — no suitable dated market quote available",
    // Imported annualized returns are not recalculated by a price overlay.
    ...(usable ? { irrPct: null, reportedXirr: row.irrPct ?? null } : {}),
    valuation: liveValuation,
  };
}