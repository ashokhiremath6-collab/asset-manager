import { assetDateToIso } from "@shared/asset-date";
import { completedAmfiSnapshot, fetchCompletedAmfiHistory } from "./amfi-completed-nav";

const MF_API_BASE = "https://api.mfapi.in/mf";
const GROWW_SEARCH_API = "https://groww.in/v1/api/search/v1/entity";
const GROWW_SCHEME_API = "https://groww.in/v1/api/data/mf/web/v4/scheme/search";

// === AMFI DIRECT ENDPOINTS ===
// NAVAll.txt: semicolon-delimited, current-day NAV for all open-ended schemes
// Scheme master: CSV with full catalog (AMC, category, ISIN, launch date)
const AMFI_NAV_ALL_URL = "https://portal.amfiindia.com/spages/NAVAll.txt";
const AMFI_SCHEME_MASTER_URL = "https://portal.amfiindia.com/DownloadSchemeData_Po.aspx?mf=0";
const AMFI_MASTER_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hr — catalog changes rarely

const growwCache = new Map<string, { data: GrowwFundDetails; ts: number }>();
const GROWW_CACHE_TTL = 60 * 60 * 1000;

export interface GrowwFundDetails {
  fundManager: string | null;
  aum: number | null;
  expenseRatio: number | null;
  exitLoad: string | null;
  category: string | null;
  subCategory: string | null;
  fundHouse: string | null;
  benchmark: string | null;
  launchDate: string | null;
  growwRating: number | null;
  searchId: string | null;
  schemeCode: string | null;
  categoryRank1y: number | null;
  categoryRank3y: number | null;
  categoryRank5y: number | null;
  categoryAvgReturn1y: number | null;
  categoryAvgReturn3y: number | null;
  categoryAvgReturn5y: number | null;
  fundReturn1y: number | null;
  fundReturn3y: number | null;
  fundReturn5y: number | null;
  analysisPros: string[];
  analysisCons: string[];
  ytm: number | null;
  modifiedDuration: number | null;
  averageMaturity: number | null;
  managerSince: string | null;
  coManagers: string[] | null;
}

export async function growwFetch(url: string): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    return res.json();
  } catch (err: any) {
    clearTimeout(timeout);
    if (err.name === "AbortError") {
      console.warn(`[groww] Request timed out: ${url.substring(0, 80)}...`);
    }
    return null;
  }
}

export async function fetchGrowwFundDetails(schemeName: string, schemeCode?: string): Promise<GrowwFundDetails | null> {
  const cacheKey = schemeCode || schemeName;
  const cached = growwCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < GROWW_CACHE_TTL && cached.data.analysisPros !== undefined) return cached.data;

  try {
    let searchId: string | null = null;

    const searchQuery = schemeName
      .replace(/\s*-\s*(Direct|Regular)\s*(Plan)?\s*/i, " Direct ")
      .replace(/\s*-?\s*(Growth|IDCW|Dividend)\s*$/i, "")
      .trim();

    const isEtf = /\bETF\b/i.test(schemeName);

    const entityTypes = isEtf ? ["etf", "scheme"] : ["scheme", "etf"];

    for (const entityType of entityTypes) {
      const searchRes = await growwFetch(
        `${GROWW_SEARCH_API}?app=false&entity_type=${entityType}&page=0&q=${encodeURIComponent(searchQuery)}&size=5`
      );

      if (searchRes?.content?.length > 0) {
        const results = searchRes.content;
        if (schemeCode) {
          const exact = results.find((r: any) => r.scheme_code === schemeCode);
          searchId = exact?.search_id || results[0]?.search_id;
        } else {
          searchId = results[0]?.search_id;
        }
        if (searchId) break;
      }
    }

    if (!searchId) return null;

    let detailRes = await growwFetch(`${GROWW_SCHEME_API}/${searchId}`);

    if (!detailRes && isEtf) {
      const baseName = schemeName
        .replace(/\bETF\b/gi, "")
        .replace(/\s*-\s*(Direct|Regular)\s*(Plan)?\s*/i, "")
        .replace(/\s*-?\s*(Growth|IDCW|Dividend)\s*$/i, "")
        .replace(/\s+/g, " ").trim();

      const FUND_HOUSE_PREFIXES = [
        "Mirae Asset", "ICICI Prudential", "HDFC", "SBI", "Axis", "Kotak",
        "Nippon India", "UTI", "DSP", "Aditya Birla Sun Life", "Tata",
        "Motilal Oswal", "Edelweiss", "Invesco India", "Franklin Templeton",
        "PGIM India", "Canara Robeco", "Groww", "Bandhan", "Quant",
      ];
      const indexName = FUND_HOUSE_PREFIXES.reduce(
        (name, prefix) => name.replace(new RegExp("^" + prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i"), ""),
        baseName
      ).replace(/^Nifty\s+/i, "Nifty ").trim();

      const thematicName = indexName
        .replace(/^Nifty\s+/i, "")
        .replace(/\b(Index|Total Return)\b/gi, "")
        .replace(/\s+/g, " ").trim();

      const etfFallbackQueries = [
        baseName + " FOF Direct Growth",
        baseName + " Index Fund Direct Growth",
        baseName + " Fund Direct Growth",
        indexName + " Fund Direct Growth",
        indexName + " Index Fund Direct Growth",
        indexName + " Direct Growth",
        thematicName + " Opportunities Fund Direct Growth",
        thematicName + " Fund Direct Growth",
      ];

      const thematicLower = thematicName.toLowerCase();

      for (const fallbackQuery of etfFallbackQueries) {
        const fallbackSearch = await growwFetch(
          `${GROWW_SEARCH_API}?app=false&entity_type=scheme&page=0&q=${encodeURIComponent(fallbackQuery)}&size=10`
        );
        if (fallbackSearch?.content?.length > 0) {
          const thematicSlug = thematicLower.replace(/\s+/g, "-");
          const relevantResults = fallbackSearch.content.filter((r: any) =>
            r.search_id?.toLowerCase().includes(thematicSlug)
          );
          if (relevantResults.length === 0) continue;

          for (const result of relevantResults) {
            const fallbackId = result?.search_id;
            if (fallbackId) {
              const fallbackDetail = await growwFetch(`${GROWW_SCHEME_API}/${fallbackId}`);
              if (fallbackDetail && Array.isArray(fallbackDetail.holdings) && fallbackDetail.holdings.length > 1) {
                detailRes = fallbackDetail;
                searchId = fallbackId;
                break;
              }
            }
          }
          if (detailRes) break;
        }
      }

      if (!detailRes) {
        const thematicSlug = thematicLower.replace(/\s+/g, "-");
        for (const fallbackQuery of etfFallbackQueries.slice(0, 3)) {
          const fallbackSearch = await growwFetch(
            `${GROWW_SEARCH_API}?app=false&entity_type=scheme&page=0&q=${encodeURIComponent(fallbackQuery)}&size=5`
          );
          if (fallbackSearch?.content?.length > 0) {
            const match = fallbackSearch.content.find((r: any) =>
              r.search_id?.toLowerCase().includes(thematicSlug)
            );
            if (match?.search_id) {
              const fallbackDetail = await growwFetch(`${GROWW_SCHEME_API}/${match.search_id}`);
              if (fallbackDetail) {
                detailRes = fallbackDetail;
                searchId = match.search_id;
                break;
              }
            }
          }
        }
      }
    }

    if (!detailRes) return null;

    let categoryRank1y: number | null = null;
    let categoryRank3y: number | null = null;
    let categoryRank5y: number | null = null;
    let categoryAvgReturn1y: number | null = null;
    let categoryAvgReturn3y: number | null = null;
    let categoryAvgReturn5y: number | null = null;
    let fundReturn1y: number | null = null;
    let fundReturn3y: number | null = null;
    let fundReturn5y: number | null = null;

    if (Array.isArray(detailRes.stats)) {
      for (const stat of detailRes.stats) {
        if (stat.type === "RANK_WITHIN_CATEGORY") {
          categoryRank1y = stat.stat_1y ?? null;
          categoryRank3y = stat.stat_3y ?? null;
          categoryRank5y = stat.stat_5y ?? null;
        } else if (stat.type === "CATEGORY_AVG_RETURN") {
          categoryAvgReturn1y = stat.stat_1y != null ? Math.round(stat.stat_1y * 100) / 100 : null;
          categoryAvgReturn3y = stat.stat_3y != null ? Math.round(stat.stat_3y * 100) / 100 : null;
          categoryAvgReturn5y = stat.stat_5y != null ? Math.round(stat.stat_5y * 100) / 100 : null;
        } else if (stat.type === "FUND_RETURN") {
          fundReturn1y = stat.stat_1y ?? null;
          fundReturn3y = stat.stat_3y ?? null;
          fundReturn5y = stat.stat_5y ?? null;
        }
      }
    }

    const analysisPros: string[] = [];
    const analysisCons: string[] = [];
    if (Array.isArray(detailRes.analysis)) {
      for (const a of detailRes.analysis) {
        if (a.analysis_type === "PROS" && a.analysis_desc) analysisPros.push(a.analysis_desc);
        if (a.analysis_type === "CONS" && a.analysis_desc) analysisCons.push(a.analysis_desc);
      }
    }

    let ytm: number | null = null;
    let modifiedDuration: number | null = null;
    let averageMaturity: number | null = null;
    if (detailRes.ytm != null) ytm = parseFloat(detailRes.ytm) || null;
    if (detailRes.yield_to_maturity != null) ytm = parseFloat(detailRes.yield_to_maturity) || null;
    if (detailRes.modified_duration != null) modifiedDuration = parseFloat(detailRes.modified_duration) || null;
    if (detailRes.macaulay_duration != null && !modifiedDuration) modifiedDuration = parseFloat(detailRes.macaulay_duration) || null;
    if (detailRes.average_maturity != null) averageMaturity = parseFloat(detailRes.average_maturity) || null;
    if (detailRes.avg_maturity != null) averageMaturity = parseFloat(detailRes.avg_maturity) || null;

    if (Array.isArray(detailRes.stats)) {
      for (const stat of detailRes.stats) {
        if (stat.type === "YTM" || stat.ytm != null) {
          ytm = ytm || parseFloat(stat.ytm || stat.value || stat.stat_1y) || null;
        }
        if (stat.type === "MODIFIED_DURATION" || stat.modified_duration != null) {
          modifiedDuration = modifiedDuration || parseFloat(stat.modified_duration || stat.value || stat.stat_1y) || null;
        }
        if (stat.type === "AVERAGE_MATURITY" || stat.average_maturity != null) {
          averageMaturity = averageMaturity || parseFloat(stat.average_maturity || stat.value || stat.stat_1y) || null;
        }
      }
    }

    // Parse manager since date and co-managers
    let managerSince: string | null = null;
    let coManagers: string[] | null = null;
    if (detailRes.fund_manager_since) managerSince = String(detailRes.fund_manager_since);
    else if (detailRes.managing_since) managerSince = String(detailRes.managing_since);
    // Check fund_managers array (some schemes return multiple managers)
    if (Array.isArray(detailRes.fund_managers) && detailRes.fund_managers.length > 0) {
      const allManagers = detailRes.fund_managers
        .map((m: any) => (m.name || m.manager_name || m.fund_manager || "").trim())
        .filter(Boolean);
      if (!managerSince && detailRes.fund_managers[0]?.managing_since) {
        managerSince = String(detailRes.fund_managers[0].managing_since);
      }
      if (allManagers.length > 1) coManagers = allManagers.slice(1);
    }

    const details: GrowwFundDetails = {
      fundManager: detailRes.fund_manager || null,
      aum: detailRes.aum ? Math.round(detailRes.aum * 100) / 100 : null,
      expenseRatio: detailRes.expense_ratio ? parseFloat(detailRes.expense_ratio) : null,
      exitLoad: detailRes.exit_load || null,
      category: detailRes.category || null,
      subCategory: detailRes.sub_category || null,
      fundHouse: detailRes.fund_house || null,
      benchmark: detailRes.benchmark_name || detailRes.benchmark || null,
      launchDate: detailRes.launch_date || null,
      growwRating: detailRes.groww_rating || null,
      searchId: searchId,
      schemeCode: detailRes.scheme_code || schemeCode || null,
      categoryRank1y,
      categoryRank3y,
      categoryRank5y,
      categoryAvgReturn1y,
      categoryAvgReturn3y,
      categoryAvgReturn5y,
      fundReturn1y,
      fundReturn3y,
      fundReturn5y,
      analysisPros,
      analysisCons,
      ytm,
      modifiedDuration,
      averageMaturity,
      managerSince,
      coManagers,
    };

    growwCache.set(cacheKey, { data: details, ts: Date.now() });
    return details;
  } catch (err) {
    console.error("Groww fund details fetch error:", err);
    return null;
  }
}

export interface MfHolding {
  companyName: string;
  sector: string | null;
  instrument: string;
  corpusPct: number;
  marketValueCr: number | null;
  stockSearchId: string | null;
  isin?: string | null;
  ticker?: string | null;
}

export interface MfHoldingsResult {
  holdings: MfHolding[];
  portfolioDate: string | null;
  totalHoldings: number;
  equityPct: number;
  debtPct: number;
  otherPct: number;
  topSectors: { sector: string; pct: number }[];
}

const holdingsCache = new Map<string, { data: MfHoldingsResult; ts: number }>();
const HOLDINGS_CACHE_TTL = 6 * 60 * 60 * 1000;

/** Read existing provider evidence only. Health reviews never trigger external requests. */
export function getCachedMfHoldingsForSchemeCode(schemeCode: string): MfHoldingsResult | null {
  const searchId = growwCache.get(schemeCode)?.data.searchId;
  return searchId ? holdingsCache.get(searchId)?.data ?? null : null;
}

export async function fetchMfHoldings(searchId: string): Promise<MfHoldingsResult | null> {
  const cached = holdingsCache.get(searchId);
  if (cached && Date.now() - cached.ts < HOLDINGS_CACHE_TTL) return cached.data;

  try {
    const detailRes = await growwFetch(`${GROWW_SCHEME_API}/${searchId}`);
    if (!detailRes || !Array.isArray(detailRes.holdings)) return null;

    const raw = detailRes.holdings;
    const portfolioDate = raw[0]?.portfolio_date || null;

    let equityVal = 0, debtVal = 0, otherVal = 0;
    const sectorMap = new Map<string, number>();

    const holdings: MfHolding[] = raw.map((h: any) => {
      const pct = h.corpus_per || 0;
      const instrument = h.instrument_name || h.nature_name || "Other";
      const sector = h.sector_name || null;

      if (instrument === "Equity" || h.nature_name === "EQ") equityVal += pct;
      else if (instrument === "Debt" || h.nature_name === "DB" || h.nature_name === "NCD") debtVal += pct;
      else otherVal += pct;

      if (sector && (instrument === "Equity" || h.nature_name === "EQ")) {
        sectorMap.set(sector, (sectorMap.get(sector) || 0) + pct);
      }

      return {
        companyName: h.company_name || "Unknown",
        sector,
        instrument,
        corpusPct: Math.round(pct * 100) / 100,
        marketValueCr: h.market_value ? Math.round(h.market_value * 100) / 100 : null,
        stockSearchId: h.stock_search_id || null,
        isin: h.isin || h.isin_code || null,
        ticker: h.ticker || null,
      };
    });

    holdings.sort((a, b) => b.corpusPct - a.corpusPct);

    const topSectors = Array.from(sectorMap.entries())
      .map(([sector, pct]) => ({ sector, pct: Math.round(pct * 100) / 100 }))
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 10);

    const result: MfHoldingsResult = {
      holdings,
      portfolioDate: portfolioDate ? new Date(portfolioDate).toISOString().split("T")[0] : null,
      totalHoldings: holdings.length,
      equityPct: Math.round(equityVal * 100) / 100,
      debtPct: Math.round(debtVal * 100) / 100,
      otherPct: Math.round(otherVal * 100) / 100,
      topSectors,
    };

    holdingsCache.set(searchId, { data: result, ts: Date.now() });
    return result;
  } catch (err) {
    console.error("MF holdings fetch error:", err);
    return null;
  }
}

