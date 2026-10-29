import type { DailyQuote } from "./daily-quote";
import { selectCompletedMarketClose } from "./completed-market-close";

const SYMBOLS = new Set(["TRIVENI.NS", "TRIVENIPT.NS"]);

// These exact verified NSE listings need an independent Yahoo chart request:
// the quote API's shared cookie/crumb handshake can time out for the whole batch.
export async function fetchTriveniMarketQuote(
  symbol: string,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<DailyQuote | undefined> {
  if (!SYMBOLS.has(symbol)) return undefined;
  return fetchIndianMarketQuote(symbol, now, fetcher);
}

// Only call with a symbol resolved through the approved security identity
// boundary. This request avoids the SDK's shared cookie/crumb handshake.
export async function fetchIndianMarketQuote(
  symbol: string,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<DailyQuote | undefined> {
  if (!/^[A-Z0-9&_-]+\.(NS|BO)$/.test(symbol)) return undefined;
  const response = await fetcher(
    `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}?range=5d&interval=1d`,
    { signal: AbortSignal.timeout(5_000), headers: { "User-Agent": "Mozilla/5.0" } },
  );
  if (!response.ok) throw new Error(`Indian chart HTTP ${response.status}`);
  const body = await response.json();
  const result = body?.chart?.result?.[0];
  if (result?.meta?.symbol !== symbol || result?.meta?.currency !== "INR") return undefined;
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(result.timestamp) || !Array.isArray(closes)) return undefined;
  return selectCompletedMarketClose(symbol, {
    meta: result.meta,
    quotes: result.timestamp.map((seconds: number, index: number) => ({
      date: new Date(seconds * 1000), close: closes[index],
    })),
  }, now);
}
