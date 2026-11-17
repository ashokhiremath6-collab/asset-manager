import { SCREENER_CHART_PERIODS } from "./screener-price-history";

type PriceHistory = {
  source: "Yahoo Finance"; sourceUrl: string; currency: string;
  points: { date: string; price: number }[]; asOf: string; days: number;
};
const cache = new Map<string, { expires: number; data: PriceHistory }>();
const pending = new Map<string, Promise<PriceHistory>>();

export function parseLrsPriceHistory(payload: any, ticker: string, days: number): PriceHistory {
  const result = payload?.chart?.result?.[0];
  const currency = result?.meta?.currency;
  const timestamps = result?.timestamp;
  const closes = result?.indicators?.quote?.[0]?.close;
  if (typeof currency !== "string" || !currency.trim() ||
    !Array.isArray(timestamps) || !Array.isArray(closes)) {
    throw new Error("Yahoo Finance did not return dated prices and their currency.");
  }
  const dates = new Map<string, number>();
  // Use the exchange's calendar day, not the server/user timezone.
  const timezone = result.meta.exchangeTimezoneName;
  let dateFormatter: Intl.DateTimeFormat;
  try {
    if (typeof timezone !== "string" || !timezone) throw new Error("Missing exchange timezone");
    dateFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    });
  } catch {
    throw new Error("Yahoo Finance did not return a valid exchange timezone.");
  }
  timestamps.forEach((timestamp: unknown, index: number) => {
    const price = closes[index];
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp) ||
      typeof price !== "number" || !Number.isFinite(price) || price <= 0) return;
    const observed = new Date(timestamp * 1000);
    if (!Number.isFinite(observed.getTime())) return;
    // Yahoo may append today's live/incomplete candle. Show completed days only.
    const date = dateFormatter.format(observed);
    if (date >= dateFormatter.format(new Date())) return;
    dates.set(date, price);
  });
  const points = [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([date, price]) => ({ date, price }));
  if (!points.length) throw new Error("No completed daily prices are available for this period.");
  return {
    source: "Yahoo Finance",
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}/history/`,
    currency: currency.trim(), points, asOf: points.at(-1)!.date, days,
  };
}

export async function fetchLrsPriceHistory(ticker: string, days: number, fetcher: typeof fetch = fetch): Promise<PriceHistory> {
  if (!ticker.trim() || !SCREENER_CHART_PERIODS.has(days)) throw new Error("Invalid stock or period.");
  const period2 = Math.floor(Date.now() / 1000);
  const period1 = days === 10000 ? 0 : period2 - days * 86400;
  const params = new URLSearchParams({
    period1: String(period1), period2: String(period2), interval: "1d",
  });
  const response = await fetcher(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${params}`,
    { signal: AbortSignal.timeout(12_000), headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } },
  );
  if (!response.ok) throw new Error("Yahoo Finance price history is temporarily unavailable.");
  return parseLrsPriceHistory(await response.json(), ticker, days);
}

export async function getLrsPriceHistory(ticker: string, days: number): Promise<PriceHistory> {
  const key = `${ticker}:${days}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  const running = pending.get(key);
  if (running) return running;
  const request = fetchLrsPriceHistory(ticker, days).then((data) => {
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(key, { data, expires: Date.now() + 15 * 60_000 });
    return data;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