export interface MarketTopFund {
  searchId: string;
  name: string;
  category: string;
  subCategory: string;
  fundHouse: string;
  return1y: number | null;
  return3y: number | null;
  categoryRank1y: number | null;
  growwRating: number | null;
  aum: number | null;
  schemeCode: string | null;
}

let marketTopFundsCache: { data: MarketTopFund[]; ts: number } | null = null;
const MARKET_TOP_CACHE_TTL = 6 * 60 * 60 * 1000;

const TOP_FUND_SLUGS = [
  "nippon-india-large-cap-fund-direct-growth",
  "mirae-asset-large-cap-fund-direct-growth",
  "tata-large-cap-fund-direct-growth",
  "sbi-small-midcap-fund-direct-growth",
  "nippon-india-small-cap-fund-direct-growth",
  "quant-small-cap-fund-direct-plan-growth",
  "axis-small-cap-fund-direct-growth",
  "hdfc-small-cap-fund-direct-growth",
  "canara-robeco-small-cap-fund-direct-growth",
  "franklin-india-small-cap-fund-direct-growth",
  "bandhan-small-cap-fund-direct-growth",
  "hsbc-small-cap-fund-direct-growth",
  "edelweiss-small-cap-fund-direct-growth",
  "axis-midcap-fund-direct-growth",
  "motilal-oswal-most-focused-midcap-30-fund-direct-growth",
  "kotak-midcap-fund-direct-growth",
  "hdfc-mid-cap-fund-direct-growth",
  "quant-mid-cap-fund-direct-growth",
  "parag-parikh-long-term-value-fund-direct-growth",
  "hdfc-equity-fund-direct-growth",
  "quant-flexi-cap-fund-direct-growth",
  "sbi-flexicap-fund-direct-growth",
  "pgim-india-flexi-cap-fund-direct-growth",
  "icici-prudential-value-direct-growth",
  "sbi-contra-fund-direct-growth",
  "invesco-india-contra-fund-direct-growth",
  "icici-prudential-india-opportunities-fund-direct-growth",
  "hdfc-balanced-advantage-fund-direct-growth",
  "sbi-magnum-balanced-fund-direct-growth",
  "mirae-asset-large-midcap-fund-direct-growth",
  "icici-prudential-top-100-fund-direct-growth",
  "dsp-large-mid-cap-fund-direct-plan-growth",
  "motilal-oswal-large-and-midcap-fund-direct-growth",
  "nippon-india-multi-cap-fund-direct-growth",
  "hdfc-multi-cap-fund-direct-growth",
  "quant-elss-tax-saver-fund-direct-growth",
  "mirae-asset-elss-tax-saver-fund-direct-growth",
  "axis-elss-tax-saver-direct-plan-growth",
  "axis-focused-direct-plan-growth",
  "sbi-banking-financial-services-fund-direct-growth",
  "icici-prudential-technology-fund-direct-growth",
  "nippon-india-pharma-fund-direct-growth",
  "hdfc-dividend-yield-fund-direct-growth",
  "quant-quantamental-fund-direct-growth",
  "quant-multi-asset-allocation-fund-direct-growth",
  "nippon-india-nifty-50-value-20-index-fund-direct-growth",
];

async function fetchGrowwSchemeDetail(searchId: string): Promise<MarketTopFund | null> {
  try {
    const detail = await growwFetch(`${GROWW_SCHEME_API}/${searchId}`);
    if (!detail || !detail.scheme_name) return null;

    let return1y: number | null = null;
    let return3y: number | null = null;
    let categoryRank1y: number | null = null;

    if (Array.isArray(detail.stats)) {
      for (const stat of detail.stats) {
        if (stat.type === "FUND_RETURN") {
          return1y = stat.stat_1y ?? null;
          return3y = stat.stat_3y ?? null;
        } else if (stat.type === "RANK_WITHIN_CATEGORY") {
          categoryRank1y = stat.stat_1y ?? null;
        }
      }
    }

    return {
      searchId,
      name: detail.scheme_name,
      category: detail.category || "Equity",
      subCategory: detail.sub_category || "",
      fundHouse: detail.fund_house || "",
      return1y,
      return3y,
      categoryRank1y,
      growwRating: detail.groww_rating || null,
      aum: detail.aum ? Math.round(detail.aum * 100) / 100 : null,
      schemeCode: detail.scheme_code || null,
    };
  } catch {
    return null;
  }
}

export async function fetchMarketTopFunds(): Promise<MarketTopFund[]> {
  if (marketTopFundsCache && Date.now() - marketTopFundsCache.ts < MARKET_TOP_CACHE_TTL) {
    return marketTopFundsCache.data;
  }

  console.log(`[market-top-funds] Fetching ${TOP_FUND_SLUGS.length} funds via direct slugs...`);
  const allFunds: MarketTopFund[] = [];

  const BATCH_SIZE = 10;
  for (let i = 0; i < TOP_FUND_SLUGS.length; i += BATCH_SIZE) {
    const batch = TOP_FUND_SLUGS.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(slug => fetchGrowwSchemeDetail(slug))
    );
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) allFunds.push(r.value);
    }
  }

  const sorted = allFunds
    .filter(f => f.return1y != null)
    .sort((a, b) => (b.return1y || 0) - (a.return1y || 0))
    .slice(0, 25);

  marketTopFundsCache = { data: sorted, ts: Date.now() };
  console.log(`[market-top-funds] Fetched ${allFunds.length} funds, returning top ${sorted.length}`);
  return sorted;
}

interface NavEntry {
  date: string;
  nav: string;
}

interface MfApiResponse {
  meta: {
    fund_house: string;
    scheme_type: string;
    scheme_category: string;
    scheme_code: number;
    scheme_name: string;
  };
  data: NavEntry[];
  status: string;
}

interface MfSearchResult {
  schemeCode: number;
  schemeName: string;
  fundHouse?: string;
}

const navCache = new Map<string, { data: MfApiResponse; ts: number }>();
const NAV_CACHE_TTL = 4 * 60 * 60 * 1000;

const NIFTY_500_TRI_SCHEME = "147625";
let benchmarkCache: { data: BenchmarkReturns; ts: number } | null = null;
const BENCHMARK_CACHE_TTL = 4 * 60 * 60 * 1000; // 4 hours, matches NAV cache

// Pre-seed from DB so cold restarts don't lose prior results
export function seedBenchmarkCache(data: BenchmarkReturns): void {
  if (!benchmarkCache) benchmarkCache = { data, ts: Date.now() };
}
export function getCurrentBenchmarkData(): BenchmarkReturns | null {
  return benchmarkCache?.data ?? null;
}

export interface BenchmarkReturns {
  return6m: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  label: string;
}

