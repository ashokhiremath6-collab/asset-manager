import YahooFinanceDefault from "yahoo-finance2";
import { screenerClosingDate } from "./daily-quote";
import { parseStringPromise } from "xml2js";
const YahooFinance = (YahooFinanceDefault as any).default || YahooFinanceDefault;
const yahooFinance = new YahooFinance();

const metricsCache: Map<string, { data: StockMetrics; ts: number }> = new Map();
const METRICS_CACHE_TTL = 5 * 60 * 1000;

function getCachedMetrics(ticker: string): StockMetrics | null {
  const entry = metricsCache.get(ticker);
  if (entry && Date.now() - entry.ts < METRICS_CACHE_TTL) return entry.data;
  return null;
}
function setCachedMetrics(ticker: string, data: StockMetrics) {
  metricsCache.set(ticker, { data, ts: Date.now() });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => {
      console.warn(`[timeout] ${label} timed out after ${ms}ms`);
      resolve(null);
    }, ms)),
  ]);
}

interface ChartFallbackData {
  currentPrice: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  currency: string | null;
  quoteObservedAt: string | null;
}

function normalizeQuoteObservation(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    const ms = numeric < 1e12 ? numeric * 1000 : numeric;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

async function fetchYahooChartFallback(ticker: string, market?: string | null): Promise<ChartFallbackData | null> {
  const yahooTicker = toYahooTicker(ticker, market);
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=1d&interval=1d`;
    const resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!resp.ok) return null;
    const data = await resp.json() as any;
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta) return null;
    return {
      currentPrice: meta.regularMarketPrice || null,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh || null,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow || null,
      currency: meta.currency || null,
      quoteObservedAt: normalizeQuoteObservation(meta.regularMarketTime),
    };
  } catch (err: any) {
    return null;
  }
}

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
  /** Provider observation date for currentPrice; never a fetch timestamp. */
  quoteObservedAt?: string | null;
  quoteSource?: string | null;
}

export interface NewsItem {
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  thumbnail?: string;
  category?: "company" | "industry" | "policy" | "research";
}

export function isIndianTicker(ticker: string): boolean {
  const t = ticker.trim().toUpperCase();
  return t.endsWith(".NS") || t.endsWith(".BO");
}

export function detectMarket(ticker: string, market?: string | null): string {
  if (market && market !== "") return market;
  if (isIndianTicker(ticker)) return "India";
  if (ticker.endsWith(".L")) return "UK";
  return "US";
}

export function toYahooTicker(ticker: string, market?: string | null): string {
  if (!ticker) return ticker;
  const t = ticker.trim().toUpperCase();
  if (t.endsWith(".NS") || t.endsWith(".BO") || t.endsWith(".L")) return t;
  const m = (market || "").toLowerCase();
  if (m === "us" || m === "usa" || m === "global" || m === "uk" || m === "europe") return t;
  if (m === "india" || m === "") return `${t}.NS`;
  return t;
}

const tickerResolutionCache: Record<string, string | null> = {};

export async function resolveYahooTicker(ticker: string, companyName?: string, market?: string | null): Promise<string | null> {
  const m = (market || "India").toLowerCase();
  const isUS = m === "us" || m === "usa" || m === "global";
  const isUK = m === "uk";
  const isEurope = m === "europe";
  const isIndia = !isUS && !isUK && !isEurope;
  const marketLabel = isUS ? "US" : isUK ? "UK" : isEurope ? "EU" : "IN";
  const cacheKey = `${ticker.toUpperCase()}:${marketLabel}`;
  if (cacheKey in tickerResolutionCache) return tickerResolutionCache[cacheKey];

  const baseTicker = ticker.replace(/\.(NS|BO|L)$/i, "");
  const searchQueries: string[] = [];
  if (companyName) {
    const cleaned = companyName.replace(/\s+(Ltd\.?|Limited|Pvt\.?\s*Ltd\.?|Private\s+Limited|Corp\.?|Corporation|Inc\.?|PLC|plc)$/i, "").trim();
    if (isUS) {
      searchQueries.push(cleaned + " NYSE");
      searchQueries.push(cleaned + " NASDAQ");
      searchQueries.push(cleaned);
    } else if (isUK) {
      searchQueries.push(cleaned + " LSE");
      searchQueries.push(cleaned + " London");
      searchQueries.push(cleaned);
    } else if (isEurope) {
      searchQueries.push(cleaned);
    } else {
      searchQueries.push(cleaned + " NSE");
      searchQueries.push(cleaned);
      if (cleaned === cleaned.toUpperCase() && cleaned.length > 3) {
        searchQueries.push(cleaned.split(/\s+/).map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(" ") + " NSE");
      }
      const words = cleaned.split(/\s+/);
      if (words.length === 1 && words[0].length <= 10) {
        searchQueries.push(words[0] + ".NS");
      }
    }
    searchQueries.push(companyName);
  }
  searchQueries.push(baseTicker);

  for (const searchQuery of searchQueries) {
    try {
      const result = await withTimeout(yahooFinance.search(searchQuery), 10000, `search(${searchQuery})`);
      if (!result) continue;
      const quotes = (result as any)?.quotes || [];
      if (quotes.length > 0) {
        console.log(`[ticker-resolve] Search "${searchQuery}" returned ${quotes.length} quotes:`, 
          quotes.map((q: any) => `${q.symbol}(${q.exchange},${q.quoteType})`).join(", "));
      }

      if (isUS) {
        const usEquities = quotes.filter((q: any) =>
          q.quoteType === "EQUITY" &&
          (q.exchange === "NYQ" || q.exchange === "NMS" || q.exchange === "NGM" || 
           q.exchange === "NYSE" || q.exchange === "NASDAQ" || q.exchange === "PCX" ||
           q.exchange === "ASE" || q.exchange === "BTS" ||
           (!q.symbol?.includes(".") && q.exchange !== "NSI" && q.exchange !== "BSE"))
        );
        const usEquity = usEquities.find((q: any) => 
          q.exchange === "NMS" || q.exchange === "NYQ" || q.exchange === "NGM"
        ) || usEquities[0];
        if (usEquity?.symbol) {
          console.log(`[ticker-resolve] ${ticker} -> ${usEquity.symbol} (US, via search: "${searchQuery}")`);
          tickerResolutionCache[cacheKey] = usEquity.symbol;
          return usEquity.symbol;
        }
      } else if (isUK) {
        const ukEquities = quotes.filter((q: any) =>
          q.quoteType === "EQUITY" &&
          (q.exchange === "LSE" || q.exchange === "LON" || q.exchange === "IOB" ||
           q.symbol?.endsWith(".L") || q.symbol?.endsWith(".IL"))
        );
        const ukEquity = ukEquities.find((q: any) => q.symbol?.endsWith(".L") || q.exchange === "LSE") 
          || ukEquities[0];
        if (ukEquity?.symbol) {
          console.log(`[ticker-resolve] ${ticker} -> ${ukEquity.symbol} (UK, via search: "${searchQuery}")`);
          tickerResolutionCache[cacheKey] = ukEquity.symbol;
          return ukEquity.symbol;
        }
      } else if (isEurope) {
        const euroEquities = quotes.filter((q: any) =>
          q.quoteType === "EQUITY" &&
          q.exchange !== "NSI" && q.exchange !== "BSE"
        );
        if (euroEquities.length > 0) {
          console.log(`[ticker-resolve] ${ticker} -> ${euroEquities[0].symbol} (EU, via search: "${searchQuery}")`);
          tickerResolutionCache[cacheKey] = euroEquities[0].symbol;
          return euroEquities[0].symbol;
        }
      } else {
        const indianEquities = quotes.filter((q: any) =>
          q.quoteType === "EQUITY" &&
          (q.exchange === "NSI" || q.exchange === "BSE" || q.exchange === "NSE" || 
           q.symbol?.endsWith(".NS") || q.symbol?.endsWith(".BO"))
        );
        const indianEquity = indianEquities.find((q: any) => q.symbol?.endsWith(".NS") || q.exchange === "NSI") 
          || indianEquities[0];
        if (indianEquity?.symbol) {
          console.log(`[ticker-resolve] ${ticker} -> ${indianEquity.symbol} (via search: "${searchQuery}")`);
          tickerResolutionCache[cacheKey] = indianEquity.symbol;
          return indianEquity.symbol;
        }
      }

      if (!isIndia) {
        const indianFallback = quotes.filter((q: any) =>
          q.quoteType === "EQUITY" &&
          (q.exchange === "NSI" || q.exchange === "BSE" || q.symbol?.endsWith(".NS") || q.symbol?.endsWith(".BO"))
        );
        const indianMatch = indianFallback.find((q: any) => q.symbol?.endsWith(".NS") || q.exchange === "NSI") || indianFallback[0];
        if (indianMatch?.symbol) {
          console.log(`[ticker-resolve] ${ticker} -> ${indianMatch.symbol} (fallback Indian, via search: "${searchQuery}")`);
          tickerResolutionCache[cacheKey] = indianMatch.symbol;
          return indianMatch.symbol;
        }
      }
    } catch (err: any) {
      console.error(`[ticker-resolve] Search "${searchQuery}" failed:`, err.message);
    }
  }

  tickerResolutionCache[cacheKey] = null;
  return null;
}

async function fetchYahooQuoteSummary(ticker: string, modules: string[], companyName?: string, market?: string | null): Promise<any> {
  const yahooTicker = toYahooTicker(ticker, market);
  try {
    const result = await withTimeout(
      yahooFinance.quoteSummary(yahooTicker, { modules }),
      15000,
      `quoteSummary(${yahooTicker})`
    );
    if (result === null) return null;
    return result;
  } catch (err: any) {
    const msg = err.message || "";
    if (msg.includes("Quote not found") || msg.includes("Not Found") || msg.includes("no fundamentalData")) {
      console.log(`[ticker-resolve] Attempting auto-resolution for ${yahooTicker} (company: ${companyName || "unknown"}, market: ${market || "India"})`);
      const resolved = await resolveYahooTicker(ticker, companyName, market);
      if (resolved && resolved !== yahooTicker) {
        console.log(`[ticker-resolve] Retrying with resolved ticker: ${resolved}`);
        try {
          const retryResult = await withTimeout(
            yahooFinance.quoteSummary(resolved, { modules }),
            15000,
            `quoteSummary-retry(${resolved})`
          );
          return retryResult;
        } catch (retryErr: any) {
          console.error(`[financial-data] Retry also failed for ${resolved}:`, retryErr.message);
          return null;
        }
      } else {
        console.warn(`[ticker-resolve] Could not resolve ${yahooTicker} to a different symbol`);
      }
    }
    console.error(`[financial-data] Yahoo error for ${yahooTicker}:`, msg);
    return null;
  }
}

export async function getStockMetrics(ticker: string, screenerTicker?: string, companyName?: string, market?: string | null): Promise<StockMetrics> {
  const cached = getCachedMetrics(ticker);
  if (cached) return cached;

  const isIndian = detectMarket(ticker, market) === "India";
  const effectiveScreenerTicker = screenerTicker || (isIndian ? ticker.replace(/\.NS$|\.BO$/i, "") : null);
  const [yahooData, screenerData] = await Promise.all([
    fetchYahooQuoteSummary(ticker, ["summaryDetail", "defaultKeyStatistics", "financialData", "price"], companyName, market),
    (isIndian && effectiveScreenerTicker) ? getScreenerData(effectiveScreenerTicker) : Promise.resolve(null),
  ]);

  let chartFallback: ChartFallbackData | null = null;
  if (!yahooData) {
    chartFallback = await fetchYahooChartFallback(ticker, market);
  }

  const sd = (yahooData as any)?.summaryDetail || {};
  const ks = (yahooData as any)?.defaultKeyStatistics || {};
  const fd = (yahooData as any)?.financialData || {};
  const pr = (yahooData as any)?.price || {};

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

  if (screenerData) {
    if (!roce && screenerData.roce != null) roce = screenerData.roce / 100;
    if (!roe && screenerData.roe != null) roe = screenerData.roe / 100;
  }

  const metrics: StockMetrics = {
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
    // price module has real-time 52W data; summaryDetail can be stale for small-caps
    fiftyTwoWeekHigh: (pr as any).fiftyTwoWeekHigh || (sd as any).fiftyTwoWeekHigh || null,
    fiftyTwoWeekLow: (pr as any).fiftyTwoWeekLow || (sd as any).fiftyTwoWeekLow || null,
    dividendYield: (sd as any).dividendYield || null,
    beta: (sd as any).beta || (ks as any).beta || null,
    debtToEquity: debtToEquity || null,
    revenueGrowth: (fd as any).revenueGrowth || null,
    currency: (pr as any).currency || (sd as any).currency || null,
    quoteObservedAt: normalizeQuoteObservation((pr as any).regularMarketTime),
    quoteSource: normalizeQuoteObservation((pr as any).regularMarketTime) ? "Yahoo Finance" : null,
  };

  if (screenerData) {
    if (!metrics.trailingPE && screenerData.stockPE) metrics.trailingPE = screenerData.stockPE;
    if (!metrics.priceToBook && screenerData.bookValue && screenerData.currentPrice) {
      metrics.priceToBook = screenerData.currentPrice / screenerData.bookValue;
    }
    if (!metrics.dividendYield && screenerData.dividendYield != null) {
      metrics.dividendYield = screenerData.dividendYield / 100;
    }
    if (!metrics.currentPrice && screenerData.currentPrice) {
      metrics.currentPrice = screenerData.currentPrice;
      metrics.quoteObservedAt = screenerData.quoteObservedAt || null;
      metrics.quoteSource = screenerData.quoteObservedAt ? "Screener.in" : null;
    }
    if (!metrics.fiftyTwoWeekHigh && screenerData.high) metrics.fiftyTwoWeekHigh = screenerData.high;
    if (!metrics.fiftyTwoWeekLow && screenerData.low) metrics.fiftyTwoWeekLow = screenerData.low;
    if (!metrics.marketCap && screenerData.marketCap) metrics.marketCap = screenerData.marketCap * 1e7;
    // New Screener fields as fallback for missing Yahoo Finance fundamentals
    if (!metrics.operatingMargin && screenerData.opm != null) metrics.operatingMargin = screenerData.opm;
    if (!metrics.netMargin && screenerData.netMargin != null) metrics.netMargin = screenerData.netMargin;
    if (!metrics.debtToEquity && screenerData.debtToEquity != null) metrics.debtToEquity = screenerData.debtToEquity;
    if (!metrics.revenueGrowth && screenerData.revenueGrowth != null) metrics.revenueGrowth = screenerData.revenueGrowth;
  }

  if (chartFallback) {
    if (!metrics.currentPrice && chartFallback.currentPrice) {
      metrics.currentPrice = chartFallback.currentPrice;
      metrics.quoteObservedAt = chartFallback.quoteObservedAt;
      metrics.quoteSource = chartFallback.quoteObservedAt ? "Yahoo Finance" : null;
    }
    if (!metrics.fiftyTwoWeekHigh && chartFallback.fiftyTwoWeekHigh) metrics.fiftyTwoWeekHigh = chartFallback.fiftyTwoWeekHigh;
    if (!metrics.fiftyTwoWeekLow && chartFallback.fiftyTwoWeekLow) metrics.fiftyTwoWeekLow = chartFallback.fiftyTwoWeekLow;
    if (!metrics.currency && chartFallback.currency) metrics.currency = chartFallback.currency;
  }

  if (metrics.currentPrice != null) {
    setCachedMetrics(ticker, metrics);
  }

  return metrics;
}

export async function getStockNews(ticker: string, count: number = 10, market?: string | null): Promise<NewsItem[]> {
  const yahooTicker = toYahooTicker(ticker, market);
  try {
    const result: any = await yahooFinance.search(yahooTicker, { newsCount: count, quotesCount: 0 });
    return (result.news || []).map((n: any) => ({
      title: n.title || "",
      source: n.publisher || "",
      url: n.link || "",
      publishedAt: (() => {
        const t = n.providerPublishTime;
        if (!t) return "";
        // yahoo-finance2 may return either Date / ms / seconds depending on version.
        if (t instanceof Date) return t.toISOString();
        const n0 = Number(t);
        if (!Number.isFinite(n0) || n0 <= 0) return "";
        // Heuristic: > 1e12 → ms, else seconds. (1e12 ms ≈ year 2001, well below any real news.)
        const ms = n0 > 1e12 ? n0 : n0 * 1000;
        const d = new Date(ms);
        // Sanity: drop anything outside 1990..now+1yr to prevent year-58374 bugs.
        const yr = d.getUTCFullYear();
        if (yr < 1990 || yr > new Date().getUTCFullYear() + 1) return "";
        return d.toISOString();
      })(),
      thumbnail: n.thumbnail?.resolutions?.[0]?.url || undefined,
    }));
  } catch (err: any) {
    console.error(`[financial-data] Error fetching news for ${yahooTicker}:`, err.message);
    return [];
  }
}

async function fetchGoogleNewsRSS(query: string, maxItems: number = 10, market?: string | null): Promise<NewsItem[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const encoded = encodeURIComponent(query);
      const m = (market || "India").toLowerCase();
      const isUS = m === "us" || m === "usa" || m === "global";
      const locale = isUS ? "hl=en-US&gl=US&ceid=US:en" : "hl=en-IN&gl=IN&ceid=IN:en";
      const url = `https://news.google.com/rss/search?q=${encoded}&${locale}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const resp = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "application/rss+xml, application/xml, text/xml, */*",
          "Accept-Language": isUS ? "en-US,en;q=0.9" : "en-IN,en;q=0.9",
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!resp.ok) {
        if (attempt === 0) { await new Promise(r => setTimeout(r, 500)); continue; }
        return [];
      }
      const xml = await resp.text();
      const parsed = await parseStringPromise(xml, { explicitArray: false });
      const items = parsed?.rss?.channel?.item;
      if (!items) return [];
      const arr = Array.isArray(items) ? items : [items];
      return arr.slice(0, maxItems).map((item: any) => ({
        title: (item.title || "").replace(/ - [^-]+$/, ""),
        source: item.source?._ || item.source || "",
        url: item.link || "",
        publishedAt: item.pubDate ? new Date(item.pubDate).toISOString() : "",
      }));
    } catch (err: any) {
      console.error(`[google-news] Error fetching RSS for "${query}" (attempt ${attempt + 1}):`, err.message);
      if (attempt === 0) { await new Promise(r => setTimeout(r, 500)); continue; }
      return [];
    }
  }
  return [];
}

