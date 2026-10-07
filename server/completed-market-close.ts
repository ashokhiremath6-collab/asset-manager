import { expectedQuoteDate, quoteDate, type DailyQuote } from "./daily-quote";
import { normalizeYahooCurrency } from "./market-data-refresh";

/** Select from daily OHLC candles, never latest-trade or adjusted-close data. */
export function selectCompletedMarketClose(
  symbol: string,
  chart: unknown,
  now = new Date(),
): DailyQuote | undefined {
  const cutoff = expectedQuoteDate(symbol, now);
  let selected: DailyQuote | undefined;
  if (!chart || typeof chart !== "object") return undefined;
  const data = chart as { meta?: { currency?: unknown }; quotes?: unknown };
  if (!Array.isArray(data.quotes)) return undefined;
  for (const item of data.quotes) {
    if (!item || typeof item !== "object") continue;
    const bar = item as { date?: unknown; close?: unknown };
    if (!(bar.date instanceof Date) && typeof bar.date !== "string") continue;
    const timestamp = new Date(bar.date).getTime();
    if (!Number.isFinite(timestamp) || timestamp > now.getTime()
      || typeof bar.close !== "number" || !Number.isFinite(bar.close) || bar.close <= 0) continue;
    const normalized = normalizeYahooCurrency(bar.close, data.meta?.currency);
    if (!normalized.currency) continue;
    const quote: DailyQuote = {
      price: normalized.price,
      currency: normalized.currency,
      source: "yahoo",
      observedAt: new Date(timestamp).toISOString(),
      priceBasis: "completed-close",
    };
    const date = quoteDate(quote, symbol);
    // Today's daily candle is still evolving while the exchange is open.
    // The existing exchange-local cutoff includes a post-close safety buffer.
    if (!date || date > cutoff) continue;
    if (!selected || timestamp > Date.parse(selected.observedAt!)) selected = quote;
  }
  return selected;
}