// Warmup: load from DB then try fresh fetch (called at server startup, non-blocking)
export async function warmupBenchmarkCache(
  getFromDb: () => Promise<BenchmarkReturns | null>,
  saveToDb: (data: BenchmarkReturns) => Promise<void>
): Promise<void> {
  try {
    // 1. Seed from DB immediately so engine uses saved data without waiting
    const saved = await getFromDb();
    if (saved) seedBenchmarkCache(saved);
    // 2. Try fresh fetch in background (retries=0 = fail fast in 20s)
    const perf = await calculateMfPerformance(NIFTY_500_TRI_SCHEME, 0);
    if (perf && (perf.return1y != null || perf.return3y != null || perf.return5y != null)) {
      const fresh: BenchmarkReturns = {
        return6m: perf.return6m ?? null,
        return1y: perf.return1y ?? null,
        return3y: perf.return3y ?? null,
        return5y: perf.return5y ?? null,
        label: "Nifty 500 TRI",
      };
      benchmarkCache = { data: fresh, ts: Date.now() };
      await saveToDb(fresh);
      console.log("[mfapi] Benchmark warmup: fetched & saved Nifty 500 TRI returns");
    } else if (saved) {
      console.log("[mfapi] Benchmark warmup: mfapi.in slow, using DB-cached values");
    } else {
      console.warn("[mfapi] Benchmark warmup: mfapi.in unavailable and no DB cache — will retry later");
    }
  } catch (err) {
    console.warn("[mfapi] Benchmark warmup failed:", err);
  }
}

export async function calculateBenchmarkReturns(sinceDate?: string | null): Promise<BenchmarkReturns & { returnSinceDate: number | null }> {
  let base: BenchmarkReturns;
  if (benchmarkCache && Date.now() - benchmarkCache.ts < BENCHMARK_CACHE_TTL) {
    base = benchmarkCache.data;
  } else {
    // retries=0: fail fast (20s), rely on DB cache seeded at startup
    const perf = await calculateMfPerformance(NIFTY_500_TRI_SCHEME, 0);
    base = {
      return6m: perf?.return6m ?? null,
      return1y: perf?.return1y ?? null,
      return3y: perf?.return3y ?? null,
      return5y: perf?.return5y ?? null,
      label: "Nifty 500 TRI",
    };
    benchmarkCache = { data: base, ts: Date.now() };
  }

  let returnSinceDate: number | null = null;
  if (sinceDate) {
    const data = await fetchNavHistory(NIFTY_500_TRI_SCHEME);
    if (data?.data?.length) {
      const purchaseDate = new Date(sinceDate);
      if (!isNaN(purchaseDate.getTime())) {
        const latestNav = parseFloat(data.data[0].nav);
        const purchaseNav = getNavOnOrBefore(data.data, purchaseDate);
        if (purchaseNav && purchaseNav > 0 && latestNav > 0) {
          const now = new Date();
          const years = (now.getTime() - purchaseDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
          if (years > 0) {
            returnSinceDate = years <= 1
              ? ((latestNav - purchaseNav) / purchaseNav) * 100
              : (Math.pow(latestNav / purchaseNav, 1 / years) - 1) * 100;
          }
        }
      }
    }
  }

  return { ...base, returnSinceDate };
}

// ─── Full scheme list for local search ──────────────────────────────────────
interface AllSchemeEntry { schemeCode: number; schemeName: string; fundHouse?: string }
let allSchemesCache: AllSchemeEntry[] | null = null;
let allSchemesCacheTs = 0;
const ALL_SCHEMES_TTL = 24 * 60 * 60 * 1000; // 24 hours
let allSchemesFetchPromise: Promise<AllSchemeEntry[]> | null = null;

async function fetchAllSchemes(): Promise<AllSchemeEntry[]> {
  if (allSchemesCache && Date.now() - allSchemesCacheTs < ALL_SCHEMES_TTL) return allSchemesCache;
  if (allSchemesFetchPromise) return allSchemesFetchPromise;
  allSchemesFetchPromise = (async () => {
    // PRIMARY: AMFI scheme master — authoritative catalog from AMFI India
    // Contains 16k+ schemes with AMC name, category, launch date, ISIN.
    // Preferred over mfapi.in because it is the authoritative source and always available.
    try {
      const amfiMaster = await fetchAmfiSchemeMaster();
      if (amfiMaster.size > 0) {
        const schemes: AllSchemeEntry[] = Array.from(amfiMaster.values()).map(s => ({
          schemeCode: parseInt(s.code, 10),
          schemeName: s.navName || s.schemeName,
          fundHouse: s.amc,
        }));
        allSchemesCache = schemes;
        allSchemesCacheTs = Date.now();
        console.log(`[amfi] Loaded ${schemes.length} schemes from AMFI master catalog (primary)`);
        return schemes;
      }
    } catch (amfiErr: any) {
      console.warn("[amfi] AMFI scheme master unavailable, falling back to mfapi.in:", amfiErr.message);
    }

    // FALLBACK: mfapi.in full scheme list
    // Used only when AMFI master is unreachable.
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const res = await fetch(`${MF_API_BASE}`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: AllSchemeEntry[] = await res.json();
      allSchemesCache = data;
      allSchemesCacheTs = Date.now();
      console.log(`[mfapi] Fallback: loaded ${data.length} schemes from mfapi.in`);
      return data;
    } catch (err: any) {
      console.warn("[mfapi] Could not fetch full scheme list:", err.message);
      return allSchemesCache || [];
    } finally {
      allSchemesFetchPromise = null;
    }
  })();
  return allSchemesFetchPromise;
}

function localSearchSchemes(query: string, schemes: AllSchemeEntry[]): MfSearchResult[] {
  const STOP = new Set(["fund", "funds", "mf", "scheme", "plan", "option", "regular", "direct", "the", "and", "of", "in", "for", "payout", "reinvestment", "idcw", "dividend", "cumulative", "growth", "quarterly", "monthly", "annual", "half", "yearly"]);

  const normalize = (s: string) => s.toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();

  const qNorm = normalize(query);
  const qWords = qNorm.split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w));

  if (qWords.length === 0) return [];

  const scored: { scheme: AllSchemeEntry; score: number }[] = [];

  for (const scheme of schemes) {
    const nameNorm = normalize(scheme.schemeName);

    // Exact phrase match gets highest score
    if (nameNorm.includes(qNorm)) {
      scored.push({ scheme, score: 100 });
      continue;
    }

    // Score: fraction of query words found in name
    let matches = 0;
    for (const w of qWords) {
      if (nameNorm.includes(w)) matches++;
    }
    if (matches === 0) continue;

    const fraction = matches / qWords.length;
    // Bonus for consecutive word order
    let score = fraction * 10;
    // Strongly prefer funds where all keywords match
    if (matches === qWords.length) score += 5;
    // Prefer shorter names (more specific match)
    score -= nameNorm.length / 500;

    scored.push({ scheme, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .map(({ scheme }) => ({ schemeCode: scheme.schemeCode, schemeName: scheme.schemeName, fundHouse: scheme.fundHouse }));
}

const mfSearchCache = new Map<string, { results: MfSearchResult[]; ts: number }>();
const MF_SEARCH_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

export async function searchMutualFunds(query: string): Promise<MfSearchResult[]> {
  const key = query.toLowerCase().trim();
  const cached = mfSearchCache.get(key);
  if (cached && Date.now() - cached.ts < MF_SEARCH_CACHE_TTL) return cached.results;

  // Try local search first if we have the full scheme list
  const allSchemes = allSchemesCache || [];
  if (allSchemes.length > 0) {
    const localResults = localSearchSchemes(query, allSchemes);
    if (localResults.length > 0) {
      mfSearchCache.set(key, { results: localResults, ts: Date.now() });
      return localResults;
    }
  }

  // Fallback to mfapi search API
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${MF_API_BASE}/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const data = await res.json();
    const results = (data || []).slice(0, 30).map((item: any) => ({
      schemeCode: item.schemeCode,
      schemeName: item.schemeName,
    }));
    mfSearchCache.set(key, { results, ts: Date.now() });
    return results;
  } catch (err: any) {
    if (err.name === "AbortError") {
      console.warn(`[mfapi] Search timed out for: ${query}`);
      return [];
    }
    console.error("MF search error:", err);
    return [];
  }
}

const navHistoryInFlight = new Map<string, Promise<MfApiResponse | null>>();

export async function fetchNavHistory(schemeCode: string, retries = 2): Promise<MfApiResponse | null> {
  const cached = navCache.get(schemeCode);
  if (cached && Date.now() - cached.ts < NAV_CACHE_TTL) return cached.data;
  const pending = navHistoryInFlight.get(schemeCode);
  if (pending) return pending;
  const request = loadNavHistory(schemeCode, retries);
  navHistoryInFlight.set(schemeCode, request);
  try {
    return await request;
  } finally {
    if (navHistoryInFlight.get(schemeCode) === request) navHistoryInFlight.delete(schemeCode);
  }
}

async function loadNavHistory(schemeCode: string, retries: number): Promise<MfApiResponse | null> {
  const cached = navCache.get(schemeCode);
  if (cached && Date.now() - cached.ts < NAV_CACHE_TTL) return cached.data;

  for (let attempt = 0; attempt <= retries; attempt++) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller = new AbortController();
      timeout = setTimeout(() => controller.abort(), 20000);
      const res = await fetch(`${MF_API_BASE}/${schemeCode}`, { signal: controller.signal });
      if (!res.ok) {
        if (res.status === 429 || res.status >= 500) throw new Error(`NAV provider HTTP ${res.status}`);
        return null;
      }
      const data: MfApiResponse = await res.json();
      clearTimeout(timeout);
      if (data.status === "SUCCESS" && data.data?.length > 0) {
        // PRIMARY: AMFI current NAV for the latest data point.
        // AMFI India publishes NAVAll.txt on the same business day; mfapi.in sometimes
        // lags 1-2 days.  Always use AMFI's value when it is same-day or newer so that
        // current-NAV calculations are authoritative (AMFI is the regulator-mandated source).
        try {
          const amfiEntry = await getAmfiLatestNav(schemeCode);
          if (amfiEntry && data.data.length > 0) {
            const mfapiLatest = parseNavDate(data.data[0].date);
            const amfiDate   = parseNavDate(amfiEntry.date);
            if (amfiDate.getTime() > mfapiLatest.getTime()) {
              // AMFI has a newer date — prepend as the latest entry
              data.data.unshift({ date: amfiEntry.date, nav: String(amfiEntry.nav) });
            } else if (amfiDate.getTime() === mfapiLatest.getTime()) {
              // Same date — replace with AMFI's authoritative value
              data.data[0] = { date: amfiEntry.date, nav: String(amfiEntry.nav) };
            }
            // AMFI older than mfapi (shouldn't normally happen): keep mfapi entry
          }
        } catch {
          // AMFI is best-effort — don't fail the main history fetch
        }
        navCache.set(schemeCode, { data, ts: Date.now() });
        return data;
      }
      return null;
    } catch (err: any) {
      if (timeout) clearTimeout(timeout);
      if (err.name === "AbortError") {
        console.warn(`[mfapi] NAV fetch timed out for scheme ${schemeCode} (attempt ${attempt + 1}/${retries + 1})`);
      } else {
        console.error(`NAV fetch error for ${schemeCode} (attempt ${attempt + 1}):`, err);
      }
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
      }
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
  return null;
}