const SECTOR_INDUSTRY_KEYWORDS: Record<string, string[]> = {
  "Manufacturing": ["manufacturing sector India", "industrial production India"],
  "Chemicals": ["specialty chemicals India", "agrochemicals India", "chemical industry India policy"],
  "Agrochemicals": ["agrochemicals India", "crop protection India", "pesticide policy India"],
  "Pharmaceuticals": ["pharma industry India", "drug regulation India"],
  "Banking": ["banking sector India RBI", "NBFC India regulation"],
  "Financial Services": ["financial services India", "NBFC India", "RBI policy"],
  "IT": ["IT sector India", "technology industry India"],
  "Technology": ["IT sector India", "technology India"],
  "Auto": ["automobile sector India", "EV policy India"],
  "Automobile": ["automobile sector India", "auto components India"],
  "Infrastructure": ["infrastructure India", "construction sector India"],
  "Real Estate": ["real estate India", "RERA India"],
  "FMCG": ["FMCG sector India", "consumer goods India"],
  "Consumer": ["consumer goods India", "FMCG India"],
  "Energy": ["energy sector India", "power sector India policy"],
  "Oil & Gas": ["oil gas India", "petroleum policy India"],
  "Metals": ["metals mining India", "steel sector India"],
  "Textiles": ["textile industry India", "textile export India"],
  "Healthcare": ["healthcare India", "medical devices India"],
  "Cement": ["cement sector India", "building materials India"],
  "Telecom": ["telecom India", "TRAI policy India"],
};

function getIndustrySearchTerms(sector: string | null | undefined): string[] {
  if (!sector) return ["Indian stock market policy"];
  for (const [key, terms] of Object.entries(SECTOR_INDUSTRY_KEYWORDS)) {
    if (sector.toLowerCase().includes(key.toLowerCase()) || key.toLowerCase().includes(sector.toLowerCase())) {
      return terms;
    }
  }
  return [`${sector} sector India`, `${sector} industry India policy`];
}

function buildRelevanceKeywords(companyName: string, ticker: string | null): string[] {
  const cleanName = companyName.replace(/\b(Ltd\.?|Limited|Pvt\.?|Private|Inc\.?|Corporation|Corp\.?|Co\.?|Company|Group|Industries|Enterprises)\b/gi, "").trim();
  const keywords: string[] = [];

  const nameParts = cleanName.split(/\s+/).filter(w => w.length > 2);
  if (nameParts.length > 0) {
    keywords.push(cleanName.toLowerCase());
    if (nameParts.length > 1) {
      keywords.push(nameParts[0].toLowerCase());
      keywords.push(nameParts.slice(0, 2).join(" ").toLowerCase());
    }
  }

  if (ticker) {
    const baseTicker = ticker.replace(/\.(NS|BO|L|SI|AX|TO)$/i, "");
    keywords.push(baseTicker.toLowerCase());
  }

  return [...new Set(keywords)];
}

function isRelevantToCompany(title: string, keywords: string[]): boolean {
  const lower = title.toLowerCase();
  return keywords.some(kw => lower.includes(kw));
}

export async function getCompanyNews(
  companyName: string,
  ticker: string | null,
  sector: string | null,
  maxPerCategory: number = 8,
  market?: string | null
): Promise<{ company: NewsItem[]; research: NewsItem[] }> {
  const cleanName = companyName.replace(/\b(Ltd\.?|Limited|Pvt\.?|Private|Inc\.?|Corporation|Corp\.?)\b/gi, "").trim();
  const m = (market || "India").toLowerCase();
  const isUS = m === "us" || m === "usa" || m === "global";

  const relevanceKeywords = buildRelevanceKeywords(companyName, ticker);
  const baseTicker = ticker ? ticker.replace(/\.(NS|BO|L|SI|AX|TO)$/i, "") : null;

  const companyQueries: string[] = baseTicker ? [
    `"${baseTicker}"`,
    `"${baseTicker}" share price`,
    `"${baseTicker}" ${isUS ? "earnings revenue" : "results quarterly"}`,
  ] : [
    `"${cleanName}"`,
    `"${cleanName}" ${isUS ? "earnings revenue" : "results quarterly"}`,
  ];

  const researchQueries: string[] = baseTicker ? [
    `"${baseTicker}" target price`,
    `"${baseTicker}" ${isUS ? "buy sell hold rating" : "brokerage report"}`,
    `"${baseTicker}" analyst recommendation`,
  ] : isUS ? [
    `"${cleanName}" analyst target price`,
  ] : [
    `"${cleanName}" target price buy sell`,
    `"${cleanName}" analyst recommendation`,
  ];

  const fetchCount = maxPerCategory * 3;
  const companyPromises = companyQueries.map(q => fetchGoogleNewsRSS(q, fetchCount, market));
  const researchPromises = researchQueries.slice(0, 3).map(q => fetchGoogleNewsRSS(q, maxPerCategory, market));

  const [companyResults, researchResults] = await Promise.all([
    Promise.all(companyPromises),
    Promise.all(researchPromises),
  ]);

  const seen = new Set<string>();
  const dedupe = (items: NewsItem[]): NewsItem[] => {
    return items.filter(item => {
      const key = item.title.toLowerCase().slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const allCompanyRaw = companyResults.flat()
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const relevant = dedupe(allCompanyRaw.filter(n => isRelevantToCompany(n.title, relevanceKeywords)));
  let companyNews = relevant.slice(0, maxPerCategory).map(n => ({ ...n, category: "company" as const }));
  console.log(`[news] Relevance filter: ${relevant.length} relevant of ${allCompanyRaw.length} for "${cleanName}"`);

  // Yahoo fallback when Google returned nothing relevant — but STRICTLY require
  // relevance to the company. Better to show "no news" than unrelated global headlines.
  if (companyNews.length === 0 && ticker) {
    try {
      const yahooNews = await getStockNews(ticker, maxPerCategory * 3, market);
      const yahooFiltered = yahooNews.filter(n => isRelevantToCompany(n.title, relevanceKeywords));
      companyNews = yahooFiltered
        .slice(0, maxPerCategory)
        .map(n => ({ ...n, category: "company" as const }));
      console.log(`[news] Yahoo fallback: ${yahooFiltered.length} relevant of ${yahooNews.length} for ${ticker}`);
    } catch (e: any) {
      console.error(`[news] Yahoo fallback failed for ${ticker}:`, e.message);
    }
  }

  const researchKeywords = ["target", "buy", "sell", "hold", "upgrade", "downgrade", "rating", "analyst", "brokerage", "report", "recommendation", "initiate", "coverage", "outperform", "underperform", "overweight", "underweight", "accumulate", "reduce", "price target"];
  const isResearchRelevant = (title: string) => {
    const lower = title.toLowerCase();
    return researchKeywords.some(kw => lower.includes(kw));
  };

  let researchNews = dedupe(
    researchResults.flat()
      .filter(n => isResearchRelevant(n.title))
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
  ).slice(0, maxPerCategory).map(n => ({ ...n, category: "research" as const }));

  if (researchNews.length < 3) {
    const broadResults = researchResults.flat()
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
    const fill = dedupe(broadResults.filter(n => !researchNews.some(r => r.title === n.title)))
      .slice(0, maxPerCategory - researchNews.length)
      .map(n => ({ ...n, category: "research" as const }));
    researchNews = [...researchNews, ...fill];
  }

  return { company: companyNews, research: researchNews };
}

export async function getMultipleStockMetrics(
  tickers: string[],
  screenerTickerMap?: Record<string, string>,
  companyNameMap?: Record<string, string>,
  market?: string | null,
  marketMap?: Record<string, string>
): Promise<Record<string, StockMetrics>> {
  const results: Record<string, StockMetrics> = {};
  const BATCH_SIZE = 5;
  const BATCH_DELAY = 300;
  for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
    const batch = tickers.slice(i, i + BATCH_SIZE);
    const promises = batch.map(async (ticker) => {
      try {
        const screenerTicker = screenerTickerMap?.[ticker];
        const companyName = companyNameMap?.[ticker];
        const perTickerMarket = marketMap?.[ticker] || market;
        const tickerMarket = detectMarket(ticker, perTickerMarket);
        results[ticker] = await getStockMetrics(ticker, screenerTicker, companyName, tickerMarket);
      } catch (err: any) {
        console.error(`[bulk-metrics] Failed for ${ticker}:`, err.message);
        results[ticker] = emptyMetrics();
      }
    });
    await Promise.all(promises);
    if (i + BATCH_SIZE < tickers.length) {
      await new Promise(r => setTimeout(r, BATCH_DELAY));
    }
  }
  return results;
}

function emptyMetrics(): StockMetrics {
  return {
    marketCap: null, trailingPE: null, forwardPE: null, evToEbitda: null,
    priceToBook: null, roe: null, roce: null, operatingMargin: null,
    netMargin: null, epsGrowth: null, currentPrice: null, fiftyTwoWeekHigh: null,
    fiftyTwoWeekLow: null, dividendYield: null, beta: null, debtToEquity: null,
    revenueGrowth: null, currency: null,
    quoteObservedAt: null, quoteSource: null,
  };
}

export interface StockProfile {
  industry: string | null;
  sector: string | null;
}

export async function getMultipleStockProfiles(
  tickers: string[],
  companyNameMap?: Record<string, string>,
  market?: string | null,
  marketMap?: Record<string, string>
): Promise<Record<string, StockProfile>> {
  const results: Record<string, StockProfile> = {};
  const BATCH_SIZE = 5;
  const BATCH_DELAY = 300;
  for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
    const batch = tickers.slice(i, i + BATCH_SIZE);
    const promises = batch.map(async (ticker) => {
      try {
        const companyName = companyNameMap?.[ticker];
        const perTickerMarket = marketMap?.[ticker] || market;
        const tickerMarket = detectMarket(ticker, perTickerMarket);
        const data = await fetchYahooQuoteSummary(ticker, ["assetProfile"], companyName, tickerMarket);
        const profile = (data as any)?.assetProfile || {};
        results[ticker] = {
          industry: profile.industry || null,
          sector: profile.sector || null,
        };
      } catch (err: any) {
        console.error(`[bulk-profiles] Failed for ${ticker}:`, err.message);
        results[ticker] = { industry: null, sector: null };
      }
    });
    await Promise.all(promises);
    if (i + BATCH_SIZE < tickers.length) {
      await new Promise(r => setTimeout(r, BATCH_DELAY));
    }
  }
  return results;
}

export function classifyMarketCap(marketCap: number | null, market?: string | null): string {
  if (!marketCap) return "Unclassified";
  const m = (market || "India").toLowerCase();
  const isUS = m === "us" || m === "usa" || m === "global";
  if (isUS) {
    if (marketCap >= 10e9) return "Large Cap";
    if (marketCap >= 2e9) return "Mid Cap";
    return "Small Cap";
  }
  const mcapCr = marketCap / 1e7;
  if (mcapCr >= 20000) return "Large Cap";
  if (mcapCr >= 5000) return "Mid Cap";
  return "Small Cap";
}

export interface ScreenerData {
  quoteObservedAt?: string | null;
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
  opm: number | null;
  netMargin: number | null;
  debtToEquity: number | null;
  revenueGrowth: number | null;
  pros: string[];
  cons: string[];
}

const screenerCache: Record<string, { data: ScreenerData; ts: number }> = {};
const SCREENER_CACHE_TTL = 30 * 60 * 1000;

export interface ScreenerConcall {
  date: string;
  transcriptUrl: string | null;
  pptUrl: string | null;
  recUrl: string | null;
  aiSummaryUrl: string | null;
}

const concallsCache: Record<string, { data: ScreenerConcall[]; ts: number }> = {};

function extractRatioValue(html: string, label: string): number | null {
  const escapedLabel = label.replace(/[\/]/g, '\\/');
  const regex = new RegExp(escapedLabel + '[\\s\\S]*?<span class="number">([\\d,.]+)<\\/span>', 'i');
  const match = html.match(regex);
  if (!match) return null;
  const num = parseFloat(match[1].replace(/,/g, ''));
  return isNaN(num) ? null : num;
}

function extractHighLow(html: string): { high: number | null; low: number | null } {
  const match = html.match(/High \/ Low[\s\S]*?<span class="number">([\d,.]+)<\/span>\s*\/\s*<span class="number">([\d,.]+)<\/span>/);
  if (!match) return { high: null, low: null };
  return {
    high: parseFloat(match[1].replace(/,/g, '')) || null,
    low: parseFloat(match[2].replace(/,/g, '')) || null,
  };
}

function extractFinTableRow(html: string, rowLabel: string): number | null {
  // Screener financial tables: <td class="text">OPM %</td><td>15.23</td>...
  // The label may have HTML like anchors inside the cell
  const escaped = rowLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`<td[^>]*>\\s*(?:<[^>]+>)*\\s*${escaped}\\s*(?:<\\/[^>]+>)*\\s*<\\/td>\\s*<td[^>]*>([\\d,.]+)<\\/td>`, 'i');
  const match = html.match(regex);
  if (!match) return null;
  const val = parseFloat(match[1].replace(/,/g, ''));
  return isNaN(val) ? null : val;
}

