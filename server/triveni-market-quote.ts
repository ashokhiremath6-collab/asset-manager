import type { DailyQuote } from "./daily-quote";

const SYMBOLS = new Set(["TRIVENI.NS", "TRIVENIPT.NS"]);

// These exact verified NSE listings need an independent Yahoo chart request:
// the quote API's shared cookie/crumb handshake can time out for the whole batch.
export async function fetchTriveniMarketQuote(
  symbol: string,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<DailyQuote | undefined> {
  if (!SYMBOLS.has(symbol)) return undefined;
  const response = await fetcher(
    `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}?range=5d&interval=1d`,
    { signal: AbortSignal.timeout(5_000), headers: { "User-Agent": "Mozilla/5.0" } },
  );
  if (!response.ok) throw new Error(`Triveni chart HTTP ${response.status}`);
  const body = await response.json();
  const meta = body?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  const seconds = Number(meta?.regularMarketTime);
  if (meta?.symbol !== symbol || meta?.currency !== "INR" ||
      !Number.isFinite(price) || price <= 0 || !Number.isFinite(seconds) ||
      seconds <= 0 || seconds * 1000 > now.getTime()) return undefined;
  return { price, currency: "INR", source: "yahoo",
    observedAt: new Date(seconds * 1000).toISOString() };
}