function parseNavDate(dateStr: string): Date {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    const day = parseInt(parts[0]);
    const monthStr = parts[1];
    const year = parseInt(parts[2]);
    const months: Record<string, number> = {
      "01": 0, "02": 1, "03": 2, "04": 3, "05": 4, "06": 5,
      "07": 6, "08": 7, "09": 8, "10": 9, "11": 10, "12": 11,
      "Jan": 0, "Feb": 1, "Mar": 2, "Apr": 3, "May": 4, "Jun": 5,
      "Jul": 6, "Aug": 7, "Sep": 8, "Oct": 9, "Nov": 10, "Dec": 11,
    };
    const month = months[monthStr] ?? parseInt(monthStr) - 1;
    return new Date(year, month, day);
  }
  return new Date(dateStr);
}

function getNavOnOrBefore(entries: NavEntry[], targetDate: Date): number | null {
  for (const entry of entries) {
    const d = parseNavDate(entry.date);
    if (d <= targetDate) return parseFloat(entry.nav);
  }
  return null;
}

// Returns [nav, actualDate] so callers can check proximity to targetDate.
function getNavOnOrBeforeWithDate(entries: NavEntry[], targetDate: Date): { nav: number; date: Date } | null {
  for (const entry of entries) {
    const d = parseNavDate(entry.date);
    if (d <= targetDate) return { nav: parseFloat(entry.nav), date: d };
  }
  return null;
}

// Max gap (days) allowed between target date and the NAV found.
// Beyond this, the period return is suppressed (shown as —) to avoid
// inflated figures from overseas FoF NAV suspension windows.
const NAV_GAP_TOLERANCE_DAYS: Record<string, number> = {
  "6m": 30,   // 6-month lookback: ≤30 days drift allowed
  "1y": 45,   // 1-year:  ≤45 days
  "3y": 75,   // 3-year:  ≤75 days (older data thinner)
  "5y": 90,   // 5-year:  ≤90 days
};

export interface MfPerformance {
  return6m: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  returnSinceInception: number | null;
  navLatest: number | null;
  navDate: string | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  stdDeviation: number | null;
  maxDrawdown: number | null;
  navHistory: { date: string; nav: number }[];
  fundHouse: string | null;
  category: string | null;
  schemeName: string | null;
  schemeType: string | null;
  inceptionDate: string | null;
  fundAge: string | null;
  purchaseNav: number | null;
  purchaseDate: string | null;
  manualPurchaseDate: string | null;
  benchmark: {
    label: string;
    return6m: number | null;
    return1y: number | null;
    return3y: number | null;
    return5y: number | null;
    returnSinceDate: number | null;
  } | null;
}

export interface MfComparisonEntry {
  schemeCode: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  return6m: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  navLatest: number | null;
  navDate: string | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  stdDeviation: number | null;
  maxDrawdown: number | null;
  aum: number | null;
  expenseRatio: number | null;
  launchDate: string | null;
  fundManager: string | null;
  exitLoad: string | null;
  benchmark: string | null;
  growwRating: number | null;
}