function extractListItems(html: string, sectionClass: string): string[] {
  const sectionRegex = new RegExp(`<div class="${sectionClass}"[^>]*>[\\s\\S]*?<ul>([\\s\\S]*?)<\\/ul>`, 'i');
  const sectionMatch = html.match(sectionRegex);
  if (!sectionMatch) return [];
  const liRegex = /<li>([^<]+)<\/li>/g;
  const items: string[] = [];
  let m;
  while ((m = liRegex.exec(sectionMatch[1])) !== null) {
    items.push(m[1].trim());
  }
  return items;
}

export async function getScreenerData(
  screenerTicker: string,
  options: { forceRefresh?: boolean; timeoutMs?: number; quoteOnly?: boolean } = {},
): Promise<ScreenerData> {
  const cached = screenerCache[screenerTicker];
  if (!options.forceRefresh && cached && Date.now() - cached.ts < SCREENER_CACHE_TTL) {
    return cached.data;
  }

  const emptyResult: ScreenerData = {
    stockPE: null, sectorPE: null, sectorName: null, roce: null, roe: null,
    marketCap: null, bookValue: null, dividendYield: null, faceValue: null,
    currentPrice: null, high: null, low: null, opm: null, netMargin: null,
    debtToEquity: null, revenueGrowth: null, pros: [], cons: [],
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 15_000);
  try {
    const fetchPage = async (url: string): Promise<string> => {
      await new Promise(r => setTimeout(r, Math.random() * 500 + 200));
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
        redirect: 'follow',
        signal: controller.signal,
      });
      return res.ok ? await res.text() : '';
    };

    let html = await fetchPage(`https://www.screener.in/company/${screenerTicker}/consolidated/`);
    if (!html || !html.includes('id="top-ratios"')
      || (options.quoteOnly && (!extractRatioValue(html.substring(html.indexOf('id="top-ratios"'), html.indexOf('id="top-ratios"') + 4000), 'Current Price')
        || !screenerClosingDate(html)))) {
      html = await fetchPage(`https://www.screener.in/company/${screenerTicker}/`);
    } else if (!options.quoteOnly) {
      const testRoce = extractRatioValue(html.substring(html.indexOf('id="top-ratios"'), html.indexOf('id="top-ratios"') + 4000), 'ROCE');
      if (!testRoce) {
        const standaloneHtml = await fetchPage(`https://www.screener.in/company/${screenerTicker}/`);
        if (standaloneHtml && extractRatioValue(standaloneHtml.substring(standaloneHtml.indexOf('id="top-ratios"'), standaloneHtml.indexOf('id="top-ratios"') + 4000), 'ROCE')) {
          html = standaloneHtml;
        }
      }
    }
    if (!html) return emptyResult;

    const ratiosIdx = html.indexOf('id="top-ratios"');
    const ratiosSection = ratiosIdx > -1 ? html.substring(ratiosIdx, ratiosIdx + 4000) : html;

    const { high, low } = extractHighLow(ratiosSection);

    const sectorLinks = html.match(/<a[^>]*href="\/market\/[^"]*"[^>]*>([^<]+)<\/a>/g);
    let sectorName: string | null = null;
    if (sectorLinks && sectorLinks.length > 0) {
      const lastLink = sectorLinks[sectorLinks.length - 1];
      const nameMatch = lastLink.match(/>([^<]+)</);
      if (nameMatch) sectorName = nameMatch[1].trim();
    }

    // Extract OPM and net margin from financial tables (P&L annual section)
    const opmRaw = extractFinTableRow(html, 'OPM %');
    const opm = opmRaw != null ? opmRaw / 100 : null;

    // Net Profit Margin: compute from net profit / sales in the annual P&L table
    let netMargin: number | null = null;
    const salesVal = extractFinTableRow(html, 'Sales');
    const netProfitVal = extractFinTableRow(html, 'Net Profit');
    if (salesVal && netProfitVal && salesVal > 0) {
      netMargin = netProfitVal / salesVal;
    }

    // D/E from Screener: "Debt to equity" or "Debt / Eq"
    const deToEquityRaw = extractFinTableRow(html, 'Debt to equity') ?? extractFinTableRow(html, 'Debt / Eq');

    // Revenue growth: look for "Sales growth" or "Compounded Sales Growth"
    const salesGrowth = extractFinTableRow(html, 'Sales growth');

    const data: ScreenerData = {
      quoteObservedAt: screenerClosingDate(html),
      stockPE: extractRatioValue(ratiosSection, 'Stock P/E'),
      sectorPE: null,
      sectorName,
      roce: extractRatioValue(ratiosSection, 'ROCE'),
      roe: extractRatioValue(ratiosSection, 'ROE'),
      marketCap: extractRatioValue(ratiosSection, 'Market Cap'),
      bookValue: extractRatioValue(ratiosSection, 'Book Value'),
      dividendYield: extractRatioValue(ratiosSection, 'Dividend Yield'),
      faceValue: extractRatioValue(ratiosSection, 'Face Value'),
      currentPrice: extractRatioValue(ratiosSection, 'Current Price'),
      high,
      low,
      opm,
      netMargin,
      debtToEquity: deToEquityRaw,
      revenueGrowth: salesGrowth != null ? salesGrowth / 100 : null,
      pros: extractListItems(html, 'pros'),
      cons: extractListItems(html, 'cons'),
    };

    screenerCache[screenerTicker] = { data, ts: Date.now() };
    return data;
  } catch (err: any) {
    console.error(`[screener] Error fetching ${screenerTicker}:`, err.message);
    return emptyResult;
  } finally {
    clearTimeout(timeout);
  }
}

function extractScreenerConcalls(html: string): ScreenerConcall[] {
  const concallDivIdx = html.indexOf('documents concalls');
  if (concallDivIdx === -1) return [];
  const ulStart = html.indexOf('<ul class="list-links">', concallDivIdx);
  if (ulStart === -1) return [];
  const ulEnd = html.indexOf('</ul>', ulStart);
  if (ulEnd === -1) return [];
  const block = html.substring(ulStart, ulEnd);

  const liParts = block.split('<li').slice(1);
  const concalls: ScreenerConcall[] = [];

  for (const li of liParts) {
    const dateM = li.match(/nowrap"\s*[^>]*>\s*([A-Za-z]{3,}\s+\d{4})\s*<\/div>/);
    const date = dateM ? dateM[1].trim() : '';
    if (!date) continue;

    let transcriptUrl: string | null = null;
    let pptUrl: string | null = null;
    let recUrl: string | null = null;
    let aiSummaryUrl: string | null = null;

    const anchorRe = /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m: RegExpExecArray | null;
    while ((m = anchorRe.exec(li)) !== null) {
      const href = m[1].trim();
      const label = m[2].replace(/<[^>]*>/g, '').trim().toLowerCase();
      if (!href || href === '#') continue;
      if (label.includes('transcript')) transcriptUrl = href;
      else if (label.includes('ppt')) pptUrl = href;
      else if (label.includes('rec')) recUrl = href;
    }

    const aiM = li.match(/data-url="(\/concalls\/summary\/[^"]+)"/);
    if (aiM) aiSummaryUrl = `https://www.screener.in${aiM[1]}`;

    if (transcriptUrl || pptUrl || recUrl || aiSummaryUrl) {
      concalls.push({ date, transcriptUrl, pptUrl, recUrl, aiSummaryUrl });
    }
  }

  return concalls;
}

export async function getScreenerConcalls(screenerTicker: string): Promise<ScreenerConcall[]> {
  const cached = concallsCache[screenerTicker];
  if (cached && Date.now() - cached.ts < SCREENER_CACHE_TTL) {
    return cached.data;
  }

  try {
    await new Promise(r => setTimeout(r, Math.random() * 400 + 200));
    // Screener rate-limits (429) and can time out intermittently. A single failed
    // fetch must not surface as "no concalls" for a company that actually has them,
    // so retry transient failures with backoff and only treat 404 as definitive.
    const fetchPage = async (url: string, attempts = 3): Promise<string> => {
      for (let i = 0; i < attempts; i++) {
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
            redirect: 'follow',
            signal: AbortSignal.timeout(12000),
          });
          if (res.ok) return res.text();
          if (res.status === 404) return '';
          // 429 / 5xx are transient — fall through to backoff + retry.
        } catch {
          // network/timeout error — fall through to backoff + retry.
        }
        if (i < attempts - 1) await new Promise(r => setTimeout(r, 700 * (i + 1) + Math.random() * 300));
      }
      return '';
    };

    // Prefer whichever statement page lists the most recent concall. Some firms stop
    // consolidated reporting but keep standalone current, so compare both when the
    // consolidated block is missing or older. The extra fetch only happens then.
    const latestConcallYear = (list: ScreenerConcall[]) => list.reduce((mx, c) => {
      const n = parseInt((c.date.match(/\d{4}/) || ['0'])[0]) || 0;
      return n > mx ? n : mx;
    }, 0);
    const nowY = new Date().getFullYear();

    let html = await fetchPage(`https://www.screener.in/company/${screenerTicker}/consolidated/`);
    let concalls = html ? extractScreenerConcalls(html) : [];

    const consLatest = latestConcallYear(concalls);
    if (concalls.length === 0 || (consLatest > 0 && consLatest < nowY - 1)) {
      const standaloneHtml = await fetchPage(`https://www.screener.in/company/${screenerTicker}/`);
      if (standaloneHtml) {
        const standaloneConcalls = extractScreenerConcalls(standaloneHtml);
        if (standaloneConcalls.length > 0 && latestConcallYear(standaloneConcalls) >= consLatest) {
          concalls = standaloneConcalls;
        }
      }
    }

    concallsCache[screenerTicker] = { data: concalls, ts: Date.now() };
    return concalls;
  } catch (err: any) {
    console.error(`[screener] Error fetching concalls for ${screenerTicker}:`, err.message);
    return [];
  }
}

export interface ScreenerPeer {
  name: string;
  screenerTicker: string;
  cmp: number | null;
  pe: number | null;
  marketCap: number | null;
  divYield: number | null;
  npQtr: number | null;
  qtrProfitVar: number | null;
  salesQtr: number | null;
  qtrSalesVar: number | null;
  roce: number | null;
}

