import YahooFinance from "yahoo-finance2";
const yahooFinance = new YahooFinance();

export interface StockMetrics {
  marketCap: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  evToEbitda: number | null;
  priceToBook: number | null;
  roe: number | null;
  roce: number | null;
  operatingMargin: number | null;
  netMargin: number | null;
  epsGrowth: number | null;
  currentPrice: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  dividendYield: number | null;
  beta: number | null;
  debtToEquity: number | null;
  revenueGrowth: number | null;
  currency: string | null;
}

export interface NewsItem {
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  thumbnail?: string;
}

function toNseTicker(ticker: string): string {
  if (!ticker) return ticker;
  const t = ticker.trim().toUpperCase();
  if (t.endsWith(".NS") || t.endsWith(".BO")) return t;
  return `${t}.NS`;
}

export async function getStockMetrics(ticker: string): Promise<StockMetrics> {
  const nseTicker = toNseTicker(ticker);
  try {
    const quoteSummary: any = await yahooFinance.quoteSummary(nseTicker, {
      modules: [
        "summaryDetail",
        "defaultKeyStatistics",
        "financialData",
        "price",
      ],
    });

    const sd = quoteSummary.summaryDetail || {};
    const ks = quoteSummary.defaultKeyStatistics || {};
    const fd = quoteSummary.financialData || {};
    const pr = quoteSummary.price || {};

    return {
      marketCap: (pr as any).marketCap || (sd as any).marketCap || null,
      trailingPE: (sd as any).trailingPE || null,
      forwardPE: (sd as any).forwardPE || (ks as any).forwardPE || null,
      evToEbitda: (ks as any).enterpriseToEbitda || null,
      priceToBook: (sd as any).priceToBook || (ks as any).priceToBook || null,
      roe: (fd as any).returnOnEquity || null,
      roce: null,
      operatingMargin: (fd as any).operatingMargins || null,
      netMargin: (fd as any).profitMargins || null,
      epsGrowth: (ks as any).earningsQuarterlyGrowth || null,
      currentPrice: (fd as any).currentPrice || (pr as any).regularMarketPrice || null,
      fiftyTwoWeekHigh: (sd as any).fiftyTwoWeekHigh || null,
      fiftyTwoWeekLow: (sd as any).fiftyTwoWeekLow || null,
      dividendYield: (sd as any).dividendYield || null,
      beta: (sd as any).beta || (ks as any).beta || null,
      debtToEquity: (fd as any).debtToEquity || null,
      revenueGrowth: (fd as any).revenueGrowth || null,
      currency: (pr as any).currency || (sd as any).currency || null,
    };
  } catch (err: any) {
    console.error(`[financial-data] Error fetching metrics for ${nseTicker}:`, err.message);
    return {
      marketCap: null, trailingPE: null, forwardPE: null, evToEbitda: null,
      priceToBook: null, roe: null, roce: null, operatingMargin: null,
      netMargin: null, epsGrowth: null, currentPrice: null,
      fiftyTwoWeekHigh: null, fiftyTwoWeekLow: null, dividendYield: null,
      beta: null, debtToEquity: null, revenueGrowth: null, currency: null,
    };
  }
}

export async function getStockNews(ticker: string, count: number = 10): Promise<NewsItem[]> {
  const nseTicker = toNseTicker(ticker);
  try {
    const result: any = await yahooFinance.search(nseTicker, { newsCount: count, quotesCount: 0 });
    return (result.news || []).map((n: any) => ({
      title: n.title || "",
      source: n.publisher || "",
      url: n.link || "",
      publishedAt: n.providerPublishTime
        ? new Date(n.providerPublishTime * 1000).toISOString()
        : "",
      thumbnail: n.thumbnail?.resolutions?.[0]?.url || undefined,
    }));
  } catch (err: any) {
    console.error(`[financial-data] Error fetching news for ${nseTicker}:`, err.message);
    return [];
  }
}

export async function getMultipleStockMetrics(tickers: string[]): Promise<Record<string, StockMetrics>> {
  const results: Record<string, StockMetrics> = {};
  const promises = tickers.map(async (ticker) => {
    results[ticker] = await getStockMetrics(ticker);
  });
  await Promise.all(promises);
  return results;
}

export async function searchYahooFinance(query: string): Promise<Array<{ name: string; ticker: string; exchange: string; market: string; currency: string }>> {
  try {
    const result: any = await yahooFinance.search(query, { newsCount: 0, quotesCount: 10 });
    return (result.quotes || [])
      .filter((q: any) => q.quoteType === "EQUITY" && q.symbol)
      .map((q: any) => ({
        name: q.longname || q.shortname || q.symbol,
        ticker: q.symbol,
        exchange: q.exchange || "",
        market: q.exchDisp || "",
        currency: "",
      }));
  } catch (err: any) {
    console.error(`[financial-data] Search error for "${query}":`, err.message);
    return [];
  }
}
