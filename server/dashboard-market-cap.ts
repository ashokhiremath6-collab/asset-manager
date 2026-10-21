import { inArray } from "drizzle-orm";
import { db } from "./db";
import { securityMaster, screenerMetrics } from "@shared/schema";
import { buildDashboardMarketCap, type MarketCapPosition, type MarketCapBucket } from "@shared/dashboard-market-cap";
import { classifyMarketCap, detectMarket } from "./financial-data";
import { getCompanyTickerMap } from "./seed-entities";
import type { HealthAccountEvidence } from "./portfolio-health-store";

type PublicReferences = {
  companies: { name: string; ticker?: string | null; market?: string | null }[];
  metrics: { ticker?: string | null; market?: string | null; metrics?: { marketCap?: number | null } | null }[];
};

/** Reweight stored public classifications against this exact Dashboard reading.
 * Navigation never starts an unbounded external lookup or revalues holdings.
 */
export async function loadDashboardMarketCap(
  classes: Record<string, number>, total: number, evidence: HealthAccountEvidence[], references: PublicReferences,
) {
  const relevant = evidence.filter(account => account.assetClass === "Direct Equity" || account.assetClass === "LRS");
  const securities = await db.select({
    id: securityMaster.id, isin: securityMaster.normalizedIsin, ticker: securityMaster.providerTicker, market: securityMaster.market,
  }).from(securityMaster);
  const names = new Map<string, { ticker: string; market?: string | null } | null>();
  const addName = (name: string, ticker: string, market?: string | null) => {
    const key = name.trim().toUpperCase();
    if (names.has(key) && names.get(key)?.ticker !== ticker) names.set(key, null);
    else if (!names.has(key)) names.set(key, { ticker, market });
  };
  for (const company of references.companies) if (company.ticker) addName(company.name, company.ticker, company.market);
  for (const [name, ticker] of Object.entries(getCompanyTickerMap())) if (!names.has(name.toUpperCase())) addName(name, ticker);
  const byId = new Map(securities.map(row => [row.id, row]));
  const byIsin = new Map(securities.filter(row => row.isin).map(row => [row.isin!, row]));
  const resolved = relevant.flatMap(account => account.positions.map(row => {
    const security = row.securityId ? byId.get(row.securityId) : row.isin ? byIsin.get(String(row.isin).toUpperCase()) : null;
    const name = row.name || row.companyName || "Recorded stock";
    const named = names.get(String(name).trim().toUpperCase());
    const ticker = row.ticker || security?.ticker || named?.ticker || null;
    return { account, row, name, ticker, market: row.market || security?.market || named?.market || (ticker ? detectMarket(ticker) : null) };
  }));
  const tickers = [...new Set(resolved.map(row => row.ticker).filter((ticker): ticker is string => !!ticker))];
  const publicRows = tickers.length ? await db.select({
    ticker: screenerMetrics.ticker, marketCapBucket: screenerMetrics.marketCapBucket,
  }).from(screenerMetrics).where(inArray(screenerMetrics.ticker, tickers)) : [];
  const buckets = new Map(publicRows.map(row => [row.ticker.toUpperCase(), row.marketCapBucket]));
  const metrics = new Map(references.metrics.filter(row => row.ticker).map(row => [row.ticker!.toUpperCase(), row]));
  const direct: MarketCapPosition[] = [], lrs: MarketCapPosition[] = [];
  for (const { account, row, name, ticker, market } of resolved) {
    const cached = ticker ? metrics.get(ticker.toUpperCase()) : null;
    const cap = cached?.metrics?.marketCap;
    const rawBucket = cap != null && Number.isFinite(cap) && cap > 0
      ? classifyMarketCap(cap, cached?.market || market)
      : ticker ? buckets.get(ticker.toUpperCase()) : null;
    const publicBucket = ["Large Cap", "Mid Cap", "Small Cap"].includes(rawBucket || "") ? rawBucket as MarketCapBucket : null;
    // These projections already contain the authoritative INR conversion.
    const valueInr = typeof row.currentValueInr === "number" && Number.isFinite(row.currentValueInr)
      ? row.currentValueInr : 0;
    const position: MarketCapPosition = {
      name, valueInr, investmentType: row.investmentType, publicBucket,
      publicSource: publicBucket ? `Stored public market-cap data: ${ticker}` : null,
      publishedAllocation: row.rawDataJson?.marketCapAllocation || row.rawRowJson?.marketCapAllocation || null,
    };
    (account.assetClass === "LRS" ? lrs : direct).push(position);
  }
  return buildDashboardMarketCap(classes, total, direct, lrs);
}