export async function getScreenerPeers(screenerTicker: string): Promise<ScreenerPeer[]> {
  try {
    await new Promise(r => setTimeout(r, Math.random() * 300 + 100));
    const pageRes = await fetch(`https://www.screener.in/company/${screenerTicker}/consolidated/`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
      redirect: 'follow',
    });
    if (!pageRes.ok) return [];
    const pageHtml = await pageRes.text();

    const whMatch = pageHtml.match(/data-warehouse-id[="'\s]+(\d+)/);
    if (!whMatch) return [];
    const warehouseId = whMatch[1];

    const peersRes = await fetch(`https://www.screener.in/api/company/${warehouseId}/peers/`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (!peersRes.ok) return [];
    const html = await peersRes.text();

    const rows = html.match(/<tr data-row-company-id="\d+">[\s\S]*?<\/tr>/g);
    if (!rows) return [];

    return rows.map((row) => {
      const nameMatch = row.match(/<a[^>]*href="\/company\/([^/]+)\/?[^"]*"[^>]*>([^<]+)<\/a>/);
      const ticker = nameMatch?.[1] || '';
      const name = nameMatch?.[2]?.trim() || '';
      const tds = row.match(/<td[^>]*>([\s\S]*?)<\/td>/g) || [];
      const vals = tds.map(td => {
        const text = td.replace(/<[^>]+>/g, '').trim();
        const num = parseFloat(text.replace(/,/g, ''));
        return isNaN(num) ? null : num;
      });
      return {
        name,
        screenerTicker: ticker,
        cmp: vals[2] ?? null,
        pe: vals[3] ?? null,
        marketCap: vals[4] ?? null,
        divYield: vals[5] ?? null,
        npQtr: vals[6] ?? null,
        qtrProfitVar: vals[7] ?? null,
        salesQtr: vals[8] ?? null,
        qtrSalesVar: vals[9] ?? null,
        roce: vals[10] ?? null,
      };
    }).filter(p => p.name && p.screenerTicker);
  } catch (err: any) {
    console.error(`[screener] Error fetching peers for ${screenerTicker}:`, err.message);
    return [];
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

export interface YahooPeer {
  name: string;
  ticker: string;
  cmp: number | null;
  pe: number | null;
  marketCap: number | null;
  divYield: number | null;
  sector: string | null;
}

export async function getYahooPeers(ticker: string): Promise<YahooPeer[]> {
  try {
    let lookupTicker = ticker;
    if (!isIndianTicker(ticker) && !ticker.includes(".")) {
      lookupTicker = ticker + ".NS";
    }
    let result: any = await yahooFinance.recommendationsBySymbol(lookupTicker).catch(() => null);
    if (!result?.recommendedSymbols?.length && lookupTicker !== ticker) {
      result = await yahooFinance.recommendationsBySymbol(ticker).catch(() => null);
    }
    const recommended = result?.recommendedSymbols || [];
    const symbols = recommended
      .filter((r: any) => r.symbol)
      .map((r: any) => r.symbol)
      .slice(0, 10);

    if (symbols.length === 0) return [];

    const peers: YahooPeer[] = [];
    for (const sym of symbols) {
      try {
        const q: any = await yahooFinance.quoteSummary(sym, { modules: ["price", "summaryDetail", "assetProfile"] });
        if (!q) continue;
        peers.push({
          name: q.price?.longName || q.price?.shortName || sym,
          ticker: sym,
          cmp: q.price?.regularMarketPrice ?? null,
          pe: q.summaryDetail?.trailingPE ?? null,
          marketCap: q.price?.marketCap ?? null,
          divYield: q.summaryDetail?.dividendYield != null ? q.summaryDetail.dividendYield * 100 : null,
          sector: q.assetProfile?.sector || null,
        });
      } catch {
        peers.push({ name: sym, ticker: sym, cmp: null, pe: null, marketCap: null, divYield: null, sector: null });
      }
    }
    return peers;
  } catch (err: any) {
    console.error(`[financial-data] Error fetching Yahoo peers for ${ticker}:`, err.message);
    return [];
  }
}

const fxCache = new Map<string, { rate: number; ts: number }>();
const FX_CACHE_TTL = 30 * 60 * 1000; // 30 minutes

export async function getExchangeRate(from: string, to: string): Promise<number> {
  from = from.toUpperCase();
  to = to.toUpperCase();
  if (from === to) return 1;
  const key = `${from}${to}`;
  const cached = fxCache.get(key);
  if (cached && Date.now() - cached.ts < FX_CACHE_TTL) return cached.rate;

  try {
    const symbol = `${from}${to}=X`;
    const result: any = await yahooFinance.quote(symbol);
    const rate = result?.regularMarketPrice;
    if (rate && rate > 0) {
      fxCache.set(key, { rate, ts: Date.now() });
      console.log(`[fx] ${from}→${to} = ${rate}`);
      return rate;
    }
  } catch (err: any) {
    console.error(`[fx] Error fetching ${from}→${to}:`, err.message);
  }
  // Fallback rates
  const fallback: Record<string, number> = { USDINR: 83.5, SGDINR: 62.5, EURINR: 91, GBPINR: 106 };
  return fallback[key] || 1;
}

export async function searchYahooFinance(query: string): Promise<Array<{ name: string; ticker: string; exchange: string; market: string; currency: string }>> {
  try {
    const result: any = await yahooFinance.search(query, { newsCount: 0, quotesCount: 10 }, { validateResult: false });
    return (result.quotes || [])
      .filter((q: any) => q.symbol && (q.quoteType === "EQUITY" || !q.quoteType))
      .map((q: any) => ({
        name: q.longname || q.shortname || q.symbol,
        ticker: q.symbol,
        exchange: q.exchange || q.fullExchangeName || "",
        market: q.exchDisp || q.fullExchangeName || "",
        currency: q.currency || "",
      }));
  } catch (err: any) {
    console.error(`[financial-data] Search error for "${query}":`, err.message);
    return [];
  }
}

// ─── Stock Forecast: Screener Historical P&L Parser ─────────────────────────

export interface ScreenerHistoricals {
  ticker: string;
  companyName: string | null;
  years: string[];
  sales: (number | null)[];
  netProfit: (number | null)[];
  eps: (number | null)[];
  opm: (number | null)[];
  expenses?: (number | null)[];
  operatingProfit?: (number | null)[];
  otherIncome?: (number | null)[];
  interest?: (number | null)[];
  depreciation?: (number | null)[];
  profitBeforeTax?: (number | null)[];
  taxPct?: (number | null)[];
  dividendPayoutPct?: (number | null)[];
  ttm?: {
    sales: number | null;
    expenses: number | null;
    operatingProfit: number | null;
    opm: number | null;
    otherIncome: number | null;
    interest: number | null;
    depreciation: number | null;
    profitBeforeTax: number | null;
    taxPct: number | null;
    netProfit: number | null;
    eps: number | null;
    dividendPayoutPct: number | null;
  } | null;
  currentPrice: number | null;
  currentPE: number | null;
  marketCap: number | null;
  bookValue: number | null;
  roe: number | null;
  currency?: string | null;
  about?: string | null;       // short company description / "About" writeup
  keyPoints?: string | null;   // longer "Key Points" / business commentary
}

export interface ScreenerShareholding {
  quarters: string[];
  promoterHoldingPct: (number | null)[];
  pledgePct: (number | null)[];
}

export interface ForecastScenario {
  year: string;
  // Scenario-specific EPS (each scenario gets its own growth rate)
  projectedEPS: number;       // base case EPS (for chart bars)
  projectedEPSBear: number;
  projectedEPSBull: number;
  trendEPS: number;           // pure regression extrapolation (reference line)
  priceTargetBear: number;
  priceTargetBase: number;
  priceTargetBull: number;
}

export interface StockForecast {
  ticker: string;
  companyName: string | null;
  about?: string | null;       // short company description / "About" writeup
  keyPoints?: string | null;   // longer "Key Points" / business commentary
  status: 'ok' | 'insufficient_data' | 'error';
  currency?: string;
  marketCap?: number | null;
  message?: string;
  historicals: {
    years: string[];
    sales: (number | null)[];
    netProfit: (number | null)[];
    eps: (number | null)[];
    opm: (number | null)[];
    expenses?: (number | null)[];
    operatingProfit?: (number | null)[];
    otherIncome?: (number | null)[];
    interest?: (number | null)[];
    depreciation?: (number | null)[];
    profitBeforeTax?: (number | null)[];
    taxPct?: (number | null)[];
    dividendPayoutPct?: (number | null)[];
    ttm?: ScreenerHistoricals['ttm'];
    normalizedEps: (number | null)[];
  };
  disruption: {
    detected: boolean;
    disruptedYears: string[];
    description: string;
  };
  projections: ForecastScenario[];
  assumptions: {
    // Per-scenario growth rates and PE multiples
    rawEpsCAGR: number;      // historical regression CAGR (unadjusted)
    bearEpsCAGR: number;     // 35% of trend, capped 8% — disappointing growth
    baseEpsCAGR: number;     // 60% trend + 40% long-run mean, capped 15%
    bullEpsCAGR: number;     // full trend CAGR, capped 22%
    startEPS: number;        // normalized EPS at last historical FY (projection starting point)
    basePE: number;          // PE used as base scenario anchor (peer-adjusted if current is outlier)
    bearPE: number;          // de-rated PE (bear scenario)
    bullPE: number;          // expanded PE (bull scenario)
    rawCurrentPE: number | null;   // company's actual current PE (before any peer adjustment)
    peerMedianPE: number | null;   // median PE across Screener peer companies
    lastFY: string;
  };
  currentPrice: number | null;
  currentPE: number | null;
  currentEPS: number | null;
  bookValue: number | null;
  roe: number | null;
  upside: { baseCase: number | null; bullCase: number | null };
  staleDataWarning?: string;
  reverseDCF?: {
    horizon: number;           // projection years (10)
    baseDiscountRate: number;  // 12%
    baseTerminalPE: number;    // peer-adjusted PE used as exit multiple
    // Implied EPS CAGR that makes DCF(price) = today's market price
    impliedGrowthAtBase: number | null;
    // Sensitivity grid: every combination of discount rate × terminal PE
    sensitivity: Array<{
      discountRate: number;
      terminalPE: number;
      impliedGrowth: number | null;
    }>;
  };
  // Advanced multi-method engine (driver model, valuation triangulation,
  // Monte Carlo, quality overlay, backtest). Optional — attached by the route.
  advanced?: import('./forecastEngine').AdvancedForecast;
}

function parseScreenerTableSection(html: string, sectionId: string): {
  years: string[];
  rows: Record<string, (number | null)[]>;
} {
  const start = html.indexOf(`id="${sectionId}"`);
  if (start < 0) return { years: [], rows: {} };
  const end = html.indexOf('</section>', start);
  const section = html.substring(start, end > 0 ? end : Math.min(start + 120_000, html.length));

  const theadMatch = section.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  const years: string[] = [];
  if (theadMatch) {
    const thRegex = /<th[^>]*>([\s\S]*?)<\/th>/gi;
    let m;
    while ((m = thRegex.exec(theadMatch[1])) !== null) {
      const text = m[1].replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').trim();
      if (text) years.push(text);
    }
    if (years.length > 0 && years[0] === '') years.shift();
  }

  const rows: Record<string, (number | null)[]> = {};
  const tbodyMatch = section.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!tbodyMatch) return { years, rows };

  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let tr;
  while ((tr = trRegex.exec(tbodyMatch[1])) !== null) {
    const tdRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    const cells: string[] = [];
    let td;
    while ((td = tdRegex.exec(tr[1])) !== null) {
      // Unwrap <button> elements — keep their text content (Screener wraps row labels in buttons)
      const text = td[1]
        .replace(/<button[^>]*>([\s\S]*?)<\/button>/gi, (_, c) =>
          c.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' '))
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, '')
        .replace(/,/g, '')
        .trim();
      cells.push(text);
    }
    if (cells.length < 2) continue;
    const label = cells[0].replace(/[+*%]/g, '').trim();
    if (!label) continue;
    const values = cells.slice(1).map(c => {
      if (!c || c === '-' || c === '—') return null;
      const neg = c.startsWith('(') && c.endsWith(')');
      const num = parseFloat(c.replace(/[()]/g, ''));
      if (isNaN(num)) return null;
      return neg ? -num : num;
    });
    rows[label] = values;
  }
  return { years, rows };
}

const screenerHistCache: Record<string, { data: ScreenerHistoricals; ts: number }> = {};
const SCREENER_HIST_TTL = 60 * 60 * 1000;

// Search Screener's own API to resolve a company name → URL slug
export async function searchScreenerSlug(query: string): Promise<string | null> {
  const hdrs = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept': 'application/json',
    'Referer': 'https://www.screener.in/',
  };
  // Return first valid slug from results — prefer alpha slugs (NSE-listed) over numeric BSE codes
  const firstAlphaSlug = (data: any[]): string | null => {
    let numericFallback: string | null = null;
    for (const item of data) {
      if (!item.url) continue;
      const parts = (item.url as string).split('/').filter(Boolean);
      if (parts.length >= 2 && parts[0] === 'company') {
        if (!/^\d+$/.test(parts[1])) return parts[1].toUpperCase(); // prefer alpha
        if (!numericFallback) numericFallback = parts[1].toUpperCase(); // keep as fallback
      }
    }
    return numericFallback;
  };

  // Return slug from results that best matches the query words
  const queryWords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const bestMatchSlug = (data: any[]): string | null => {
    const items = (Array.isArray(data) ? data : []).filter((item: any) => {
      if (!item.url) return false;
      const parts = (item.url as string).split('/').filter(Boolean);
      return parts.length >= 2 && parts[0] === 'company';
    });
    if (items.length === 0) return null;
    // Score each result: count how many query words appear in the slug or name
    // Alpha slugs get +0.5 bonus over numeric BSE codes
    let bestScore = -1;
    let bestSlug: string | null = null;
    for (const item of items) {
      const parts = (item.url as string).split('/').filter(Boolean);
      const slug = parts[1].toLowerCase();
      const name = (item.name || item.company_name || '').toLowerCase();
      const combined = slug + ' ' + name;
      const keywordScore = queryWords.filter((w) => combined.includes(w)).length;
      const alphaBonus = /^\d+$/.test(parts[1]) ? 0 : 0.5;
      const score = keywordScore + alphaBonus;
      if (score > bestScore) {
        bestScore = score;
        bestSlug = parts[1].toUpperCase();
      }
    }
    return bestSlug;
  };

  // Build a list of queries to try: full query, then progressively drop words from the right (including single first word)
  const words = query.trim().split(/\s+/).filter(Boolean);
  const candidates: string[] = [query];
  for (let drop = 1; drop < words.length; drop++) {
    candidates.push(words.slice(0, words.length - drop).join(' '));
  }

  for (const q of candidates) {
    const endpoints = [
      `https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}&index=on`,
      `https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}&v=3&fts=1`,
    ];
    for (const url of endpoints) {
      try {
        const res = await fetch(url, { headers: hdrs });
        if (!res.ok) continue;
        const data = await res.json();
        const slug = bestMatchSlug(Array.isArray(data) ? data : []);
        if (slug) return slug;
      } catch {}
    }
  }
  return null;
}

