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

function toYahooTicker(ticker: string): string {
  if (!ticker) return ticker;
  const t = ticker.trim().toUpperCase();
  if (t.endsWith(".NS") || t.endsWith(".BO")) return t;
  return `${t}.NS`;
}

export async function getStockMetrics(ticker: string): Promise<StockMetrics> {
  const yahooTicker = toYahooTicker(ticker);
  try {
    const quoteSummary: any = await yahooFinance.quoteSummary(yahooTicker, {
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

    let roe: number | null = (fd as any).returnOnEquity || null;
    let roce: number | null = null;

    const totalRevenue = (fd as any).totalRevenue;
    const totalDebt = (fd as any).totalDebt;
    const debtToEquity = (fd as any).debtToEquity;
    const operatingMargins = (fd as any).operatingMargins;
    const profitMargins = (fd as any).profitMargins;

    if (totalRevenue && totalDebt && debtToEquity && debtToEquity > 0) {
      const equity = totalDebt / (debtToEquity / 100);
      const capitalEmployed = equity + totalDebt;
      if (operatingMargins != null && capitalEmployed > 0) {
        const ebit = totalRevenue * operatingMargins;
        roce = ebit / capitalEmployed;
      }
      if (!roe && profitMargins != null && equity > 0) {
        const netIncome = totalRevenue * profitMargins;
        roe = netIncome / equity;
      }
    }

    return {
      marketCap: (pr as any).marketCap || (sd as any).marketCap || null,
      trailingPE: (sd as any).trailingPE || null,
      forwardPE: (sd as any).forwardPE || (ks as any).forwardPE || null,
      evToEbitda: (ks as any).enterpriseToEbitda || null,
      priceToBook: (sd as any).priceToBook || (ks as any).priceToBook || null,
      roe,
      roce,
      operatingMargin: operatingMargins || null,
      netMargin: profitMargins || null,
      epsGrowth: (ks as any).earningsQuarterlyGrowth || null,
      currentPrice: (fd as any).currentPrice || (pr as any).regularMarketPrice || null,
      fiftyTwoWeekHigh: (sd as any).fiftyTwoWeekHigh || null,
      fiftyTwoWeekLow: (sd as any).fiftyTwoWeekLow || null,
      dividendYield: (sd as any).dividendYield || null,
      beta: (sd as any).beta || (ks as any).beta || null,
      debtToEquity: debtToEquity || null,
      revenueGrowth: (fd as any).revenueGrowth || null,
      currency: (pr as any).currency || (sd as any).currency || null,
    };
  } catch (err: any) {
    console.error(`[financial-data] Error fetching metrics for ${yahooTicker}:`, err.message);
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
  const yahooTicker = toYahooTicker(ticker);
  try {
    const result: any = await yahooFinance.search(yahooTicker, { newsCount: count, quotesCount: 0 });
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
    console.error(`[financial-data] Error fetching news for ${yahooTicker}:`, err.message);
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

export interface ScreenerData {
  stockPE: number | null;
  sectorPE: number | null;
  sectorName: string | null;
  roce: number | null;
  roe: number | null;
  marketCap: number | null;
  bookValue: number | null;
  dividendYield: number | null;
  faceValue: number | null;
  currentPrice: number | null;
  high: number | null;
  low: number | null;
}

const screenerCache: Record<string, { data: ScreenerData; ts: number }> = {};
const SCREENER_CACHE_TTL = 30 * 60 * 1000;

function parseScreenerValue(text: string): number | null {
  if (!text) return null;
  const cleaned = text.replace(/[₹,%\s]/g, '').replace(/,/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

export async function getScreenerData(screenerTicker: string): Promise<ScreenerData> {
  const cached = screenerCache[screenerTicker];
  if (cached && Date.now() - cached.ts < SCREENER_CACHE_TTL) {
    return cached.data;
  }

  const emptyResult: ScreenerData = {
    stockPE: null, sectorPE: null, sectorName: null, roce: null, roe: null,
    marketCap: null, bookValue: null, dividendYield: null, faceValue: null,
    currentPrice: null, high: null, low: null,
  };

  try {
    const url = `https://www.screener.in/company/${screenerTicker}/`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EquityDesk/1.0)' }
    });
    if (!res.ok) return emptyResult;
    const html = await res.text();

    const peMatch = html.match(/Stock P\/E[^<]*<[^>]*>[^<]*<[^>]*>\s*([\d.]+)/);
    const roceMatch = html.match(/ROCE[^<]*<[^>]*>[^<]*<[^>]*>\s*([\d.]+)/);
    const roeMatch = html.match(/ROE[^<]*<[^>]*>[^<]*<[^>]*>\s*([\d.]+)/);
    const mcapMatch = html.match(/Market Cap[^<]*<[^>]*>[^₹]*₹[^<]*<[^>]*>\s*([\d,]+)/);
    const bvMatch = html.match(/Book Value[^<]*<[^>]*>[^₹]*₹[^<]*<[^>]*>\s*([\d,.]+)/);
    const divMatch = html.match(/Dividend Yield[^<]*<[^>]*>[^<]*<[^>]*>\s*([\d.]+)/);

    const sectorMatch = html.match(/<a[^>]*href="\/market\/[^"]*"[^>]*>([^<]+)<\/a>/g);
    let sectorName: string | null = null;
    if (sectorMatch && sectorMatch.length > 1) {
      const lastSector = sectorMatch[sectorMatch.length - 1];
      const nameMatch = lastSector.match(/>([^<]+)</);
      if (nameMatch) sectorName = nameMatch[1].trim();
    }

    const data: ScreenerData = {
      stockPE: peMatch ? parseFloat(peMatch[1]) : null,
      sectorPE: null,
      sectorName,
      roce: roceMatch ? parseFloat(roceMatch[1]) : null,
      roe: roeMatch ? parseFloat(roeMatch[1]) : null,
      marketCap: mcapMatch ? parseFloat(mcapMatch[1].replace(/,/g, '')) : null,
      bookValue: bvMatch ? parseFloat(bvMatch[1].replace(/,/g, '')) : null,
      dividendYield: divMatch ? parseFloat(divMatch[1]) : null,
      faceValue: null,
      currentPrice: null,
      high: null,
      low: null,
    };

    screenerCache[screenerTicker] = { data, ts: Date.now() };
    return data;
  } catch (err: any) {
    console.error(`[screener] Error fetching ${screenerTicker}:`, err.message);
    return emptyResult;
  }
}

const SECTOR_PE_MAP: Record<string, number> = {
  "Banking": 16.26,
  "PSU Banking": 8.88,
  "Financial Services": 18.5,
  "Fintech": 18.5,
  "IT": 25.30,
  "Realty": 37.27,
  "Auto": 29.57,
  "Pharmaceuticals": 33.21,
  "Healthcare": 33.21,
  "FMCG": 37.24,
  "Consumer Goods": 37.24,
  "Hotels": 37.24,
  "Infrastructure": 21.67,
  "Construction": 21.67,
  "Capital Goods": 40.0,
  "Manufacturing": 40.0,
  "Chemicals": 33.21,
  "Media": 25.0,
  "Textiles": 25.0,
  "Building Materials": 30.0,
  "Sugar / Engineering": 25.0,
};

export function getSectorPE(sector: string | null): number | null {
  if (!sector) return null;
  return SECTOR_PE_MAP[sector] || null;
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