export async function calculateMfPerformance(schemeCode: string, retries = 2): Promise<MfPerformance | null> {
  const data = await fetchNavHistory(schemeCode, retries);
  if (!data || !data.data || data.data.length === 0) return null;

  const entries = data.data;
  const latestNav = parseFloat(entries[0].nav);
  const latestDate = entries[0].date;
  const latestParsed = parseNavDate(latestDate);

  const now = new Date();
  const daysSinceLatest = Math.floor((now.getTime() - latestParsed.getTime()) / (1000 * 60 * 60 * 24));
  const isStale = daysSinceLatest > 365;

  const refDate = latestParsed;
  const sixMonthsAgo = new Date(refDate); sixMonthsAgo.setMonth(refDate.getMonth() - 6);
  const oneYearAgo = new Date(refDate); oneYearAgo.setFullYear(refDate.getFullYear() - 1);
  const threeYearsAgo = new Date(refDate); threeYearsAgo.setFullYear(refDate.getFullYear() - 3);
  const fiveYearsAgo = new Date(refDate); fiveYearsAgo.setFullYear(refDate.getFullYear() - 5);

  // Use tolerance-gated lookups so that NAV gaps (e.g. overseas FoF suspensions)
  // don't silently inflate returns by snapping to a much older reference date.
  const MS_PER_DAY = 24 * 60 * 60 * 1000;

  function navWithTolerance(targetDate: Date, toleranceKey: string): number | null {
    const hit = getNavOnOrBeforeWithDate(entries, targetDate);
    if (!hit) return null;
    const gapDays = Math.round((targetDate.getTime() - hit.date.getTime()) / MS_PER_DAY);
    const maxGap = NAV_GAP_TOLERANCE_DAYS[toleranceKey] ?? 60;
    if (gapDays > maxGap) return null;
    return hit.nav;
  }

  const nav6m = navWithTolerance(sixMonthsAgo, "6m");
  const nav1y = navWithTolerance(oneYearAgo, "1y");
  const nav3y = navWithTolerance(threeYearsAgo, "3y");
  const nav5y = navWithTolerance(fiveYearsAgo, "5y");

  const calcReturn = (oldNav: number | null, years: number) => {
    if (!oldNav || oldNav <= 0) return null;
    if (years <= 1) return ((latestNav - oldNav) / oldNav) * 100;
    return (Math.pow(latestNav / oldNav, 1 / years) - 1) * 100;
  };

  let return6m: number | null = null;
  let return1y: number | null = null;
  let return3y: number | null = null;
  let return5y: number | null = null;

  if (!isStale) {
    return6m = nav6m ? ((latestNav - nav6m) / nav6m) * 100 : null;
    return1y = calcReturn(nav1y, 1);
    return3y = calcReturn(nav3y, 3);
    return5y = calcReturn(nav5y, 5);
  } else {
    // Fund is stale (discontinued/merged) — compute returns relative to its last available date
    const fundStart = parseNavDate(entries[entries.length - 1].date);
    const totalYears = (latestParsed.getTime() - fundStart.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
    if (totalYears >= 0.5) return6m = nav6m ? ((latestNav - nav6m) / nav6m) * 100 : null;
    if (totalYears >= 1)   return1y = calcReturn(nav1y, 1);
    if (totalYears >= 3)   return3y = calcReturn(nav3y, 3);
    if (totalYears >= 5) {
      return5y = calcReturn(nav5y, 5);
    }
  }

  const dailyReturns: number[] = [];
  const recentEntries = entries.slice(0, Math.min(252, entries.length));
  for (let i = 0; i < recentEntries.length - 1; i++) {
    const curr = parseFloat(recentEntries[i].nav);
    const prev = parseFloat(recentEntries[i + 1].nav);
    if (prev > 0) dailyReturns.push((curr - prev) / prev);
  }

  let stdDeviation: number | null = null;
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (dailyReturns.length > 20) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / dailyReturns.length;
    const dailyStd = Math.sqrt(variance);
    stdDeviation = dailyStd * Math.sqrt(252) * 100;
    const riskFreeRate = 0.065 / 252;
    sharpeRatio = dailyStd > 0 ? ((mean - riskFreeRate) / dailyStd) * Math.sqrt(252) : null;
    const downsideSquaredSum = dailyReturns.reduce((sum, r) => {
      const diff = r - riskFreeRate;
      return diff < 0 ? sum + diff * diff : sum;
    }, 0);
    const downsideCount = dailyReturns.filter(r => r < riskFreeRate).length;
    if (downsideCount > 5) {
      const downsideVariance = downsideSquaredSum / dailyReturns.length;
      const downsideStd = Math.sqrt(downsideVariance);
      sortinoRatio = downsideStd > 0 ? ((mean - riskFreeRate) / downsideStd) * Math.sqrt(252) : null;
    }
  }

  let maxDrawdown: number | null = null;
  if (recentEntries.length > 10) {
    let peak = 0;
    let maxDd = 0;
    for (let i = recentEntries.length - 1; i >= 0; i--) {
      const nav = parseFloat(recentEntries[i].nav);
      if (nav > peak) peak = nav;
      const dd = (peak - nav) / peak;
      if (dd > maxDd) maxDd = dd;
    }
    maxDrawdown = -maxDd * 100;
  }

  const navHistorySlice = entries
    .slice(0, Math.min(756, entries.length))
    .filter((_: any, i: number) => i % 5 === 0)
    .map((e: NavEntry) => ({ date: e.date, nav: parseFloat(e.nav) }))
    .reverse();

  const navHistory = navHistorySlice;

  const inceptionDate = entries.length > 0 ? entries[entries.length - 1].date : null;
  let fundAge: string | null = null;
  if (inceptionDate) {
    const inception = parseNavDate(inceptionDate);
    const ageMs = now.getTime() - inception.getTime();
    const ageYears = Math.floor(ageMs / (365.25 * 24 * 60 * 60 * 1000));
    const ageMonths = Math.floor((ageMs % (365.25 * 24 * 60 * 60 * 1000)) / (30.44 * 24 * 60 * 60 * 1000));
    fundAge = ageYears > 0 ? `${ageYears}y ${ageMonths}m` : `${ageMonths}m`;
  }

  // Inception return: CAGR from first NAV to latest
  let returnSinceInception: number | null = null;
  if (inceptionDate && entries.length > 1) {
    const inceptionNav = parseFloat(entries[entries.length - 1].nav);
    const inception = parseNavDate(inceptionDate);
    const totalYrs = (latestParsed.getTime() - inception.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    if (totalYrs >= 0.08 && inceptionNav > 0) {
      returnSinceInception = totalYrs <= 1
        ? ((latestNav - inceptionNav) / inceptionNav) * 100
        : (Math.pow(latestNav / inceptionNav, 1 / totalYrs) - 1) * 100;
    }
  }

  // Enrich metadata with AMFI master catalog (authoritative AMC name, category, type, launch date).
  // Fall back to mfapi.in meta fields when AMFI master doesn't have this scheme code.
  let amfiMeta: AmfiScheme | null = null;
  try { amfiMeta = await getAmfiSchemeInfo(schemeCode); } catch { /* best-effort */ }

  return {
    return6m,
    return1y,
    return3y,
    return5y,
    returnSinceInception,
    navLatest: latestNav,
    navDate: latestDate,
    sharpeRatio,
    sortinoRatio,
    stdDeviation,
    maxDrawdown,
    navHistory,
    fundHouse: amfiMeta?.amc || data.meta?.fund_house || null,
    category: amfiMeta?.schemeCategory || data.meta?.scheme_category || null,
    schemeName: amfiMeta?.navName || amfiMeta?.schemeName || data.meta?.scheme_name || null,
    schemeType: amfiMeta?.schemeType || data.meta?.scheme_type || null,
    inceptionDate: amfiMeta?.launchDate || inceptionDate,
    fundAge,
    purchaseNav: null,
    purchaseDate: null,
    manualPurchaseDate: null,
    benchmark: null,
  };
}

export function calculateReturnSinceInception(schemeCode: string, purchaseDateStr: string, latestNav: number, navHistory: { date: string; nav: number }[]): number | null {
  if (!purchaseDateStr || !latestNav || latestNav <= 0) return null;
  const purchaseDate = new Date(purchaseDateStr);
  if (isNaN(purchaseDate.getTime())) return null;

  let purchaseNav: number | null = null;
  for (const entry of navHistory) {
    const d = new Date(entry.date.split("-").reverse().join("-"));
    if (!isNaN(d.getTime()) && d <= purchaseDate) {
      purchaseNav = entry.nav;
      break;
    }
  }
  if (!purchaseNav && navHistory.length > 0) {
    for (let i = navHistory.length - 1; i >= 0; i--) {
      const d = new Date(navHistory[i].date.split("-").reverse().join("-"));
      if (!isNaN(d.getTime()) && d >= purchaseDate) {
        purchaseNav = navHistory[i].nav;
        break;
      }
    }
  }

  if (!purchaseNav || purchaseNav <= 0) return null;

  const now = new Date();
  const years = (now.getTime() - purchaseDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

  if (years <= 0) return null;
  if (years <= 1) return ((latestNav - purchaseNav) / purchaseNav) * 100;
  return (Math.pow(latestNav / purchaseNav, 1 / years) - 1) * 100;
}

export async function calculateReturnSinceInceptionAsync(schemeCode: string, purchaseDateStr: string, latestNav: number): Promise<number | null> {
  if (!purchaseDateStr || !latestNav || latestNav <= 0) return null;
  const data = await fetchNavHistory(schemeCode);
  if (!data || !data.data || data.data.length === 0) return null;

  const purchaseDate = new Date(purchaseDateStr);
  if (isNaN(purchaseDate.getTime())) return null;

  let purchaseNav: number | null = null;
  for (const entry of data.data) {
    const d = parseNavDate(entry.date);
    if (d <= purchaseDate) {
      purchaseNav = parseFloat(entry.nav);
      break;
    }
  }

  if (!purchaseNav || purchaseNav <= 0) return null;

  const now = new Date();
  const years = (now.getTime() - purchaseDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

  if (years <= 0) return null;
  if (years <= 1) return ((latestNav - purchaseNav) / purchaseNav) * 100;
  return (Math.pow(latestNav / purchaseNav, 1 / years) - 1) * 100;
}

export async function findPurchaseDateFromScheme(schemeCode: string, purchaseNav: number, chartNavHistory: { date: string; nav: number }[]): Promise<{ purchaseDate: string | null; chartDate: string | null; extendedHistory: { date: string; nav: number }[] | null }> {
  if (!purchaseNav || purchaseNav <= 0) return { purchaseDate: null, chartDate: null, extendedHistory: null };
  const data = await fetchNavHistory(schemeCode);
  if (!data || !data.data || data.data.length === 0) return { purchaseDate: null, chartDate: null, extendedHistory: null };

  let closestDate: string | null = null;
  let closestDiff = Infinity;
  for (const entry of data.data) {
    const nav = parseFloat(entry.nav);
    const diff = Math.abs(nav - purchaseNav);
    if (diff < closestDiff) {
      closestDiff = diff;
      closestDate = entry.date;
    }
  }
  const tolerance = purchaseNav * 0.05;
  if (closestDiff > tolerance) closestDate = null;
  const purchaseDate = closestDate;

  let chartDate: string | null = null;
  let extendedHistory: { date: string; nav: number }[] | null = null;

  if (purchaseDate && chartNavHistory.length > 0) {
    const purchaseParsed = parseNavDate(purchaseDate);
    let minTimeDiff = Infinity;
    for (const entry of chartNavHistory) {
      const entryParsed = parseNavDate(entry.date);
      const timeDiff = Math.abs(entryParsed.getTime() - purchaseParsed.getTime());
      if (timeDiff < minTimeDiff) {
        minTimeDiff = timeDiff;
        chartDate = entry.date;
      }
    }
    const maxChartDiff = 30 * 24 * 60 * 60 * 1000;
    if (minTimeDiff > maxChartDiff) {
      chartDate = null;
      const purchaseIdx = data.data.findIndex((e: NavEntry) => e.date === purchaseDate);
      if (purchaseIdx >= 0) {
        const allEntries = data.data
          .map((e: NavEntry) => ({ date: e.date, nav: parseFloat(e.nav) }))
          .reverse();
        const chartStartTime = parseNavDate(chartNavHistory[0].date).getTime();
        const purchaseTime = purchaseParsed.getTime();
        const sampled: { date: string; nav: number }[] = [];
        const seenDates = new Set<string>();
        let includedPurchase = false;
        for (let i = 0; i < allEntries.length; i++) {
          const entryTime = parseNavDate(allEntries[i].date).getTime();
          if (entryTime >= chartStartTime) break;
          if (allEntries[i].date === purchaseDate) {
            sampled.push(allEntries[i]);
            seenDates.add(allEntries[i].date);
            includedPurchase = true;
          } else if (i % 7 === 0 && !seenDates.has(allEntries[i].date)) {
            sampled.push(allEntries[i]);
            seenDates.add(allEntries[i].date);
          }
        }
        if (!includedPurchase) {
          const pe = allEntries.find(e => e.date === purchaseDate);
          if (pe) sampled.push(pe);
        }
        sampled.sort((a, b) => parseNavDate(a.date).getTime() - parseNavDate(b.date).getTime());
        for (const entry of chartNavHistory) {
          if (!seenDates.has(entry.date)) {
            sampled.push(entry);
            seenDates.add(entry.date);
          }
        }
        extendedHistory = sampled;
      }
    }
  }

  return { purchaseDate, chartDate, extendedHistory };
}

function normalizeToNavDate(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split("-");
    return `${d}-${m}-${y}`;
  }
  return dateStr;
}

export async function findNavOnDate(schemeCode: string, targetDate: string, chartNavHistory: { date: string; nav: number }[]): Promise<{ purchaseDate: string; purchaseNav: number; chartDate: string | null; extendedHistory: { date: string; nav: number }[] | null } | null> {
  const data = await fetchNavHistory(schemeCode);
  if (!data || !data.data || data.data.length === 0) return null;

  const normalizedTarget = normalizeToNavDate(targetDate);
  const targetParsed = parseNavDate(normalizedTarget);
  let closestEntry: NavEntry | null = null;
  let closestDiff = Infinity;
  for (const entry of data.data) {
    const entryParsed = parseNavDate(entry.date);
    const diff = Math.abs(entryParsed.getTime() - targetParsed.getTime());
    if (diff < closestDiff) {
      closestDiff = diff;
      closestEntry = entry;
    }
  }
  if (!closestEntry) return null;
  const maxDateDiff = 7 * 24 * 60 * 60 * 1000;
  if (closestDiff > maxDateDiff) return null;

  const purchaseDate = closestEntry.date;
  const purchaseNav = parseFloat(closestEntry.nav);

  let chartDate: string | null = null;
  let extendedHistory: { date: string; nav: number }[] | null = null;

  if (chartNavHistory.length > 0) {
    const purchaseParsed2 = parseNavDate(purchaseDate);
    let minTimeDiff = Infinity;
    for (const entry of chartNavHistory) {
      const entryParsed = parseNavDate(entry.date);
      const timeDiff = Math.abs(entryParsed.getTime() - purchaseParsed2.getTime());
      if (timeDiff < minTimeDiff) {
        minTimeDiff = timeDiff;
        chartDate = entry.date;
      }
    }
    const maxChartDiff = 30 * 24 * 60 * 60 * 1000;
    if (minTimeDiff > maxChartDiff) {
      chartDate = null;
      const allEntries = data.data
        .map((e: NavEntry) => ({ date: e.date, nav: parseFloat(e.nav) }))
        .reverse();
      const chartStartTime = parseNavDate(chartNavHistory[0].date).getTime();
      const sampled: { date: string; nav: number }[] = [];
      const seenDates = new Set<string>();
      let includedPurchase = false;
      for (let i = 0; i < allEntries.length; i++) {
        const entryTime = parseNavDate(allEntries[i].date).getTime();
        if (entryTime >= chartStartTime) break;
        if (allEntries[i].date === purchaseDate) {
          sampled.push(allEntries[i]);
          seenDates.add(allEntries[i].date);
          includedPurchase = true;
        } else if (i % 7 === 0 && !seenDates.has(allEntries[i].date)) {
          sampled.push(allEntries[i]);
          seenDates.add(allEntries[i].date);
        }
      }
      if (!includedPurchase) {
        const pe = allEntries.find(e => e.date === purchaseDate);
        if (pe) sampled.push(pe);
      }
      sampled.sort((a, b) => parseNavDate(a.date).getTime() - parseNavDate(b.date).getTime());
      for (const entry of chartNavHistory) {
        if (!seenDates.has(entry.date)) {
          sampled.push(entry);
          seenDates.add(entry.date);
        }
      }
      extendedHistory = sampled;
    }
  }

  return { purchaseDate, purchaseNav, chartDate, extendedHistory };
}

export async function calculateMfComparison(schemeCodes: string[]): Promise<MfComparisonEntry[]> {
  const results: MfComparisonEntry[] = [];
  const promises = schemeCodes.map(async (code) => {
    const perf = await calculateMfPerformance(code);
    if (perf) {
      let groww: GrowwFundDetails | null = null;
      try {
        groww = await fetchGrowwFundDetails(perf.schemeName || `Scheme ${code}`, code);
      } catch (e) {}
      results.push({
        schemeCode: code,
        schemeName: perf.schemeName || `Scheme ${code}`,
        fundHouse: perf.fundHouse,
        category: perf.category,
        return6m: perf.return6m,
        return1y: perf.return1y,
        return3y: perf.return3y,
        return5y: perf.return5y,
        navLatest: perf.navLatest,
        navDate: perf.navDate,
        sharpeRatio: perf.sharpeRatio,
        sortinoRatio: perf.sortinoRatio,
        stdDeviation: perf.stdDeviation,
        maxDrawdown: perf.maxDrawdown,
        aum: groww?.aum ?? null,
        expenseRatio: groww?.expenseRatio ?? null,
        launchDate: groww?.launchDate ?? null,
        fundManager: groww?.fundManager ?? null,
        exitLoad: groww?.exitLoad ?? null,
        benchmark: groww?.benchmark ?? null,
        growwRating: groww?.growwRating ?? null,
      });
    }
  });
  await Promise.all(promises);
  return results;
}

const CATEGORY_PEER_SEARCHES: Record<string, string[]> = {
  "flexi cap": ["HDFC Flexi Cap", "Parag Parikh Flexi Cap", "Kotak Flexi Cap", "UTI Flexi Cap", "PGIM India Flexi Cap", "JM Flexi Cap", "Franklin India Flexi Cap", "Quant Flexi Cap"],
  "large cap": ["ICICI Pru Bluechip", "Mirae Asset Large Cap", "Axis Bluechip", "Canara Robeco Bluechip", "SBI Bluechip", "Nippon India Large Cap", "HDFC Top 100"],
  "mid cap": ["HDFC Mid-Cap Opportunities", "Kotak Emerging Equity", "Axis Midcap", "Motilal Oswal Midcap", "Quant Mid Cap", "SBI Magnum Midcap", "Nippon India Growth"],
  "small cap": ["Nippon India Small Cap", "Quant Small Cap", "HDFC Small Cap", "SBI Small Cap", "Axis Small Cap", "Kotak Small Cap", "ICICI Pru Smallcap"],
  "large & mid cap": ["HDFC Large and Mid Cap", "Mirae Asset Emerging Bluechip", "Canara Robeco Large Mid Cap", "SBI Large & Midcap", "Kotak Equity Opportunities", "Tata Large & Mid Cap"],
  "value": ["ICICI Pru Value Discovery", "Nippon India Value", "HDFC Capital Builder Value", "Tata Equity P/E", "UTI Value Opportunities", "Templeton India Value"],
  "elss": ["Quant ELSS", "Mirae Asset ELSS Tax Saver", "Canara Robeco ELSS Tax Saver", "SBI Long Term Equity", "Axis ELSS", "HDFC ELSS Tax Saver"],
  "focused": ["ICICI Pru Focused Equity", "SBI Focused Equity", "Axis Focused 25", "HDFC Focused 30", "Nippon India Focused Equity"],
  "sectoral": ["ICICI Pru Technology", "SBI Technology Opportunities", "ICICI Pru Banking & Financial", "Nippon India Pharma", "SBI Healthcare"],
  "contra": ["SBI Contra", "Invesco India Contra", "Kotak India EQ Contra"],
  "multi cap": ["HDFC Multi Cap", "Nippon India Multi Cap", "ICICI Pru Multicap", "Kotak Multicap", "ITI Multi Cap"],
  "dividend yield": ["ICICI Pru Dividend Yield", "Templeton India Equity Income", "UTI Dividend Yield"],
};

export async function suggestPeerFunds(category: string, currentSchemeCode: string): Promise<any[]> {
  const catLower = category.toLowerCase();
  let searchTerms: string[] = [];

  for (const [key, terms] of Object.entries(CATEGORY_PEER_SEARCHES)) {
    if (catLower.includes(key)) {
      searchTerms = terms;
      break;
    }
  }

  if (searchTerms.length === 0) {
    const catParts = catLower.match(/(?:equity scheme|debt scheme|hybrid scheme|other scheme)\s*-\s*(.+)/i);
    if (catParts) {
      const sub = catParts[1].trim();
      searchTerms = [sub];
    } else {
      searchTerms = [category];
    }
  }

  const allResults: MfSearchResult[] = [];
  const seen = new Set<number>();
  const searchPromises = searchTerms.slice(0, 8).map(term => searchMutualFunds(term));
  const searchResults = await Promise.all(searchPromises);

  for (const results of searchResults) {
    for (const r of results) {
      if (!seen.has(r.schemeCode) && String(r.schemeCode) !== currentSchemeCode) {
        const name = r.schemeName.toLowerCase();
        if (name.includes("regular") && name.includes("growth") && !name.includes("direct") && !name.includes("dividend") && !name.includes("idcw") && !name.includes("bonus")) {
          seen.add(r.schemeCode);
          allResults.push(r);
        }
      }
    }
  }

  const candidates = allResults.slice(0, 15);
  if (candidates.length === 0) return [];

  const perfPromises = candidates.map(async (r) => {
    try {
      const perf = await calculateMfPerformance(String(r.schemeCode));
      return { ...r, return3y: perf?.return3y ?? null, return1y: perf?.return1y ?? null };
    } catch {
      return { ...r, return3y: null, return1y: null };
    }
  });
  const withPerf = await Promise.all(perfPromises);

  withPerf.sort((a, b) => {
    if (a.return3y == null && b.return3y == null) return 0;
    if (a.return3y == null) return 1;
    if (b.return3y == null) return -1;
    return b.return3y - a.return3y;
  });

  return withPerf.slice(0, 10);
}

const AMC_ABBREVIATIONS_ORDERED: [string, string][] = [
  ["absl", "aditya birla sun life"],
  ["bsl", "birla sun life"],
  ["sl", "sun life"],
  ["dsp", "dsp"],
  ["hdfc", "hdfc"],
  ["icici pru", "icici prudential"],
  ["icici", "icici prudential"],
  ["sbi", "sbi"],
  ["uti", "uti"],
  ["l&t", "l&t"],
  ["ppfas", "ppfas"],
  ["canara rob", "canara robeco"],
  ["franklin", "franklin templeton"],
  ["nippon", "nippon india"],
];

const FUND_NAME_ABBREVIATIONS: Record<string, string> = {
  "opp": "opportunities",
  "emerg": "emerging",
  "eq": "equity",
  "cap": "cap",
  "lg": "large",
  "mdcap": "midcap",
  "midcap": "midcap",
  "sm": "small",
  "mepus": "master equity plan unit scheme",
};

function expandAbbreviations(name: string): string {
  let result = name;
  for (const [abbr, full] of AMC_ABBREVIATIONS_ORDERED) {
    const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\b${escaped}\\b`, "gi");
    if (regex.test(result) && !result.toLowerCase().includes(full)) {
      result = result.replace(new RegExp(`\\b${escaped}\\b`, "gi"), full);
    }
  }
  for (const [abbr, full] of Object.entries(FUND_NAME_ABBREVIATIONS)) {
    const regex = new RegExp(`\\b${abbr}\\b`, "gi");
    if (regex.test(result) && !result.toLowerCase().includes(full)) {
      result = result.replace(new RegExp(`\\b${abbr}\\b`, "gi"), full);
    }
  }
  return result;
}

const MERGED_FUND_WORDS: [RegExp, string][] = [
  [/\bflexi\s+cap\b/gi, "flexicap"],
  [/\bmulti\s+cap\b/gi, "multicap"],
  [/\bsmall\s+cap\b/gi, "smallcap"],
  [/\bmid\s+cap\b/gi, "midcap"],
  [/\blarge\s+cap\b/gi, "largecap"],
  [/\blarge\s*&?\s*mid\s+cap\b/gi, "large & mid cap"],
  [/\bmicro\s+cap\b/gi, "microcap"],
  [/\bnano\s+cap\b/gi, "nanocap"],
];

function normalizeFundNameVariants(name: string): string {
  let result = name;
  for (const [pattern, replacement] of MERGED_FUND_WORDS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function extractCoreFundName(name: string): string {
  return name
    .replace(/\(G\)|\(D\)|\(IDCW\)/gi, "")
    .replace(/\b(direct|growth|dividend|plan|option|regular|idcw|reinvestment|reg|payout|reinvest|non-demat|non\s*demat)\b/gi, "")
    .replace(/-+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const STOP_WORDS = new Set(["fund", "the", "of", "and", "&", "a", "an", "in", "for", "to", "at", "on", "by", "with", "sun", "life", "mutual"]);
const AMC_WORDS = new Set(["aditya", "birla", "hdfc", "icici", "prudential", "sbi", "uti", "kotak", "axis", "dsp", "mirae", "asset", "nippon", "india", "tata", "franklin", "templeton", "invesco", "canara", "robeco", "motilal", "oswal", "sundaram", "edelweiss", "ppfas", "parag", "parikh", "quant", "quantum", "mahindra", "manulife", "baroda", "bnp", "paribas", "pgim", "hsbc", "union", "iifl", "idbi", "jm", "financial", "bandhan", "samco", "360", "groww", "navi", "zerodha", "trustmf", "whiteoak"]);

const AMC_PATTERNS: { patterns: string[][]; canonical: string }[] = [
  { patterns: [["aditya", "birla"]], canonical: "aditya_birla" },
  { patterns: [["hdfc"]], canonical: "hdfc" },
  { patterns: [["icici", "prudential"], ["icici", "pru"]], canonical: "icici_prudential" },
  { patterns: [["sbi"]], canonical: "sbi" },
  { patterns: [["uti"]], canonical: "uti" },
  { patterns: [["kotak"]], canonical: "kotak" },
  { patterns: [["axis"]], canonical: "axis" },
  { patterns: [["dsp"]], canonical: "dsp" },
  { patterns: [["mirae"]], canonical: "mirae" },
  { patterns: [["nippon"]], canonical: "nippon" },
  { patterns: [["tata"]], canonical: "tata" },
  { patterns: [["franklin"]], canonical: "franklin" },
  { patterns: [["invesco"]], canonical: "invesco" },
  { patterns: [["canara", "robeco"], ["canara", "rob"]], canonical: "canara_robeco" },
  { patterns: [["motilal", "oswal"]], canonical: "motilal_oswal" },
  { patterns: [["sundaram"]], canonical: "sundaram" },
  { patterns: [["edelweiss"]], canonical: "edelweiss" },
  { patterns: [["ppfas"], ["parag", "parikh"]], canonical: "ppfas" },
  { patterns: [["quant"]], canonical: "quant" },
  { patterns: [["quantum"]], canonical: "quantum" },
  { patterns: [["mahindra", "manulife"]], canonical: "mahindra_manulife" },
  { patterns: [["baroda", "bnp"]], canonical: "baroda_bnp" },
  { patterns: [["pgim"]], canonical: "pgim" },
  { patterns: [["hsbc"]], canonical: "hsbc" },
  { patterns: [["union"]], canonical: "union" },
  { patterns: [["iifl"]], canonical: "iifl" },
  { patterns: [["idbi"]], canonical: "idbi" },
  { patterns: [["jm"]], canonical: "jm" },
  { patterns: [["bandhan"]], canonical: "bandhan" },
  { patterns: [["samco"]], canonical: "samco" },
  { patterns: [["360"]], canonical: "360one" },
  { patterns: [["groww"]], canonical: "groww" },
  { patterns: [["navi"]], canonical: "navi" },
  { patterns: [["zerodha"]], canonical: "zerodha" },
  { patterns: [["whiteoak"]], canonical: "whiteoak" },
  { patterns: [["taurus"]], canonical: "taurus" },
];

export function extractAmcIdentifier(name: string): string | null {
  const lower = name.toLowerCase();
  for (const amc of AMC_PATTERNS) {
    for (const pattern of amc.patterns) {
      if (pattern.every(w => lower.includes(w))) {
        return amc.canonical;
      }
    }
  }
  return null;
}

function getKeyWords(name: string): string[] {
  return extractCoreFundName(name)
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function getDistinctiveKeyWords(name: string): string[] {
  return extractCoreFundName(name)
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w) && !AMC_WORDS.has(w));
}

function isRegularPlan(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("(g)") || n.includes("reg") || (!n.includes("direct"));
}

const CLOSED_ENDED_INDICATORS = ["fixed term", "ftp", "series", "interval", "capital protection", "dual advantage"];

function isClosedEndedScheme(name: string): boolean {
  const n = name.toLowerCase();
  return CLOSED_ENDED_INDICATORS.some((ind) => n.includes(ind));
}

export async function searchAndMatchScheme(fundName: string): Promise<MfSearchResult | null> {
  const expandedName = expandAbbreviations(fundName);
  const coreName = extractCoreFundName(expandedName);
  const normalizedCoreName = extractCoreFundName(normalizeFundNameVariants(expandedName));
  const inputKeyWords = getKeyWords(normalizeFundNameVariants(expandedName));
  const wantRegular = isRegularPlan(fundName);
  const inputIsClosedEnded = isClosedEndedScheme(fundName);

  const searchAttempts: string[] = [];
  if (normalizedCoreName !== coreName) {
    searchAttempts.push(normalizedCoreName);
  }
  searchAttempts.push(coreName);
  const words = normalizedCoreName.split(" ");
  if (words.length > 4) searchAttempts.push(words.slice(0, 4).join(" "));
  if (words.length > 3) searchAttempts.push(words.slice(0, 3).join(" "));
  const distinctive = getDistinctiveKeyWords(normalizeFundNameVariants(expandedName));
  if (distinctive.length >= 2) {
    const distinctiveSearch = distinctive.join(" ");
    if (!searchAttempts.includes(distinctiveSearch)) searchAttempts.push(distinctiveSearch);
  }
  if (words.length > 2) searchAttempts.push(words.slice(0, 2).join(" "));

  let results: MfSearchResult[] = [];
  for (const attempt of searchAttempts) {
    results = await searchMutualFunds(attempt);
    if (results.length > 0) break;
  }

  if (results.length === 0) return null;

  type Scored = MfSearchResult & { score: number };
  const scored: Scored[] = [];

  const inputDistinctive = getDistinctiveKeyWords(expandedName);

  const inputAmc = extractAmcIdentifier(expandedName);

  for (const r of results) {
    const resultKeyWords = getKeyWords(r.schemeName);
    const resultDistinctive = getDistinctiveKeyWords(r.schemeName);
    const rLower = r.schemeName.toLowerCase();

    const resultIsClosedEnded = isClosedEndedScheme(r.schemeName);
    if (resultIsClosedEnded && !inputIsClosedEnded) continue;

    if (inputAmc) {
      const resultAmc = extractAmcIdentifier(r.schemeName);
      if (!resultAmc || inputAmc !== resultAmc) continue;
    }

    const inputMatched = inputKeyWords.filter((w) =>
      resultKeyWords.some((rw) => rw.includes(w) || w.includes(rw))
    ).length;
    const overlapScore = inputKeyWords.length > 0
      ? inputMatched / inputKeyWords.length
      : 0;

    if (overlapScore < 0.3) continue;

    if (inputDistinctive.length > 0) {
      const distinctiveMatched = inputDistinctive.filter((w) =>
        resultDistinctive.some((rw) => rw.includes(w) || w.includes(rw))
      ).length;
      const distinctiveOverlap = distinctiveMatched / inputDistinctive.length;
      if (distinctiveOverlap < 0.3) continue;
    }

    let planBonus = 0;
    const isDirect = rLower.includes("direct");
    const isGrowth = rLower.includes("growth") || rLower.includes("cumulative");
    if (wantRegular) {
      if (!isDirect && isGrowth) planBonus = 0.2;
      else if (!isDirect) planBonus = 0.1;
      else if (isDirect && isGrowth) planBonus = 0.05;
    } else {
      if (isDirect && isGrowth) planBonus = 0.2;
      else if (isDirect) planBonus = 0.1;
    }

    const lengthPenalty = Math.abs(inputKeyWords.length - resultKeyWords.length) * 0.05;

    const score = overlapScore + planBonus - lengthPenalty;
    scored.push({ ...r, score });
  }

  if (scored.length === 0) return null;

  scored.sort((a, b) => b.score - a.score);

  if (scored[0].score < 0.5) return null;

  return scored[0];
}

// ------------------------------------------------------------
// AMFI DIRECT DATA INTEGRATION
// ------------------------------------------------------------

export interface AmfiNavEntry {
  nav: number;
  date: string;
  schemeName: string;
  isinGrowth: string | null;
  isinDiv: string | null;
}

export interface AmfiScheme {
  amc: string;
  code: string;
  schemeName: string;
  schemeType: string;
  schemeCategory: string;
  navName: string;
  launchDate: string;
  isinGrowth: string | null;
  isinPayout: string | null;
  isinReinvestment: string | null;
}

export type AmfiReconciliationDestination = "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES" | "REVIEW";

export interface AmfiReconciliationCandidate {
  schemeCode: string;
  schemeName: string;
  navName: string;
  isin: string;
  isinVariant: "GROWTH" | "PAYOUT" | "REINVESTMENT";
  category: string;
  destination: AmfiReconciliationDestination;
  confidence: "EXACT" | "SUGGESTED";
  reasons: string[];
}

export interface AmfiReconciliationLookup {
  status: "EXACT_ISIN" | "SUGGESTED_NAME" | "AMBIGUOUS" | "NOT_FOUND" | "UNAVAILABLE";
  source: "AMFI";
  recommended: AmfiReconciliationCandidate | null;
  candidates: AmfiReconciliationCandidate[];
  requiresConfirmation: boolean;
  message: string;
}

export function normalizeMfIsin(value: string | null | undefined): string {
  return String(value ?? "").trim().toUpperCase();
}

export function isValidMfIsin(value: string | null | undefined): boolean {
  return /^INF[A-Z0-9]{9}$/.test(normalizeMfIsin(value));
}

export function classifyAmfiReconciliationDestination(
  schemeCategory: string | null | undefined,
  schemeType?: string | null,
  schemeName?: string | null,
): AmfiReconciliationDestination {
  const text = `${schemeCategory ?? ""} ${schemeType ?? ""}`.toLowerCase();
  // AMFI often categorizes gold feeder funds simply as "Other Scheme - FoF".
  // Only use the authoritative AMFI scheme name here, never an uploaded label.
  if (/\b(gold|silver|precious metals?|commodit(?:y|ies))\b/i.test(`${text} ${schemeName ?? ""}`)) {
    return "ALTERNATIVES";
  }
  if (/\b(equity|elss|sectoral|thematic|index fund|large cap|mid cap|small cap|focused|value fund|contra fund|dividend yield)\b/.test(text)) {
    return "MUTUAL_FUND";
  }
  if (/\b(debt|liquid|overnight|gilt|money market|duration|corporate bond|credit risk|banking and psu|floater|income fund|fixed maturity|low duration|ultra short|short duration|medium duration|long duration)\b/.test(text)) {
    return "SHORT_TERM_FUND";
  }
  return "REVIEW";
}

function normalizeAmfiReconciliationName(value: string | null | undefined): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/\bINCOME DISTRIBUTION CUM CAPITAL WITHDRAWAL\b/g, "IDCW")
    .replace(/\bDIVIDEND\b/g, "IDCW")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function toAmfiReconciliationCandidates(
  scheme: AmfiScheme,
  confidence: "EXACT" | "SUGGESTED",
  reasons: string[],
): AmfiReconciliationCandidate[] {
  const common = {
    schemeCode: scheme.code,
    schemeName: scheme.schemeName,
    navName: scheme.navName,
    category: scheme.schemeCategory,
    destination: classifyAmfiReconciliationDestination(scheme.schemeCategory, scheme.schemeType, scheme.schemeName),
    confidence,
    reasons,
  };
  return [
    scheme.isinGrowth ? { ...common, isin: normalizeMfIsin(scheme.isinGrowth), isinVariant: "GROWTH" as const } : null,
    scheme.isinPayout ? { ...common, isin: normalizeMfIsin(scheme.isinPayout), isinVariant: "PAYOUT" as const } : null,
    scheme.isinReinvestment ? { ...common, isin: normalizeMfIsin(scheme.isinReinvestment), isinVariant: "REINVESTMENT" as const } : null,
  ].filter((candidate): candidate is AmfiReconciliationCandidate => Boolean(candidate));
}

/**
 * Public reconciliation evidence from AMFI's scheme master. An exact ISIN is
 * authoritative; scheme-name results are suggestions and always require an
 * explicit reviewer confirmation.
 */
export function resolveAmfiReconciliationSchemeFromMaster(
  master: Map<string, AmfiScheme>,
  input: {
  isin?: string | null;
  schemeName?: string | null;
  },
): AmfiReconciliationLookup {
    const isin = normalizeMfIsin(input.isin);
    if (isValidMfIsin(isin)) {
      const exact = Array.from(master.values())
        .flatMap(scheme => toAmfiReconciliationCandidates(scheme, "EXACT", ["exact_isin"]))
        .filter(candidate => candidate.isin === isin);
      if (exact.length === 1) {
        return {
          status: "EXACT_ISIN",
          source: "AMFI",
          recommended: exact[0],
          candidates: exact,
          requiresConfirmation: exact[0].destination === "REVIEW",
          message: exact[0].destination === "REVIEW"
            ? "AMFI confirms the ISIN, but the destination needs review."
            : "AMFI confirms this exact ISIN and scheme category.",
        };
      }
      if (exact.length > 1) {
        return {
          status: "AMBIGUOUS",
          source: "AMFI",
          recommended: null,
          candidates: exact.slice(0, 8),
          requiresConfirmation: true,
          message: "More than one AMFI scheme record uses this ISIN. Choose the intended scheme.",
        };
      }
    }

    const name = normalizeAmfiReconciliationName(input.schemeName);
    if (!name) {
      return {
        status: "NOT_FOUND",
        source: "AMFI",
        recommended: null,
        candidates: [],
        requiresConfirmation: true,
        message: "Enter an ISIN or scheme name to search the AMFI scheme master.",
      };
    }
    const nameMatches = Array.from(master.values())
      .filter(scheme => {
        const schemeName = normalizeAmfiReconciliationName(scheme.schemeName);
        const navName = normalizeAmfiReconciliationName(scheme.navName);
        return name === schemeName || name === navName;
      })
      .flatMap(scheme => toAmfiReconciliationCandidates(scheme, "SUGGESTED", ["exact_normalized_scheme_name"]))
      .slice(0, 8);

    if (nameMatches.length === 1) {
      return {
        status: "SUGGESTED_NAME",
        source: "AMFI",
        recommended: nameMatches[0],
        candidates: nameMatches,
        requiresConfirmation: true,
        message: "AMFI has one exact name match. Confirm the ISIN and destination before applying it.",
      };
    }
    if (nameMatches.length > 1) {
      return {
        status: "AMBIGUOUS",
        source: "AMFI",
        recommended: null,
        candidates: nameMatches,
        requiresConfirmation: true,
        message: "The scheme name maps to multiple AMFI ISIN variants. Choose the exact plan and option.",
      };
    }
    return {
      status: "NOT_FOUND",
      source: "AMFI",
      recommended: null,
      candidates: [],
      requiresConfirmation: true,
      message: "No exact AMFI name or ISIN match was found. Enter the ISIN and review the destination.",
    };
}

export async function resolveAmfiReconciliationScheme(input: {
  isin?: string | null;
  schemeName?: string | null;
}): Promise<AmfiReconciliationLookup> {
  try {
    return resolveAmfiReconciliationSchemeFromMaster(await fetchAmfiSchemeMaster(), input);
  } catch (error) {
    console.error("[amfi] reconciliation lookup failed:", error);
    return {
      status: "UNAVAILABLE",
      source: "AMFI",
      recommended: null,
      candidates: [],
      requiresConfirmation: true,
      message: "The public AMFI catalogue is temporarily unavailable. Nothing can be confirmed until it is available.",
    };
  }
}

// Optional DB persistence so a fresh process (cold start after deploy or
// autoscale wake-up) can serve last-known NAVs instantly instead of falling
// back to statement values while the AMFI feed downloads.
type AmfiNavPersistence = {
  load: () => Promise<Record<string, AmfiNavEntry> | null | undefined>;
  save: (data: Record<string, AmfiNavEntry>) => Promise<void>;
  requestRefresh?: () => void;
};
let amfiNavPersistence: AmfiNavPersistence | null = null;
export function setAmfiNavPersistence(p: AmfiNavPersistence): void {
  amfiNavPersistence = p;
}

let amfiNavCache: { data: Map<string, AmfiNavEntry>; ts: number } | null = null;
let amfiNavFetchPromise: Promise<Map<string, AmfiNavEntry>> | null = null;
let amfiNavReadPromise: Promise<Map<string, AmfiNavEntry>> | null = null;
let amfiNavLastReadAt = 0;
const AMFI_PERSISTED_RECHECK_MS = 30_000;
const AMFI_PAGE_READ_BUDGET_MS = 1_500;
let amfiMasterCache: { data: Map<string, AmfiScheme>; ts: number } | null = null;
let amfiMasterFetchPromise: Promise<Map<string, AmfiScheme>> | null = null;

/**
 * Parse AMFI's NAVAll.txt feed.
 *
 * AMFI historically published six fields:
 *   Code;ISIN 1;ISIN 2;Scheme Name;NAV;Date
 *
 * It now publishes eight fields, with plan and option split out:
 *   Code;ISIN 1;ISIN 2;Scheme Name;Plan;Option;NAV;Date
 *
 * NAV and date are therefore read from the end of each row, while all fields
 * between the ISINs and NAV are retained in the searchable scheme name.
 */
export function parseAmfiNavAll(text: string): Map<string, AmfiNavEntry> {
  const navMap = new Map<string, AmfiNavEntry>();
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(";").map((part) => part.trim());
    if (parts.length < 6) continue;

    const code = parts[0];
    if (!/^\d+$/.test(code)) continue;

    const nav = Number.parseFloat(parts.at(-2) || "");
    if (!Number.isFinite(nav) || nav <= 0) continue;

    const schemeName = parts.slice(3, -2).filter(Boolean).join(" - ");
    if (!schemeName) continue;

    const isinGrowth = parts[1] || null;
    const isinDiv = parts[2] || null;
    navMap.set(code, {
      nav,
      date: parts.at(-1) || "",
      schemeName,
      isinGrowth: isinGrowth === "-" ? null : isinGrowth,
      isinDiv: isinDiv === "-" ? null : isinDiv,
    });
  }
  return navMap;
}

/**
 * The current NAV feed leaves plan/option blank for many legacy scheme codes.
 * Restore the full NAV identity from AMFI's scheme master using the immutable
 * scheme code, so Regular/Direct and Growth/IDCW matching stays strict.
 */
export function enrichAmfiNavSchemeMetadata(
  navMap: Map<string, AmfiNavEntry>,
  schemeMaster: Map<string, Pick<AmfiScheme, "navName" | "schemeName">>,
): Map<string, AmfiNavEntry> {
  for (const [code, entry] of navMap) {
    const master = schemeMaster.get(code);
    const fullName = master?.navName?.trim() || master?.schemeName?.trim();
    if (fullName) entry.schemeName = fullName;
  }
  return navMap;
}

/**
 * Return the persisted end-of-day AMFI NAV snapshot. Normal page requests
 * never contact AMFI; the scheduled end-of-day job opts into a live refresh.
 * Supports both AMFI's legacy six-column and current eight-column formats.
 */
export async function fetchAmfiCurrentNavs(
  options: {
    forceRefresh?: boolean;
    /** Display reads may use the dated last-good snapshot while persistence reloads. */
    allowCached?: boolean;
    assertCurrent?: () => void;
    persist?: (data: Record<string, AmfiNavEntry>) => Promise<void>;
  } = {},
): Promise<Map<string, AmfiNavEntry>> {
  if (!options.forceRefresh) {
    // Wake a bounded background worker after autoscale resumes. Never wait for
    // external providers on the page's persisted-cache read path.
    amfiNavPersistence?.requestRefresh?.();
    if (amfiNavReadPromise) return readAmfiSnapshotForPage(amfiNavReadPromise, options.allowCached);
    if (!amfiNavPersistence || Date.now() - amfiNavLastReadAt < AMFI_PERSISTED_RECHECK_MS) {
      return amfiNavCache?.data || new Map();
    }
    const cacheBeforeRead = amfiNavCache;
    amfiNavLastReadAt = Date.now();
    amfiNavReadPromise = (async () => {
      try {
        const saved = await amfiNavPersistence!.load();
        // A provider refresh that finished during this read takes precedence.
        if (amfiNavCache === cacheBeforeRead && saved && Object.keys(saved).length > 0) {
          amfiNavCache = { data: new Map(Object.entries(saved)), ts: Date.now() };
        }
      } catch (err: any) {
        console.warn("[amfi] Failed to load persisted NAV cache:", err?.message || err);
      }
      // Keep the last good snapshot on a failed/empty read, with its real dates.
      return amfiNavCache?.data || new Map<string, AmfiNavEntry>();
    })().finally(() => { amfiNavReadPromise = null; });
    return readAmfiSnapshotForPage(amfiNavReadPromise, options.allowCached);
  }
  if (amfiNavFetchPromise) return amfiNavFetchPromise;

  amfiNavFetchPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      let text: string;
      try {
        const res = await fetch(AMFI_NAV_ALL_URL, { signal: controller.signal });
        if (!res.ok) throw new Error(`AMFI NAVAll HTTP ${res.status}`);
        text = await res.text();
      } finally {
        clearTimeout(timeout);
      }
      options.assertCurrent?.();

      let navMap = parseAmfiNavAll(text);
      if (!navMap.size) throw new Error("AMFI returned no usable NAVs; keeping the previous snapshot");
      // AMFI's new eight-column NAV feed has blank plan/option fields on many
      // legacy rows. The companion scheme master restores that metadata by
      // exact scheme code; if it is unavailable, parsed feed names still work.
      const schemeMaster = await fetchAmfiSchemeMaster().catch(() => new Map<string, AmfiScheme>());
      enrichAmfiNavSchemeMetadata(navMap, schemeMaster);
      const through = new Date(Date.now()).toISOString().slice(0, 10);
      let previous = amfiNavCache?.data || new Map<string, AmfiNavEntry>();
      if (!previous.size && amfiNavPersistence) {
        const saved = await amfiNavPersistence.load();
        if (saved) previous = new Map(Object.entries(saved));
      }
      let history = new Map<string, AmfiNavEntry>();
      if ([...navMap.values()].some(entry => {
        const date = assetDateToIso(entry.date);
        return date && date > through;
      })) {
        try {
          history = await fetchCompletedAmfiHistory(through);
        } catch {
          console.warn("[amfi] Dated report unavailable; retaining completed saved observations");
        }
      }
      navMap = completedAmfiSnapshot(navMap, previous, history, through);
      options.assertCurrent?.();
      if (navMap.size > 0 && (options.persist || amfiNavPersistence)) {
        const obj: Record<string, AmfiNavEntry> = {};
        navMap.forEach((v, k) => { obj[k] = v; });
        if (options.persist) await options.persist(obj);
        else await amfiNavPersistence!.save(obj);
      }
      options.assertCurrent?.();
      amfiNavCache = { data: navMap, ts: Date.now() };
      console.log(`[amfi] Loaded ${navMap.size} current NAVs from AMFI`);
      return navMap;
    } catch (err: any) {
      if (err.name === "AbortError") {
        console.warn("[amfi] NAVAll.txt fetch timed out");
      } else {
        console.warn("[amfi] Failed to fetch NAVAll.txt:", err.message);
      }
      if (options.forceRefresh) throw err;
      // A failed scheduled refresh keeps the last persisted snapshot. Page
      // requests will not retry the external feed.
      if (!amfiNavCache && amfiNavPersistence) {
        try {
          const saved = await amfiNavPersistence.load();
          if (saved && Object.keys(saved).length > 0) {
            const m = new Map(Object.entries(saved));
            amfiNavCache = { data: m, ts: Date.now() };
            console.log(`[amfi] Serving ${m.size} NAVs from DB fallback`);
            return m;
          }
        } catch { /* fall through */ }
      }
      return amfiNavCache?.data ?? new Map();
    } finally {
      amfiNavFetchPromise = null;
    }
  })();

  return amfiNavFetchPromise;
}

/** Do not hold every wealth page behind a slow shared database cache read. */
async function readAmfiSnapshotForPage(
  pending: Promise<Map<string, AmfiNavEntry>>, allowCached?: boolean,
): Promise<Map<string, AmfiNavEntry>> {
  // Imports/reviews keep their existing awaited-read contract.
  if (!allowCached) return pending;
  if (amfiNavCache?.data.size) return amfiNavCache.data;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<Map<string, AmfiNavEntry>>(resolve => {
        timer = setTimeout(() => resolve(amfiNavCache?.data || new Map()), AMFI_PAGE_READ_BUDGET_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetch AMFI scheme master catalog.
 * Returns a Map<schemeCode, AmfiScheme>.  Cached for 24 hours.
 * CSV: AMC,Code,Scheme Name,Scheme Type,Scheme Category,NAV Name,Min Amount,Launch Date,Closure Date,ISIN...
 */
export async function fetchAmfiSchemeMaster(): Promise<Map<string, AmfiScheme>> {
  if (amfiMasterCache && Date.now() - amfiMasterCache.ts < AMFI_MASTER_CACHE_TTL) {
    return amfiMasterCache.data;
  }
  if (amfiMasterFetchPromise) return amfiMasterFetchPromise;

  amfiMasterFetchPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const res = await fetch(AMFI_SCHEME_MASTER_URL, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) throw new Error(`AMFI scheme master HTTP ${res.status}`);
      const text = await res.text();

      const masterMap = parseAmfiSchemeMasterCsv(text);
      amfiMasterCache = { data: masterMap, ts: Date.now() };
      console.log(`[amfi] Loaded ${masterMap.size} schemes from AMFI master catalog`);
      return masterMap;
    } catch (err: any) {
      if (err.name === "AbortError") {
        console.warn("[amfi] Scheme master fetch timed out");
      } else {
        console.warn("[amfi] Failed to fetch scheme master:", err.message);
      }
      return amfiMasterCache?.data ?? new Map();
    } finally {
      amfiMasterFetchPromise = null;
    }
  })();

  return amfiMasterFetchPromise;
}

export function parseAmfiSchemeMasterCsv(text: string): Map<string, AmfiScheme> {
  const masterMap = new Map<string, AmfiScheme>();
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // AMFI does not quote fields in this file. Its final header is malformed:
    // payout/growth and reinvestment ISINs are concatenated in one column.
    const parts = line.split(',');
    if (parts.length < 8) continue;
    const code = parts[1].trim();
    if (!code || !/^\d+$/.test(code)) continue;
    const navName = parts[5].trim();
    const isinTokens = (parts.length > 9 ? parts[9] : '').match(/INF[A-Z0-9]{9}/g) ?? [];
    const isIdcw = /\b(?:IDCW|DIVIDEND)\b|income distribution cum capital withdrawal/i.test(navName);
    const isGrowth = /\b(?:GROWTH|CUMULATIVE)\b/i.test(navName) && !isIdcw;
    masterMap.set(code, {
      amc: parts[0].trim(),
      code,
      schemeName: parts[2].trim(),
      schemeType: parts[3].trim(),
      schemeCategory: parts[4].trim(),
      navName,
      launchDate: parts[7].trim(),
      isinGrowth: isGrowth ? isinTokens[0] ?? null : null,
      isinPayout: isIdcw ? isinTokens[0] ?? null : null,
      isinReinvestment: isIdcw ? isinTokens[1] ?? null : null,
    });
  }
  return masterMap;
}

/**
 * Get the current NAV for a single scheme from AMFI.
 * Faster than mfapi.in for just the latest NAV; returns null if unavailable.
 */
export async function getAmfiLatestNav(schemeCode: string): Promise<AmfiNavEntry | null> {
  const navMap = await fetchAmfiCurrentNavs();
  return navMap.get(schemeCode) ?? null;
}

/**
 * Lookup a scheme by ISIN across the AMFI current NAV file.
 * Returns the matching AmfiNavEntry or null.
 */
export async function getAmfiNavByIsin(isin: string): Promise<(AmfiNavEntry & { schemeCode: string }) | null> {
  const navMap = await fetchAmfiCurrentNavs();
  for (const [code, entry] of navMap) {
    if (entry.isinGrowth === isin || entry.isinDiv === isin) {
      return { ...entry, schemeCode: code };
    }
  }
  return null;
}

/**
 * Get metadata for a scheme from AMFI catalog (AMC, category, launch date).
 */
export async function getAmfiSchemeInfo(schemeCode: string): Promise<AmfiScheme | null> {
  const master = await fetchAmfiSchemeMaster();
  return master.get(schemeCode) ?? null;
}