// Search Screener and return ALL matching results (for autocomplete)
export async function searchScreenerAll(query: string): Promise<{ slug: string; name: string }[]> {
  const hdrs = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept': 'application/json',
    'Referer': 'https://www.screener.in/',
  };
  const parseResults = (data: any): { slug: string; name: string }[] => {
    const out: { slug: string; name: string }[] = [];
    for (const item of (Array.isArray(data) ? data : [])) {
      if (!item.url) continue;
      const parts = (item.url as string).split('/').filter(Boolean);
      // Include both alpha slugs (e.g. AGARWALEYE) and numeric BSE codes (e.g. 526783)
      if (parts.length >= 2 && parts[0] === 'company') {
        out.push({ slug: parts[1].toUpperCase(), name: item.name || item.company_name || parts[1] });
      }
    }
    return out;
  };

  // Try the full query first, then progressively drop trailing words ("aris infra" → "aris"),
  // across both search endpoints — Screener's index search often misses multi-word queries.
  const words = query.trim().split(/\s+/).filter(Boolean);
  const candidates: string[] = [query.trim()];
  for (let drop = 1; drop < words.length; drop++) {
    candidates.push(words.slice(0, words.length - drop).join(' '));
  }

  for (const q of candidates) {
    if (!q) continue;
    const endpoints = [
      `https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}&index=on`,
      `https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}&v=3&fts=1`,
    ];
    for (const url of endpoints) {
      try {
        const res = await fetch(url, { headers: hdrs, signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const data = await res.json();
        const results = parseResults(data);
        if (results.length) {
          // Dedupe by slug, preserving order
          const seen = new Set<string>();
          return results.filter(r => (seen.has(r.slug) ? false : (seen.add(r.slug), true)));
        }
      } catch {}
    }
  }
  return [];
}

// Extract the "About" description and "Key Points" commentary from a Screener
// company page. Both live inside <div class="company-profile">: the about text in
// a `...about` div and the commentary in a `...commentary` div. Citation
// superscripts and all other markup are stripped to plain text.
function extractScreenerProfile(html: string): { about: string | null; keyPoints: string | null } {
  const profIdx = html.indexOf('company-profile');
  if (profIdx === -1) return { about: null, keyPoints: null };
  const section = html.substring(profIdx, profIdx + 20000);
  const clean = (raw: string): string | null => {
    const t = raw
      .replace(/<sup>[\s\S]*?<\/sup>/g, '')   // drop citation superscripts
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')               // drop all remaining tags
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return t.length > 0 ? t : null;
  };
  // Match regardless of attribute order (class need not be the first attribute).
  const aboutMatch = section.match(/<div\b[^>]*\bclass="[^"]*\babout\b[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  const keyMatch = section.match(/<div\b[^>]*\bclass="[^"]*\bcommentary\b[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  return {
    about: aboutMatch ? clean(aboutMatch[1]) : null,
    keyPoints: keyMatch ? clean(keyMatch[1]) : null,
  };
}

export async function getScreenerHistoricals(screenerTicker: string): Promise<ScreenerHistoricals> {
  const key = screenerTicker.toUpperCase();
  const cached = screenerHistCache[key];
  if (cached && Date.now() - cached.ts < SCREENER_HIST_TTL) return cached.data;

  const empty: ScreenerHistoricals = {
    ticker: key, companyName: null, years: [], sales: [], netProfit: [],
    eps: [], opm: [], ttm: null,
    currentPrice: null, currentPE: null, marketCap: null, bookValue: null, roe: null,
  };

  try {
    await new Promise(r => setTimeout(r, Math.random() * 400 + 200));
    // Screener rate-limits aggressively (429) and the connection can intermittently
    // time out. A single failed fetch must not surface as "Company Not Found" for a
    // company that actually exists, so retry transient failures with backoff.
    const fetchPage = async (url: string, attempts = 3): Promise<string> => {
      for (let i = 0; i < attempts; i++) {
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
            redirect: 'follow',
            signal: AbortSignal.timeout(12000),
          });
          if (res.ok) return res.text();
          // 404 is definitive (no such company) — don't waste retries on it.
          if (res.status === 404) return '';
          // 429 / 5xx are transient — fall through to backoff + retry.
        } catch {
          // network/timeout error — fall through to backoff + retry.
        }
        if (i < attempts - 1) await new Promise(r => setTimeout(r, 700 * (i + 1) + Math.random() * 300));
      }
      return '';
    };

    const maxYearOf = (ys: string[]) => ys.reduce((mx, y) => {
      const n = parseInt(y.replace(/[^0-9]/g, '').slice(-4)) || 0;
      return n > mx ? n : mx;
    }, 0);
    const nowY = new Date().getFullYear();

    let html = await fetchPage(`https://www.screener.in/company/${key}/consolidated/`);
    // Choose the freshest statement type:
    //  - If the consolidated page has no data, fall back to standalone.
    //  - If the consolidated data is stale (last FY older than last year), some
    //    companies (e.g. ASI Industries / ASOCSTONE) stop consolidated reporting
    //    but keep their STANDALONE statements current — prefer standalone when it
    //    is genuinely fresher. The extra fetch only happens for stale-consolidated
    //    companies, so the common (fresh) case still does a single request.
    if (html && html.includes('id="profit-loss"')) {
      const { years: consYears } = parseScreenerTableSection(html, 'profit-loss');
      const consLast = maxYearOf(consYears);
      if (consYears.length === 0) {
        html = await fetchPage(`https://www.screener.in/company/${key}/`);
      } else if (consLast > 0 && consLast < nowY - 1) {
        const standaloneHtml = await fetchPage(`https://www.screener.in/company/${key}/`);
        if (standaloneHtml && standaloneHtml.includes('id="profit-loss"')) {
          const { years: saYears } = parseScreenerTableSection(standaloneHtml, 'profit-loss');
          if (maxYearOf(saYears) > consLast) html = standaloneHtml;
        }
      }
    } else {
      html = await fetchPage(`https://www.screener.in/company/${key}/`);
    }
    if (!html || !html.includes('id="profit-loss"')) return empty;

    const nameMatch = html.match(/<h1[^>]*>\s*([^<\n]+)/);
    const companyName = nameMatch?.[1]?.trim().replace(/\s+/g, ' ') || null;

    const { about, keyPoints } = extractScreenerProfile(html);

    const ratiosIdx = html.indexOf('id="top-ratios"');
    const ratiosSection = ratiosIdx > -1 ? html.substring(ratiosIdx, ratiosIdx + 5000) : '';
    const currentPE = extractRatioValue(ratiosSection, 'Stock P/E');
    const currentPrice = extractRatioValue(ratiosSection, 'Current Price');
    // Screener reports Market Cap in ₹ Crore; normalize to absolute currency units
    // to match getYahooHistoricals (which returns absolute units).
    const marketCapCr = extractRatioValue(ratiosSection, 'Market Cap');
    const marketCap = marketCapCr != null ? marketCapCr * 1e7 : null;
    const bookValue = extractRatioValue(ratiosSection, 'Book Value');
    const roe = extractRatioValue(ratiosSection, 'ROE');

    const { years: rawYears, rows } = parseScreenerTableSection(html, 'profit-loss');

    const ttmIdx = rawYears.findIndex(y => y.toLowerCase().includes('ttm'));
    const validCount = ttmIdx >= 0 ? ttmIdx : rawYears.length;
    const years = rawYears.slice(0, validCount);
    const slice = (arr?: (number | null)[]) => arr ? arr.slice(0, validCount) : new Array(validCount).fill(null);
    const ttmOf = (arr?: (number | null)[]): number | null =>
      ttmIdx >= 0 && arr && arr[ttmIdx] != null ? arr[ttmIdx] : null;

    // Note: parseScreenerTableSection strips % from labels, so "Tax %" → "Tax", "OPM %" → "OPM"
    const salesRow = rows['Sales'] ?? rows['Revenue from operations'] ?? rows['Revenue'];
    const expensesRow = rows['Expenses'];
    const opProfitRow = rows['Operating Profit'];
    const otherIncomeRow = rows['Other Income'];
    const interestRow = rows['Interest'];
    const depreciationRow = rows['Depreciation'];
    const pbtRow = rows['Profit before tax'] ?? rows['Profit Before Tax'] ?? rows['PBT'];
    const taxRow = rows['Tax'];
    const npRow = rows['Net Profit'] ?? rows['Profit after tax'] ?? rows['PAT'];
    const epsRow = rows['EPS in Rs'] ?? rows['EPS (in Rs)'] ?? rows['EPS'];
    const opmRow = rows['OPM'] ?? rows['OPM %'];
    const divPayoutRow = rows['Dividend Payout'];

    const data: ScreenerHistoricals = {
      ticker: key, companyName, years,
      sales: slice(salesRow), netProfit: slice(npRow),
      eps: slice(epsRow), opm: slice(opmRow),
      expenses: slice(expensesRow),
      operatingProfit: slice(opProfitRow),
      otherIncome: slice(otherIncomeRow),
      interest: slice(interestRow),
      depreciation: slice(depreciationRow),
      profitBeforeTax: slice(pbtRow),
      taxPct: slice(taxRow),
      dividendPayoutPct: slice(divPayoutRow),
      ttm: ttmIdx >= 0 ? {
        sales: ttmOf(salesRow),
        expenses: ttmOf(expensesRow),
        operatingProfit: ttmOf(opProfitRow),
        opm: ttmOf(opmRow),
        otherIncome: ttmOf(otherIncomeRow),
        interest: ttmOf(interestRow),
        depreciation: ttmOf(depreciationRow),
        profitBeforeTax: ttmOf(pbtRow),
        taxPct: ttmOf(taxRow),
        netProfit: ttmOf(npRow),
        eps: ttmOf(epsRow),
        dividendPayoutPct: ttmOf(divPayoutRow),
      } : null,
      currentPrice, currentPE, marketCap, bookValue, roe,
      about, keyPoints,
    };
    screenerHistCache[key] = { data, ts: Date.now() };
    return data;
  } catch (err: any) {
    console.error(`[screener-hist] Error fetching ${key}: ${err.message}`);
    return empty;
  }
}

// ─── Screener Shareholding (promoter holding + pledge %) ──────────────────────
const shareholdingCache: Record<string, { data: ScreenerShareholding | null; ts: number }> = {};
const SHAREHOLDING_TTL = 6 * 60 * 60 * 1000; // 6 hours

export async function getScreenerShareholding(slug: string): Promise<ScreenerShareholding | null> {
  const key = slug.toUpperCase().replace(/\.(NS|BO)$/i, '');
  const cached = shareholdingCache[key];
  if (cached && Date.now() - cached.ts < SHAREHOLDING_TTL) return cached.data;

  const store = (data: ScreenerShareholding | null) => {
    shareholdingCache[key] = { data, ts: Date.now() };
    return data;
  };

  const fetchHtml = async (url: string): Promise<string> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) return res.text();
        if (res.status === 404) return '';
        if (res.status === 429 || res.status >= 500) {
          if (attempt < 2) await new Promise(r => setTimeout(r, 900 * (attempt + 1)));
          continue;
        }
        return '';
      } catch { /* timeout / network */ }
      if (attempt < 2) await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
    }
    return '';
  };

  try {
    // Try consolidated first, fall back to standalone
    let html = await fetchHtml(`https://www.screener.in/company/${key}/consolidated/`);
    if (!html || !html.includes('id="shareholding"')) {
      html = await fetchHtml(`https://www.screener.in/company/${key}/`);
    }
    if (!html || !html.includes('id="shareholding"')) return store(null);

    const { years: rawQuarters, rows } = parseScreenerTableSection(html, 'shareholding');
    if (!rawQuarters.length) return store(null);

    const promoterRow =
      rows['Promoters'] ??
      rows['Promoter'] ??
      rows['Promoter & Promoter Group'] ??
      null;
    const pledgeRow =
      rows['Pledged percentage'] ??
      rows['Pledged'] ??
      rows['Pledge'] ??
      null;

    if (!promoterRow) return store(null);

    // Return last 8 quarters only
    const start = Math.max(0, rawQuarters.length - 8);
    return store({
      quarters: rawQuarters.slice(start),
      promoterHoldingPct: promoterRow.slice(start),
      pledgePct: pledgeRow ? pledgeRow.slice(start) : new Array(rawQuarters.slice(start).length).fill(null),
    });
  } catch (err: any) {
    console.error(`[shareholding] ${key}: ${err.message}`);
    return store(null);
  }
}

// ─── Yahoo Finance Historicals (for non-Indian / foreign-listed stocks) ──────
const yahooHistCache: Record<string, { data: ScreenerHistoricals; ts: number }> = {};
const YAHOO_HIST_TTL = 2 * 60 * 60 * 1000; // 2 hours

export async function getYahooHistoricals(yahooTicker: string): Promise<ScreenerHistoricals> {
  const key = yahooTicker.toUpperCase();
  const cached = yahooHistCache[key];
  if (cached && Date.now() - cached.ts < YAHOO_HIST_TTL) return cached.data;

  const empty: ScreenerHistoricals = {
    ticker: key, companyName: null, years: [], sales: [], netProfit: [],
    eps: [], opm: [], ttm: null,
    currentPrice: null, currentPE: null, marketCap: null,
    bookValue: null, roe: null, currency: null,
  };

  try {
    const result = await withTimeout(
      yahooFinance.quoteSummary(key, {
        modules: ['incomeStatementHistory', 'earnings', 'price', 'defaultKeyStatistics', 'summaryDetail', 'assetProfile'] as any,
      }, { validateResult: false } as any),
      18000,
      `yahooHistoricals(${key})`
    );
    if (!result) return empty;

    const r = result as any;
    const companyName: string | null = r.price?.longName || r.price?.shortName || null;
    const about: string | null = r.assetProfile?.longBusinessSummary?.trim() || null;
    let currency: string = r.price?.currency || 'USD';
    // London-listed pence-denominated stocks return currency "GBp" or "GBX" with price in pence.
    // Normalize to GBP (divide price-like fields by 100) so downstream consumers see a single sane unit.
    const isGbpPence = /^GBP?[xX]$|^GBp$/.test(currency);
    const px = (v: number | null) => (v != null && isGbpPence ? v / 100 : v);
    if (isGbpPence) currency = 'GBP';

    const currentPrice: number | null = px(r.price?.regularMarketPrice ?? null);
    const currentPE: number | null =
      r.defaultKeyStatistics?.trailingPE ?? r.summaryDetail?.trailingPE ?? null;
    const marketCap: number | null =
      r.summaryDetail?.marketCap ?? r.defaultKeyStatistics?.marketCap ?? null;
    // marketCap is reported in actual currency units (pence for GBp), normalize too
    const marketCapNorm: number | null = px(marketCap);
    const bookValue: number | null = px(r.defaultKeyStatistics?.bookValue ?? null);
    const sharesOutstanding: number | null = r.defaultKeyStatistics?.sharesOutstanding ?? null;
    const trailingEps: number | null = r.defaultKeyStatistics?.trailingEps ?? null;

    // ── Build yearly map from all available sources ──────────────────────────
    // Key: fiscal year number (e.g. 2024), value: { revenue, netIncome }
    const yearMap: Map<number, { revenue: number | null; netIncome: number | null }> = new Map();

    // Source 1: earnings.financialsChart.yearly (most reliable since Nov 2024)
    const earningsYearly: any[] = r.earnings?.financialsChart?.yearly || [];
    for (const y of earningsYearly) {
      const yr = typeof y.date === 'number' ? y.date : null;
      if (!yr) continue;
      yearMap.set(yr, {
        revenue: y.revenue != null ? Number(y.revenue) : null,
        netIncome: y.earnings != null ? Number(y.earnings) : null,  // "earnings" field = net income
      });
    }

    // Source 2: incomeStatementHistory (may add/override with endDate-based year)
    const ish: any[] = r.incomeStatementHistory?.incomeStatementHistory || [];
    for (const s of ish) {
      const d: Date = s.endDate instanceof Date ? s.endDate : new Date(s.endDate);
      const yr = d.getFullYear();
      const existing = yearMap.get(yr);
      yearMap.set(yr, {
        revenue: existing?.revenue ?? (s.totalRevenue != null ? Number(s.totalRevenue) : null),
        netIncome: existing?.netIncome ?? (s.netIncome != null ? Number(s.netIncome) : null),
      });
    }

    if (yearMap.size < 2) {
      const partial = { ...empty, companyName, about, currency, currentPrice, currentPE, marketCap: marketCapNorm, bookValue };
      yahooHistCache[key] = { data: partial, ts: Date.now() };
      return partial;
    }

    // Sort years chronologically
    const sortedYears = [...yearMap.keys()].sort((a, b) => a - b);

    const years = sortedYears.map(yr => `FY ${yr}`);
    const sales = sortedYears.map(yr => yearMap.get(yr)!.revenue);
    const netProfit = sortedYears.map(yr => yearMap.get(yr)!.netIncome);

    // ── Compute EPS: netIncome ÷ sharesOutstanding ───────────────────────────
    // Yahoo no longer returns dilutedEPS in incomeStatementHistory (deprecated Nov 2024).
    // We approximate using current sharesOutstanding — slight overstatement for older years
    // due to buybacks, but directionally correct for regression.
    const eps = sortedYears.map((yr, i) => {
      const ni = netProfit[i];
      if (ni == null) return null;
      // For the most recent year, prefer trailingEps from defaultKeyStatistics
      if (i === sortedYears.length - 1 && trailingEps != null && trailingEps > 0) return trailingEps;
      if (sharesOutstanding && sharesOutstanding > 0) return ni / sharesOutstanding;
      return null;
    });

    const data: ScreenerHistoricals = {
      ticker: key,
      companyName,
      years,
      sales,
      netProfit,
      eps,
      opm: new Array(years.length).fill(null),
      ttm: null,
      currentPrice,
      currentPE,
      marketCap: marketCapNorm,
      bookValue,
      roe: null,
      currency,
      about,
    };

    yahooHistCache[key] = { data, ts: Date.now() };
    console.log(`[yahoo-hist] ${key}: ${years.length} years, EPS=[${eps.map(v => v?.toFixed(2) ?? 'null').join(',')}], currency=${currency}${isGbpPence ? ' (normalized from GBp)' : ''}, trailingEps=${trailingEps}`);
    return data;
  } catch (err: any) {
    console.error(`[yahoo-hist] Error fetching ${key}: ${err.message}`);
    return empty;
  }
}

// Long-run nominal EPS CAGR means for mean reversion by market
export const INDIA_LONG_RUN_EPS_CAGR = 0.12; // India: 12% nominal (higher inflation + growth)
export const US_LONG_RUN_EPS_CAGR    = 0.08; // S&P 500 historical EPS CAGR ~8%
export const ASIA_LONG_RUN_EPS_CAGR  = 0.10; // Korea, HK, China: ~10%

