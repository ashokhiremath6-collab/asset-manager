export type DailyQuote = {
  price: number;
  currency: string | null;
  source?: "screener" | "yahoo";
  observedAt?: string;
  priceBasis?: "completed-close";
};

/** Every valuation-feed symbol, including Indian stocks and FX, needs a close. */
export function requiresCompletedClose(_symbol: string): boolean {
  return true;
}

export function isCompletedMarketQuote(quote: DailyQuote | undefined, symbol: string, now = new Date()): boolean {
  const date = quoteDate(quote, symbol);
  return !!quote && quote.priceBasis === "completed-close" && !!date
    && Number.isFinite(quote.price) && quote.price > 0
    && Date.parse(quote.observedAt!) <= now.getTime()
    && date <= expectedQuoteDate(symbol, now);
}

/** Expected weekday close, not a claim that an exchange holiday was a session. */
export function expectedQuoteDate(symbol: string, now = new Date()): string {
  const fx = /=X$/i.test(symbol);
  // Yahoo INR-pair candles use Europe/London trading dates (23:00 UTC
  // starts the next day during BST). Keep the preceding completed day.
  const [timeZone, cutoff] = fx ? ["Europe/London", 15] as const : /\.(NS|BO)$/i.test(symbol)
    ? ["Asia/Kolkata", 16 * 60 + 15] as const
    : /\.SI$/i.test(symbol) ? ["Asia/Singapore", 17 * 60 + 30] as const
    : /\.HK$/i.test(symbol) ? ["Asia/Hong_Kong", 16 * 60 + 15] as const
    : /\.L$/i.test(symbol) ? ["Europe/London", 16 * 60 + 45] as const
    : ["America/New_York", 17 * 60 + 15] as const;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (key: string) => parts.find(p => p.type === key)!.value;
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T12:00:00Z`);
  if (fx) date.setUTCDate(date.getUTCDate() - 1);
  if (Number(get("hour")) * 60 + Number(get("minute")) < cutoff) date.setUTCDate(date.getUTCDate() - 1);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function quoteDate(quote: DailyQuote | undefined, symbol: string): string | null {
  if (!quote?.observedAt || !Number.isFinite(Date.parse(quote.observedAt))) return null;
  const timeZone = /=X$/i.test(symbol) ? "Europe/London" : /\.(NS|BO)$/i.test(symbol) ? "Asia/Kolkata"
    : /\.SI$/i.test(symbol) ? "Asia/Singapore" : /\.HK$/i.test(symbol) ? "Asia/Hong_Kong"
    : /\.L$/i.test(symbol) ? "Europe/London" : "America/New_York";
  return new Date(quote.observedAt).toLocaleDateString("en-CA", { timeZone });
}

export function isQuoteCurrent(quote: DailyQuote | undefined, symbol: string, now = new Date()): boolean {
  if (requiresCompletedClose(symbol) && !isCompletedMarketQuote(quote, symbol, now)) return false;
  const date = quoteDate(quote, symbol);
  return !!date && !!quote && Number.isFinite(quote.price) && quote.price > 0
    && Date.parse(quote.observedAt!) <= now.getTime()
    && date >= expectedQuoteDate(symbol, now);
}

export function shouldReplaceQuote(previous: DailyQuote | undefined, next: DailyQuote, symbol: string): boolean {
  if (requiresCompletedClose(symbol)) {
    if (!isCompletedMarketQuote(next, symbol)) return false;
    // A verified prior close must replace an unverified newer intraday cache.
    if (!isCompletedMarketQuote(previous, symbol)) previous = undefined;
  }
  const nextDate = quoteDate(next, symbol);
  const previousDate = quoteDate(previous, symbol);
  if (!nextDate) return false;
  if (!previousDate) return true;
  if (nextDate !== previousDate) return nextDate > previousDate;
  // Screener is authoritative only for the SAME close, never for an older one.
  if (next.source !== previous?.source) {
    if (next.source === "screener") return true;
    if (previous?.source === "screener") return false;
  }
  return Date.parse(next.observedAt!) >= Date.parse(previous!.observedAt!);
}

export function screenerClosingDate(html: string, now = new Date()): string | null {
  const text = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const match = text.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+(\d{4}))?\s*[-–]\s*close price/i);
  if (!match) return null;
  const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(match[2].toLowerCase());
  let year = match[3] ? Number(match[3]) : now.getUTCFullYear();
  if (!match[3] && month > now.getUTCMonth()) year--;
  const date = new Date(Date.UTC(year, month, Number(match[1]), 10));
  return date.getUTCMonth() === month && date <= now ? date.toISOString() : null;
}

export function retainDailyQuoteProvenance(quote: DailyQuote): DailyQuote {
  return {
    price: quote.price,
    currency: quote.currency,
    ...(quote.source ? { source: quote.source } : {}),
    ...(quote.observedAt ? { observedAt: quote.observedAt } : {}),
    ...(quote.priceBasis ? { priceBasis: quote.priceBasis } : {}),
  };
}