// Reverse DCF: Numerically solve for the EPS growth rate 'g' such that
// the present value of projected earnings + terminal value equals the current price.
// PV(g) = Σ(t=1..T) [EPS₀×(1+g)^t / (1+r)^t]  +  EPS₀×(1+g)^T × terminalPE / (1+r)^T
// Uses bisection over g ∈ [−50%, +200%].
function solveImpliedGrowth(
  price: number, eps0: number, terminalPE: number, r: number, T: number
): number | null {
  if (!price || !eps0 || price <= 0 || eps0 <= 0 || terminalPE <= 0 || T <= 0) return null;

  // PV = Σ(t=1..T) EPS₀(1+g)^t/(1+r)^t  +  EPS₀(1+g)^T × terminalPE/(1+r)^T
  const pv = (g: number): number => {
    let s = 0;
    for (let t = 1; t <= T; t++) s += eps0 * Math.pow(1 + g, t) / Math.pow(1 + r, t);
    const terminal = eps0 * Math.pow(1 + g, T) * terminalPE / Math.pow(1 + r, T);
    return s + terminal;
  };

  // PV is monotonically increasing in g; bisect for g where pv(g) = price
  let lo = -0.50, hi = 2.00;
  if (pv(lo) > price) return null; // even at −50% growth, DCF > price (extreme overvaluation)
  if (pv(hi) < price) return null; // impossible: even at +200% growth, DCF < price
  for (let i = 0; i < 120; i++) {
    const mid = (lo + hi) / 2;
    pv(mid) < price ? lo = mid : hi = mid;
    if (hi - lo < 1e-7) break;
  }
  return (lo + hi) / 2;
}

export function computeStockForecast(
  h: ScreenerHistoricals,
  peerMedianPE?: number | null,
  longRunEpsCAGR: number = INDIA_LONG_RUN_EPS_CAGR,
): StockForecast {
  const emptyAssumptions = {
    rawEpsCAGR: 0, bearEpsCAGR: 0, baseEpsCAGR: 0, bullEpsCAGR: 0,
    startEPS: 0, basePE: 0, bearPE: 0, bullPE: 0,
    rawCurrentPE: null, peerMedianPE: peerMedianPE ?? null, lastFY: '',
  };
  const emptyForecast: StockForecast = {
    ticker: h.ticker, companyName: h.companyName,
    about: h.about ?? null, keyPoints: h.keyPoints ?? null,
    status: 'insufficient_data',
    currency: h.currency ?? 'INR',
    message: 'Need at least 2 years of positive EPS data.',
    historicals: {
      years: h.years, sales: h.sales, netProfit: h.netProfit, eps: h.eps, opm: h.opm,
      expenses: h.expenses, operatingProfit: h.operatingProfit, otherIncome: h.otherIncome,
      interest: h.interest, depreciation: h.depreciation, profitBeforeTax: h.profitBeforeTax,
      taxPct: h.taxPct, dividendPayoutPct: h.dividendPayoutPct, ttm: h.ttm,
      normalizedEps: [],
    },
    disruption: { detected: false, disruptedYears: [], description: '' },
    projections: [], assumptions: emptyAssumptions,
    currentPrice: h.currentPrice, currentPE: h.currentPE, currentEPS: null,
    bookValue: h.bookValue ?? null,
    roe: h.roe ?? null,
    upside: { baseCase: null, bullCase: null },
  };

  const { years, eps: epsSeries } = h;
  const validPts: { i: number; year: string; eps: number }[] = [];
  for (let i = 0; i < epsSeries.length; i++) {
    const v = epsSeries[i];
    if (v != null && v > 0 && years[i]) validPts.push({ i, year: years[i], eps: v });
  }

  // If insufficient EPS data but have positive Net Profit, derive proxy EPS using EPS/NP ratio
  // from the most recent year that has both values
  if (validPts.length < 2 && h.netProfit && h.netProfit.some(v => v != null && v > 0)) {
    // Find a year with both EPS and NP to compute shares outstanding
    let sharesImplied: number | null = null;
    for (let i = years.length - 1; i >= 0; i--) {
      const eps = epsSeries[i];
      const np = h.netProfit[i];
      if (eps != null && eps > 0 && np != null && np > 0) {
        sharesImplied = np / eps; // Cr shares (NP in Cr, EPS in Rs → shares in Cr)
        break;
      }
    }
    // Fall back: if no EPS data at all, use latest positive NP with current PE to estimate
    if (sharesImplied == null && h.currentPrice && h.currentPE && h.currentPE > 0) {
      const impliedEPS = h.currentPrice / h.currentPE;
      const latestNP = [...(h.netProfit || [])].reverse().find(v => v != null && v > 0);
      if (impliedEPS > 0 && latestNP) sharesImplied = latestNP / impliedEPS;
    }
    if (sharesImplied && sharesImplied > 0) {
      for (let i = 0; i < years.length; i++) {
        const np = h.netProfit[i];
        if (np != null && np > 0 && years[i] && epsSeries[i] == null) {
          const derivedEPS = np / sharesImplied;
          if (derivedEPS > 0) validPts.push({ i, year: years[i], eps: derivedEPS });
        }
      }
      // Re-sort by index after adding derived points
      validPts.sort((a, b) => a.i - b.i);
    }
  }

  if (validPts.length < 2) return emptyForecast;

  // ── Robust log-linear trend: ln(EPS) = a + b*t via Theil–Sen ──────────────
  // Plain OLS on ln(EPS) is extremely sensitive to (a) near-zero early EPS,
  // whose logs blow up and inflate the slope into a runaway "trend", and
  // (b) one-off spikes/troughs (e.g. a single windfall year). We therefore:
  //   1. winsorize each EPS into a band around the median — compressing both
  //      pre-profitability years and outlier spikes before taking logs, and
  //   2. use the Theil–Sen estimator (slope = median of pairwise slopes),
  //      which resists any remaining outliers far better than least-squares.
  const n = validPts.length;
  const medianOf = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const s = [...arr].sort((p, q) => p - q);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const medEPS = medianOf(validPts.map(p => p.eps));
  const epsLo = Math.max(medEPS * 0.25, 1e-6);          // floor: tames near-zero early years
  const epsHi = Math.max(medEPS * 4, epsLo);             // cap: tames spikes (guard: never below floor)
  const winsor = (v: number) => Math.min(Math.max(v, epsLo), epsHi);
  const xs = validPts.map(p => p.i);
  const ys = validPts.map(p => Math.log(winsor(p.eps)));

  // Theil–Sen: slope = median of all pairwise slopes; intercept = median(y − b·x).
  const pairSlopes: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xs[i];
      if (dx !== 0) pairSlopes.push((ys[j] - ys[i]) / dx);
    }
  }
  if (pairSlopes.length === 0) return { ...emptyForecast, message: 'Cannot compute regression' };
  const b = medianOf(pairSlopes);
  const a = medianOf(ys.map((y, i) => y - b * xs[i]));
  const rawEpsCAGR = Math.exp(b) - 1;

  const normalizedEps: (number | null)[] = years.map((_, i) => Math.exp(a + b * i));

  // Disruption detection: actual < 70% of trend or negative/missing
  const disruptedYears: string[] = [];
  for (let i = 0; i < years.length; i++) {
    const actual = epsSeries[i];
    const trend = normalizedEps[i];
    if (actual == null || actual <= 0) disruptedYears.push(years[i]);
    else if (trend != null && actual < trend * 0.70) disruptedYears.push(years[i]);
  }

  let currentEPS: number | null = null;
  for (let i = epsSeries.length - 1; i >= 0; i--) {
    if (epsSeries[i] != null && epsSeries[i]! > 0) { currentEPS = epsSeries[i]; break; }
  }

  const lastFY = years[years.length - 1] || '';
  const lastFYNum = parseInt(lastFY.replace(/[^0-9]/g, '').slice(-4)) || new Date().getFullYear();
  const lastIdx = years.length - 1;

  const currentCalYear = new Date().getFullYear();
  const staleDataWarning = lastFYNum < currentCalYear - 2
    ? `Historical data only goes up to FY${lastFYNum} (${currentCalYear - lastFYNum} years out of date). The projections shown are based on ${years.length} year(s) of data ending in ${lastFYNum} and do not reflect the company's recent performance. Check the ticker is correct on Screener.in or try the company's full name.`
    : undefined;

  // ── PE multiples ─────────────────────────────────────────────────────────
  const rawCurrentPE = (h.currentPE && h.currentPE > 3 && h.currentPE < 500) ? h.currentPE : null;
  let basePE: number;
  if (rawCurrentPE) {
    if (peerMedianPE && peerMedianPE > 3) {
      // If current PE is more than 1.5× the peer median it's likely an outlier
      // (post-loss recovery spike, speculative premium, etc.)
      // Cap at peer median × 1.15 (slight premium allowed for quality)
      const outlierThreshold = peerMedianPE * 1.5;
      basePE = rawCurrentPE > outlierThreshold
        ? Math.round(peerMedianPE * 1.10)
        : rawCurrentPE;
    } else {
      // No peer data — apply a softer absolute cap at 80 (reasonable Indian market max)
      basePE = Math.min(rawCurrentPE, 80);
    }
  } else {
    basePE = peerMedianPE && peerMedianPE > 3 ? Math.round(peerMedianPE) : 25;
  }
  const bearPE = basePE * 0.68;   // ~32% de-rating: sentiment sours, growth disappoints
  const bullPE = basePE * 1.15;   // ~15% re-rating: market rewards sustained execution

  // ── Scenario EPS growth rates (mean reversion applied) ───────────────────
  // Bear: only 35% of the historical trend survives; floored at −5% so genuine
  //   downside (cyclicals, structural decliners) is representable, capped at +8%.
  const bearEpsCAGR = Math.max(-0.05, Math.min(rawEpsCAGR * 0.35, 0.08));

  // Base: 60% weight on historical trend + 40% weight on long-run mean.
  //   Rationale: Damodaran mean-reversion — fast growers converge toward market
  //   rates. Floored at −10% so a depressed trend can still show decline without
  //   cratering to an implausible figure.
  const baseEpsCAGR = Math.max(-0.10, Math.min(rawEpsCAGR * 0.60 + longRunEpsCAGR * 0.40, 0.18));

  // Bull: full historical trend rate, capped at 22% (very few businesses sustain more).
  const bullEpsCAGR = Math.min(Math.max(rawEpsCAGR, 0), 0.22);

  // Starting point: blend the actual latest EPS (winsorized so a spike year does
  // not re-introduce noise) 50/50 with the trend value at the last FY. Pure trend
  // can visibly disconnect from the last real bar; blending keeps the first
  // projected bar continuous with reported history.
  const trendAtLast = Math.exp(a + b * lastIdx);
  const startEPS = currentEPS != null
    ? 0.5 * winsor(currentEPS) + 0.5 * trendAtLast
    : trendAtLast;

  const projections: ForecastScenario[] = [1, 2, 3].map(yr => {
    const trendEPS     = Math.exp(a + b * (lastIdx + yr));           // pure regression (reference)
    const bearEPS      = startEPS * Math.pow(1 + bearEpsCAGR, yr);
    const baseEPS      = startEPS * Math.pow(1 + baseEpsCAGR, yr);
    const bullEPS      = startEPS * Math.pow(1 + bullEpsCAGR, yr);
    return {
      year: `FY${lastFYNum + yr}`,
      projectedEPS:     baseEPS,   // chart bars use base scenario
      projectedEPSBear: bearEPS,
      projectedEPSBull: bullEPS,
      trendEPS,
      priceTargetBear:  bearEPS * bearPE,
      priceTargetBase:  baseEPS * basePE,
      priceTargetBull:  bullEPS * bullPE,
    };
  });

  const baseCase3Y = (h.currentPrice && h.currentPrice > 0 && projections.length >= 3)
    ? ((projections[2].priceTargetBase - h.currentPrice) / h.currentPrice) * 100 : null;
  const bullCase3Y = (h.currentPrice && h.currentPrice > 0 && projections.length >= 3)
    ? ((projections[2].priceTargetBull - h.currentPrice) / h.currentPrice) * 100 : null;

  const disruptionDesc = disruptedYears.length > 0
    ? `${disruptedYears.length} disrupted year(s) detected (${disruptedYears.join(', ')}). Trend fitted with a robust (Theil–Sen, winsorized) estimator; scenarios start from a blend of the latest actual EPS and the trend value.`
    : 'No significant disruption detected in the historical EPS series.';

  // ── Reverse DCF ───────────────────────────────────────────────────────────
  // Use the most recent positive EPS as starting point (prefer currentEPS)
  const rdcfEPS = currentEPS ?? startEPS;
  const rdcfPrice = h.currentPrice;
  const DCF_HORIZON = 10;
  const DCF_DISCOUNT_RATES = [0.10, 0.12, 0.14];
  // Terminal PE scenarios: 75% / 100% / 125% of basePE
  const DCF_TERMINAL_PE_MULTS = [0.75, 1.00, 1.25];
  const baseTerminalPE = basePE;

  let reverseDCF: StockForecast['reverseDCF'] = undefined;
  if (rdcfPrice && rdcfPrice > 0 && rdcfEPS && rdcfEPS > 0) {
    const impliedGrowthAtBase = solveImpliedGrowth(rdcfPrice, rdcfEPS, baseTerminalPE, 0.12, DCF_HORIZON);
    const sensitivity = DCF_DISCOUNT_RATES.flatMap(r =>
      DCF_TERMINAL_PE_MULTS.map(mult => ({
        discountRate: r,
        terminalPE: Math.round(baseTerminalPE * mult),
        impliedGrowth: solveImpliedGrowth(rdcfPrice, rdcfEPS, baseTerminalPE * mult, r, DCF_HORIZON),
      }))
    );
    reverseDCF = { horizon: DCF_HORIZON, baseDiscountRate: 0.12, baseTerminalPE, impliedGrowthAtBase, sensitivity };
  }

  return {
    ticker: h.ticker, companyName: h.companyName,
    about: h.about ?? null, keyPoints: h.keyPoints ?? null,
    status: 'ok',
    currency: h.currency ?? 'INR',
    historicals: {
      years, sales: h.sales, netProfit: h.netProfit, eps: epsSeries, opm: h.opm,
      expenses: h.expenses, operatingProfit: h.operatingProfit, otherIncome: h.otherIncome,
      interest: h.interest, depreciation: h.depreciation, profitBeforeTax: h.profitBeforeTax,
      taxPct: h.taxPct, dividendPayoutPct: h.dividendPayoutPct, ttm: h.ttm,
      normalizedEps,
    },
    disruption: { detected: disruptedYears.length > 0, disruptedYears, description: disruptionDesc },
    projections,
    assumptions: {
      rawEpsCAGR, bearEpsCAGR, baseEpsCAGR, bullEpsCAGR,
      startEPS, basePE, bearPE, bullPE,
      rawCurrentPE: rawCurrentPE ?? null,
      peerMedianPE: peerMedianPE ?? null,
      lastFY,
    },
    currentPrice: h.currentPrice, currentPE: h.currentPE, currentEPS,
    bookValue: h.bookValue ?? null,
    roe: h.roe ?? null,
    upside: { baseCase: baseCase3Y, bullCase: bullCase3Y },
    staleDataWarning,
    reverseDCF,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// FORENSIC ACCOUNTING ENGINE
// ═══════════════════════════════════════════════════════════════════════════

export interface ForensicReport {
  ticker: string;
  companyName: string | null;
  status: 'ok' | 'error';
  error?: string;
  years: string[];          // e.g. ["Mar 2019", "Mar 2020", …] most-recent last

  // Raw financials (₹ Cr)
  financials: {
    sales:        (number|null)[];
    ebitda:       (number|null)[];   // Operating Profit
    depreciation: (number|null)[];
    interest:     (number|null)[];
    otherIncome:  (number|null)[];
    pat:          (number|null)[];
    opm:          (number|null)[];   // %
    eps:          (number|null)[];
  };
  balanceSheet: {
    shareCapital:    (number|null)[];
    reserves:        (number|null)[];
    equity:          (number|null)[];  // shareCapital + reserves
    borrowings:      (number|null)[];
    totalLiabilities:(number|null)[];
    fixedAssets:     (number|null)[];
    cwip:            (number|null)[];
    investments:     (number|null)[];
    debtors:         (number|null)[];  // trade receivables
    inventory:       (number|null)[];
    cash:            (number|null)[];
    totalAssets:     (number|null)[];
  };
  cashFlows: {
    cfo:   (number|null)[];   // Cash from Operations
    cfi:   (number|null)[];   // Cash from Investing
    cff:   (number|null)[];   // Cash from Financing
    capex: (number|null)[];   // CapEx (positive value = outflow)
    fcf:   (number|null)[];   // CFO - CapEx
  };

  // Derived forensic metrics
  metrics: {
    cashConversionRatio:    (number|null)[];  // CFO / PAT
    accrualRatio:           (number|null)[];  // (PAT - CFO) / Avg TotalAssets
    receivablesDays:        (number|null)[];  // From Screener ratios (Debtor Days)
    inventoryDays:          (number|null)[];  // From Screener ratios (Inventory Days)
    daysPayable:            (number|null)[];  // From Screener ratios (Days Payable)
    cashConversionCycle:    (number|null)[];  // From Screener ratios
    debtToEquity:           (number|null)[];
    fcfMargin:              (number|null)[];  // FCF / Sales %
    fcfYield:               number|null;      // FCF / MarketCap % (latest year)
    otherIncomeAsPctPAT:    (number|null)[];
    revenueGrowthYoY:       (number|null)[];
    patGrowthYoY:           (number|null)[];
    cfoGrowthYoY:           (number|null)[];
  };

  // Beneish M-Score (computed on latest two full years)
  beneish: {
    score:   number | null;
    verdict: 'clean' | 'gray' | 'manipulator' | 'insufficient-data';
    factors: {
      dsri:  number|null;  // Days Sales Receivable Index
      gmi:   number|null;  // Gross Margin Index
      aqi:   number|null;  // Asset Quality Index
      sgi:   number|null;  // Sales Growth Index
      depi:  number|null;  // Depreciation Index
      sgai:  number|null;  // SG&A Index (often null for Indian cos)
      tata:  number|null;  // Total Accruals to Total Assets
      lvgi:  number|null;  // Leverage Index
    };
  };

  // Red flags
  redFlags: Array<{
    category: string;
    flag: string;
    severity: 'high'|'medium'|'low';
    detail: string;
  }>;

  currentMarketCap: number | null;
}

// ── helpers ────────────────────────────────────────────────────────────────

function safe(arr: (number|null)[], i: number): number | null {
  return arr && arr[i] != null ? arr[i] : null;
}
function pctChange(a: number|null, b: number|null): number|null {
  if (a == null || b == null || a === 0) return null;
  return (b - a) / Math.abs(a);
}
function avg(a: number|null, b: number|null): number|null {
  if (a == null || b == null) return null;
  return (a + b) / 2;
}
function div(a: number|null, b: number|null): number|null {
  if (a == null || b == null || b === 0) return null;
  return a / b;
}

const forensicCache: Record<string, { data: ForensicReport; ts: number }> = {};
const FORENSIC_TTL = 60 * 60 * 1000; // 1 hour

export async function fetchForensicData(ticker: string): Promise<ForensicReport> {
  const key = ticker.toUpperCase().replace(/\.(NS|BO)$/i, '');
  const cached = forensicCache[key];
  if (cached && Date.now() - cached.ts < FORENSIC_TTL) return cached.data;

  const empty = (err: string): ForensicReport => ({
    ticker: key, companyName: null, status: 'error', error: err,
    years: [], financials: { sales:[], ebitda:[], depreciation:[], interest:[], otherIncome:[], pat:[], opm:[], eps:[] },
    balanceSheet: { shareCapital:[], reserves:[], equity:[], borrowings:[], totalLiabilities:[], fixedAssets:[], cwip:[], investments:[], debtors:[], inventory:[], cash:[], totalAssets:[] },
    cashFlows: { cfo:[], cfi:[], cff:[], capex:[], fcf:[] },
    metrics: { cashConversionRatio:[], accrualRatio:[], receivablesDays:[], inventoryDays:[], daysPayable:[], cashConversionCycle:[], debtToEquity:[], fcfMargin:[], fcfYield:null, otherIncomeAsPctPAT:[], revenueGrowthYoY:[], patGrowthYoY:[], cfoGrowthYoY:[] },
    beneish: { score:null, verdict:'insufficient-data', factors:{ dsri:null,gmi:null,aqi:null,sgi:null,depi:null,sgai:null,tata:null,lvgi:null } },
    redFlags: [], currentMarketCap: null,
  });

  try {
    // ── 1. Resolve slug & fetch HTML ────────────────────────────────────────
    const delay = (ms: number) => new Promise(r => setTimeout(r, ms));
    const fetchPage = async (url: string) => {
      await delay(300 + Math.random() * 300);
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
        redirect: 'follow',
      });
      return res.ok ? res.text() : '';
    };

    let slug = key;
    // Try searching Screener API if ticker looks like a Yahoo suffix ticker
    const screenerSlug = await searchScreenerSlug(key);
    if (screenerSlug) slug = screenerSlug;

    let html = await fetchPage(`https://www.screener.in/company/${slug}/consolidated/`);
    // Fall back to standalone if consolidated has no actual data rows
    if (html && html.includes('id="profit-loss"')) {
      const { years: testYears } = parseScreenerTableSection(html, 'profit-loss');
      if (testYears.length === 0) {
        html = await fetchPage(`https://www.screener.in/company/${slug}/`);
      }
    } else {
      html = await fetchPage(`https://www.screener.in/company/${slug}/`);
    }
    if (!html || !html.includes('id="profit-loss"')) {
      return empty(`Company page not found on Screener for ticker: ${key}`);
    }

    // ── 2. Parse company name & current market data ─────────────────────────
    const nameMatch = html.match(/<h1[^>]*>\s*([^<\n]+)/);
    const companyName = nameMatch?.[1]?.trim().replace(/\s+/g, ' ') || null;
    const ratiosIdx = html.indexOf('id="top-ratios"');
    const ratiosSection = ratiosIdx > -1 ? html.substring(ratiosIdx, ratiosIdx + 5000) : '';
    const currentPrice  = extractRatioValue(ratiosSection, 'Current Price');
    const currentMarketCap = extractRatioValue(ratiosSection, 'Market Cap');

    // ── 3. Parse sections ───────────────────────────────────────────────────
    const { years: plYears, rows: plRows } = parseScreenerTableSection(html, 'profit-loss');
    const { years: bsYears, rows: bsRows } = parseScreenerTableSection(html, 'balance-sheet');
    const { years: cfYears, rows: cfRows } = parseScreenerTableSection(html, 'cash-flow');
    const { rows: ratRows } = parseScreenerTableSection(html, 'ratios');

    // Use P&L years as canonical; strip TTM for annual window, then re-add TTM as last column
    const ttmIdx = plYears.findIndex(y => y.toLowerCase().includes('ttm'));
    const hasTTM  = ttmIdx >= 0;
    const cleanYears = hasTTM ? plYears.slice(0, ttmIdx) : plYears;
    const validCount = Math.min(cleanYears.length, 10);   // up to 10 annual years
    // Screener puts oldest first — take the LAST validCount entries, then append TTM
    const years = [...cleanYears.slice(-validCount), ...(hasTTM ? ['TTM'] : [])];
    const totalCount = years.length; // validCount + (hasTTM ? 1 : 0)

    // Helper: strip TTM column, slice last N annual values, then append TTM value if present
    const take = (
      arr?: (number|null)[],
      count   = validCount,
      withTTM = false,   // pass true only for P&L rows where TTM is valid
    ): (number|null)[] => {
      if (!arr) return new Array(totalCount).fill(null);
      const clean = hasTTM ? arr.slice(0, ttmIdx) : arr;
      const annual = clean.slice(-count);
      if (!hasTTM) return annual;
      if (withTTM) {
        // TTM value is always the last element of the full (unstripped) row array
        const ttmVal = arr[ttmIdx] ?? null;
        return [...annual, ttmVal];
      }
      return [...annual, null]; // BS / CF / Ratios have no TTM → null
    };

    // P&L rows — pass withTTM:true so real TTM figures appear in the last column
    const takePL = (arr?: (number|null)[]) => take(arr, validCount, true);

    const salesRaw   = takePL(plRows['Sales'] ?? plRows['Revenue from operations'] ?? plRows['Revenue']);
    const ebitdaRaw  = takePL(plRows['Operating Profit'] ?? plRows['EBITDA'] ?? plRows['Profit before tax and exceptional items']);
    const deprRaw    = takePL(plRows['Depreciation'] ?? plRows['D,A & Impairment'] ?? plRows['Depreciation and Amortization']);
    const intRaw     = takePL(plRows['Interest'] ?? plRows['Finance Costs'] ?? plRows['Finance costs']);
    const otherIncRaw= takePL(plRows['Other Income'] ?? plRows['Other income']);
    const patRaw     = takePL(plRows['Net Profit'] ?? plRows['Profit after tax'] ?? plRows['PAT']);
    const opmRaw     = takePL(plRows['OPM'] ?? plRows['OPM %'] ?? plRows['EBITDA Margin %']);
    const epsRaw     = takePL(plRows['EPS in Rs'] ?? plRows['EPS (in Rs)'] ?? plRows['EPS']);

    // Balance Sheet rows
    // Screener BS: Equity Capital (not "Share Capital"), Reserves, Borrowings,
    // Other Liabilities, Total Liabilities, Fixed Assets, CWIP, Investments,
    // Other Assets (aggregated — no separate debtors/inventory/cash on consolidated view),
    // Total Assets
    const scRaw   = take(bsRows['Equity Capital'] ?? bsRows['Share Capital'] ?? bsRows['Equity Share Capital']);
    const resRaw  = take(bsRows['Reserves'] ?? bsRows['Reserves and Surplus'] ?? bsRows['Other Equity']);
    const borrRaw = take(bsRows['Borrowings'] ?? bsRows['Long Term Borrowings'] ?? bsRows['Total Debt']);
    const totLiabRaw = take(bsRows['Total Liabilities'] ?? bsRows['Total Equity and Liabilities']);
    const faRaw   = take(bsRows['Fixed Assets'] ?? bsRows['Net Fixed Assets'] ?? bsRows['Property, Plant and Equipment']);
    const cwipRaw = take(bsRows['CWIP'] ?? bsRows['Capital Work in Progress']);
    const invRaw  = take(bsRows['Investments'] ?? bsRows['Non-Current Investments']);
    // Debtors/inventory/cash: often not available separately on Screener consolidated BS
    const debtorRaw = take(bsRows['Trade Receivables'] ?? bsRows['Debtors'] ?? bsRows['Receivables'] ?? bsRows['Sundry Debtors']);
    const inventRaw = take(bsRows['Inventory'] ?? bsRows['Inventories']);
    const cashRaw   = take(bsRows['Cash Equivalents'] ?? bsRows['Cash and Cash Equivalents'] ?? bsRows['Cash & Equivalents']);
    const totAssetRaw = take(bsRows['Total Assets'] ?? bsRows['Total Equity and Liabilities']);

    // Cash Flow rows — Screener labels use "Activity" not "Activities"
    const cfoRaw  = take(cfRows['Cash from Operating Activity'] ?? cfRows['Cash from Operations'] ?? cfRows['Net Cash from Operating Activities']);
    const cfiRaw  = take(cfRows['Cash from Investing Activity'] ?? cfRows['Cash from Investing'] ?? cfRows['Net Cash from Investing Activities']);
    const cffRaw  = take(cfRows['Cash from Financing Activity'] ?? cfRows['Cash from Financing'] ?? cfRows['Net Cash from Financing Activities']);
    // CapEx: Screener provides FCF directly; use CFI as CapEx proxy when no dedicated row
    const capexDirectRaw = take(cfRows['Purchase of Fixed Assets'] ?? cfRows['Capital Expenditure'] ?? cfRows['Additions to Fixed Assets']);
    const capexRaw = capexDirectRaw.map((v, i) => {
      if (v != null) return Math.abs(v);
      const cfi = safe(cfiRaw, i);
      return cfi != null ? Math.abs(Math.min(cfi, 0)) : null;
    });
    // Prefer Screener's own FCF row if available; otherwise compute
    const screenerFCFRaw = take(cfRows['Free Cash Flow']);
    const fcfRaw = screenerFCFRaw.map((v, i) => {
      if (v != null) return v;   // use Screener's value
      const cfo = safe(cfoRaw, i); const cx = safe(capexRaw, i);
      if (cfo == null) return null;
      return cx != null ? cfo - cx : cfo;
    });

    // Equity
    const equityRaw = scRaw.map((v, i) => {
      const r = safe(resRaw, i); const s = v;
      if (s == null && r == null) return null;
      return (s ?? 0) + (r ?? 0);
    });

    // ── 4. Derived metrics ───────────────────────────────────────────────────
    const cashConversionRatio = patRaw.map((v, i) => div(safe(cfoRaw, i), v));
    const accrualRatio = patRaw.map((v, i) => {
      const cfo = safe(cfoRaw, i);
      if (v == null || cfo == null) return null;
      const ta0 = safe(totAssetRaw, i > 0 ? i - 1 : i);
      const ta1 = safe(totAssetRaw, i);
      const avgTA = avg(ta0, ta1) ?? ta1;
      return avgTA && avgTA !== 0 ? (v - cfo) / Math.abs(avgTA) : null;
    });
    // Working capital days — sourced from Screener's pre-computed Ratios section
    // (more reliable than deriving from BS since consolidated BS often aggregates debtors/inventory)
    const takeRatRow = (label: string): (number|null)[] => {
      const raw = ratRows[label];
      if (!raw) return new Array(totalCount).fill(null);
      // Ratios section has no TTM — take the last validCount annual entries, then append null for TTM
      const annual = raw.slice(-validCount).map(v => {
        const n = v != null ? parseFloat(String(v)) : NaN;
        return isNaN(n) ? null : n;
      });
      return hasTTM ? [...annual, null] : annual;
    };
    const receivablesDays     = takeRatRow('Debtor Days');
    const inventoryDays       = takeRatRow('Inventory Days');
    const daysPayable         = takeRatRow('Days Payable');
    const cashConversionCycle = takeRatRow('Cash Conversion Cycle');
    const debtToEquity = borrRaw.map((v, i) => div(v, safe(equityRaw, i)));
    const fcfMargin = fcfRaw.map((v, i) => {
      const s = safe(salesRaw, i);
      return v != null && s && s !== 0 ? (v / s) * 100 : null;
    });
    const latestFCF = fcfRaw[fcfRaw.length - 1] ?? null;
    const fcfYield = (latestFCF != null && currentMarketCap != null && currentMarketCap > 0)
      ? (latestFCF / currentMarketCap) * 100 : null;
    const otherIncomeAsPctPAT = patRaw.map((v, i) => {
      const oi = safe(otherIncRaw, i);
      return oi != null && v && v !== 0 ? (oi / Math.abs(v)) * 100 : null;
    });
    const revenueGrowthYoY = salesRaw.map((v, i) => i === 0 ? null : pctChange(safe(salesRaw, i-1), v));
    const patGrowthYoY     = patRaw.map((v, i)   => i === 0 ? null : pctChange(safe(patRaw, i-1),   v));
    const cfoGrowthYoY     = cfoRaw.map((v, i)   => i === 0 ? null : pctChange(safe(cfoRaw, i-1),   v));

    // ── 5. Beneish M-Score ──────────────────────────────────────────────────
    // Compute on the most recent consecutive pair (last and second-to-last years)
    const n = validCount;
    let bScore: number|null = null;
    let bVerdict: ForensicReport['beneish']['verdict'] = 'insufficient-data';
    let dsri:number|null=null, gmi:number|null=null, aqi:number|null=null, sgi:number|null=null;
    let depi:number|null=null, sgai:number|null=null, tata:number|null=null, lvgi:number|null=null;

    if (n >= 2) {
      const t  = n - 1;  // latest year index
      const t1 = n - 2;  // previous year index

      const s0  = safe(salesRaw, t1),  s1  = safe(salesRaw, t);
      const ni0 = safe(patRaw, t1),    ni1 = safe(patRaw, t);
      const dr0 = safe(debtorRaw, t1), dr1 = safe(debtorRaw, t);
      const fa0 = safe(faRaw, t1),     fa1 = safe(faRaw, t);
      const dep0= safe(deprRaw, t1),   dep1= safe(deprRaw, t);
      const ta0 = safe(totAssetRaw, t1),ta1= safe(totAssetRaw, t);
      const borr0=safe(borrRaw, t1),   borr1=safe(borrRaw, t);
      const cfo1 = safe(cfoRaw, t);
      const inv0  = safe(invRaw, t1),  inv1 = safe(invRaw, t);
      const cwip0 = safe(cwipRaw,t1),  cwip1= safe(cwipRaw, t);
      const opm0  = safe(opmRaw, t1),  opm1 = safe(opmRaw, t);

      // DSRI = (DR_t/Sales_t) / (DR_{t-1}/Sales_{t-1})
      if (dr0 != null && dr1 != null && s0 && s0 !== 0 && s1 && s1 !== 0)
        dsri = (dr1 / s1) / (dr0 / s0);

      // GMI = GrossMargin_{t-1} / GrossMargin_t  — using OPM as gross margin proxy
      if (opm0 != null && opm1 != null && opm1 !== 0)
        gmi = opm0 / opm1;

      // AQI = [1 - (FA_t + InvestmentAssets_t) / TA_t] / [1 - (FA_{t-1} + InvestmentAssets_{t-1}) / TA_{t-1}]
      // We use PPE+CWIP+Investments as "hard" assets; rest is soft/intangibles/other
      const hardAssets1 = (fa1 ?? 0) + (cwip1 ?? 0) + (inv1 ?? 0);
      const hardAssets0 = (fa0 ?? 0) + (cwip0 ?? 0) + (inv0 ?? 0);
      if (ta0 && ta0 !== 0 && ta1 && ta1 !== 0) {
        const aqi1 = 1 - hardAssets1 / ta1;
        const aqi0 = 1 - hardAssets0 / ta0;
        if (aqi0 !== 0) aqi = aqi1 / aqi0;
      }

      // SGI = Sales_t / Sales_{t-1}
      if (s0 && s0 !== 0 && s1 != null) sgi = s1 / s0;

      // DEPI = (Dep_{t-1}/(Dep_{t-1}+FA_{t-1})) / (Dep_t/(Dep_t+FA_t))
      if (dep0 != null && dep1 != null && fa0 != null && fa1 != null) {
        const d0 = dep0 + fa0, d1 = dep1 + fa1;
        if (d0 !== 0 && d1 !== 0) depi = (dep0 / d0) / (dep1 / d1);
      }

      // SGAI: not reliably available for Indian companies — leave null

      // TATA = (NetIncome_t - CFO_t) / TotalAssets_t
      if (ni1 != null && cfo1 != null && ta1 && ta1 !== 0)
        tata = (ni1 - cfo1) / ta1;

      // LVGI = (Borrowings_t / TA_t) / (Borrowings_{t-1} / TA_{t-1})
      if (borr0 != null && borr1 != null && ta0 && ta0 !== 0 && ta1 && ta1 !== 0)
        lvgi = (borr1 / ta1) / (borr0 / ta0);

      // M-Score (SGAI term excluded — treat as 0 contribution)
      const factorsAvailable = [dsri, gmi, aqi, sgi, depi, tata, lvgi].filter(v => v != null).length;
      if (factorsAvailable >= 5) {
        bScore = -4.84
          + 0.920 * (dsri ?? 1)
          + 0.528 * (gmi  ?? 1)
          + 0.404 * (aqi  ?? 1)
          + 0.892 * (sgi  ?? 1)
          + 0.115 * (depi ?? 1)
          - 0.172 * (sgai ?? 0)   // 0 if unavailable
          + 4.679 * (tata ?? 0)
          - 0.327 * (lvgi ?? 1);
        bVerdict = bScore > -1.78 ? 'manipulator' : bScore > -2.22 ? 'gray' : 'clean';
      }
    }

    // ── 6. Red flag analysis ─────────────────────────────────────────────────
    const flags: ForensicReport['redFlags'] = [];
    const lastI = validCount - 1;

    // (a) Cash conversion below 0.8 in any of last 3 years
    const ccr3 = cashConversionRatio.slice(-3).filter(v => v != null) as number[];
    const lowCCR = ccr3.filter(v => v < 0.8);
    if (lowCCR.length >= 2)
      flags.push({ category:'Cash Quality', severity:'high', flag:'Low Cash Conversion', detail:`CFO/PAT below 80% in ${lowCCR.length} of the last 3 years — profits may not be translating into real cash.` });
    else if (lowCCR.length === 1)
      flags.push({ category:'Cash Quality', severity:'medium', flag:'Below-Threshold Cash Conversion', detail:'CFO/PAT dipped below 80% in 1 of the last 3 years — watch for trend.' });

    // (b) Receivables growing faster than revenue
    const recDaysOld = receivablesDays[lastI - 1], recDaysNew = receivablesDays[lastI];
    if (recDaysOld != null && recDaysNew != null && recDaysNew > recDaysOld * 1.15)
      flags.push({ category:'Working Capital', severity:'high', flag:'Receivables Days Expanding', detail:`Receivables days rose from ${recDaysOld.toFixed(0)} to ${recDaysNew.toFixed(0)} — collections slowing or channel stuffing risk.` });
    else if (recDaysOld != null && recDaysNew != null && recDaysNew > recDaysOld * 1.05)
      flags.push({ category:'Working Capital', severity:'medium', flag:'Receivables Days Creeping Up', detail:`Receivables days up from ${recDaysOld.toFixed(0)} to ${recDaysNew.toFixed(0)}.` });

    // (c) Inventory days expanding
    const invDaysOld = inventoryDays[lastI - 1], invDaysNew = inventoryDays[lastI];
    if (invDaysOld != null && invDaysNew != null && invDaysNew > invDaysOld * 1.15)
      flags.push({ category:'Working Capital', severity:'medium', flag:'Inventory Days Expanding', detail:`Inventory days rose from ${invDaysOld.toFixed(0)} to ${invDaysNew.toFixed(0)} — possible demand slowdown or overstocking.` });

    // (d) High other income as % of PAT
    const oiPct = otherIncomeAsPctPAT[lastI];
    if (oiPct != null && oiPct > 30)
      flags.push({ category:'Earnings Quality', severity:'high', flag:'High Other Income', detail:`Other income = ${oiPct.toFixed(1)}% of PAT — core operating earnings may be weaker than they appear.` });
    else if (oiPct != null && oiPct > 15)
      flags.push({ category:'Earnings Quality', severity:'medium', flag:'Elevated Other Income', detail:`Other income = ${oiPct.toFixed(1)}% of PAT.` });

    // (e) Consecutive negative FCF
    const fcf3 = fcfRaw.slice(-3);
    const negFCF = fcf3.filter(v => v != null && v < 0);
    if (negFCF.length >= 2)
      flags.push({ category:'Cash Flow', severity:'high', flag:'Negative Free Cash Flow', detail:`FCF has been negative in ${negFCF.length} of the last 3 years — company is consuming cash, relying on debt or equity to fund operations.` });

    // (f) Beneish score flag
    if (bScore != null && bScore > -1.78)
      flags.push({ category:'Beneish M-Score', severity:'high', flag:'Potential Earnings Manipulation', detail:`M-Score = ${bScore.toFixed(2)} (threshold > -1.78). Statistical model suggests high probability of earnings manipulation.` });
    else if (bScore != null && bScore > -2.22)
      flags.push({ category:'Beneish M-Score', severity:'medium', flag:'Gray Zone M-Score', detail:`M-Score = ${bScore.toFixed(2)} — in the inconclusive zone. Deeper review recommended.` });

    // (g) Debt-to-equity > 2
    const de = debtToEquity[lastI];
    if (de != null && de > 2)
      flags.push({ category:'Leverage', severity:'high', flag:'High Debt-to-Equity', detail:`D/E ratio = ${de.toFixed(1)}× — significant financial leverage increases risk in a downturn.` });
    else if (de != null && de > 1)
      flags.push({ category:'Leverage', severity:'medium', flag:'Elevated Leverage', detail:`D/E ratio = ${de.toFixed(1)}×.` });

    // (h) Revenue growth vs CFO growth divergence (both latest year)
    const revGr = revenueGrowthYoY[lastI], cfoGr = cfoGrowthYoY[lastI];
    if (revGr != null && cfoGr != null && revGr > 0.05 && cfoGr < -0.10)
      flags.push({ category:'Earnings Quality', severity:'high', flag:'Revenue Grows, CFO Falls', detail:`Revenue grew ${(revGr*100).toFixed(1)}% but operating cash flow fell ${(cfoGr*100).toFixed(1)}% — divergence is a classic manipulation signal.` });

    // Sort: high first
    flags.sort((a, b) => ({ high:0, medium:1, low:2 }[a.severity] - { high:0, medium:1, low:2 }[b.severity]));

    const report: ForensicReport = {
      ticker: key, companyName, status: 'ok', years,
      financials: { sales:salesRaw, ebitda:ebitdaRaw, depreciation:deprRaw, interest:intRaw, otherIncome:otherIncRaw, pat:patRaw, opm:opmRaw, eps:epsRaw },
      balanceSheet: { shareCapital:scRaw, reserves:resRaw, equity:equityRaw, borrowings:borrRaw, totalLiabilities:totLiabRaw, fixedAssets:faRaw, cwip:cwipRaw, investments:invRaw, debtors:debtorRaw, inventory:inventRaw, cash:cashRaw, totalAssets:totAssetRaw },
      cashFlows: { cfo:cfoRaw, cfi:cfiRaw, cff:cffRaw, capex:capexRaw, fcf:fcfRaw },
      metrics: { cashConversionRatio, accrualRatio, receivablesDays, inventoryDays, daysPayable, cashConversionCycle, debtToEquity, fcfMargin, fcfYield, otherIncomeAsPctPAT, revenueGrowthYoY, patGrowthYoY, cfoGrowthYoY },
      beneish: { score:bScore, verdict:bVerdict, factors:{ dsri,gmi,aqi,sgi,depi,sgai,tata,lvgi } },
      redFlags: flags,
      currentMarketCap,
    };
    forensicCache[key] = { data: report, ts: Date.now() };
    return report;
  } catch (err: any) {
    console.error(`[forensic] Error for ${key}: ${err.message}`);
    return empty(`Failed to fetch forensic data: ${err.message}`);
  }
}

// ─── Analyst Forecasts (Yahoo Finance) ──────────────────────────────────────
export interface AnalystForecast {
  ticker: string;
  targetMean: number | null;
  targetHigh: number | null;
  targetLow: number | null;
  targetMedian: number | null;
  numberOfAnalysts: number | null;
  recommendationMean: number | null; // 1=Strong Buy, 5=Strong Sell
  recommendationKey: string | null;  // 'buy' | 'hold' | 'sell' | 'strong_buy' | 'underperform' | etc.
  currency: string | null;
  asOf: string | null;
  // Recommendation trend (period buckets like '0m','-1m','-2m','-3m')
  trend: Array<{ period: string; strongBuy: number; buy: number; hold: number; sell: number; strongSell: number }>;
}

const analystCache: Record<string, { data: AnalystForecast; ts: number }> = {};
const ANALYST_TTL = 6 * 60 * 60 * 1000; // 6h

export async function getAnalystForecast(yahooTicker: string): Promise<AnalystForecast> {
  const key = yahooTicker.toUpperCase();
  const cached = analystCache[key];
  if (cached && Date.now() - cached.ts < ANALYST_TTL) return cached.data;

  const empty: AnalystForecast = {
    ticker: key, targetMean: null, targetHigh: null, targetLow: null, targetMedian: null,
    numberOfAnalysts: null, recommendationMean: null, recommendationKey: null,
    currency: null, asOf: null, trend: [],
  };

  try {
    const result: any = await withTimeout(
      yahooFinance.quoteSummary(key, {
        modules: ['financialData', 'recommendationTrend', 'price'] as any,
      }, { validateResult: false } as any),
      15000,
      `analystForecast(${key})`
    );
    if (!result) return empty;

    const fd = result.financialData || {};
    const rt = result.recommendationTrend?.trend || [];
    const pr = result.price || {};

    // Normalize GBp (London pence) → GBP so analyst targets render as £, not pence values.
    let rawCcy: string = pr.currency || fd.financialCurrency || '';
    const isGbpPence = /^GBP?[xX]$|^GBp$/.test(rawCcy);
    const px = (v: any) => (typeof v === 'number' ? (isGbpPence ? v / 100 : v) : null);
    const normCcy = isGbpPence ? 'GBP' : (rawCcy || null);

    const data: AnalystForecast = {
      ticker: key,
      targetMean: px(fd.targetMeanPrice),
      targetHigh: px(fd.targetHighPrice),
      targetLow: px(fd.targetLowPrice),
      targetMedian: px(fd.targetMedianPrice),
      numberOfAnalysts: typeof fd.numberOfAnalystOpinions === 'number' ? fd.numberOfAnalystOpinions : null,
      recommendationMean: typeof fd.recommendationMean === 'number' ? fd.recommendationMean : null,
      recommendationKey: typeof fd.recommendationKey === 'string' ? fd.recommendationKey : null,
      currency: normCcy,
      asOf: new Date().toISOString(),
      trend: Array.isArray(rt) ? rt.slice(0, 4).map((t: any) => ({
        period: String(t.period ?? ''),
        strongBuy: Number(t.strongBuy ?? 0),
        buy: Number(t.buy ?? 0),
        hold: Number(t.hold ?? 0),
        sell: Number(t.sell ?? 0),
        strongSell: Number(t.strongSell ?? 0),
      })) : [],
    };
    analystCache[key] = { data, ts: Date.now() };
    return data;
  } catch (err: any) {
    console.log(`[analyst] Error for ${key}: ${err.message}`);
    return empty;
  }
}
