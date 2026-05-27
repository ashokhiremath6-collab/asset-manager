import YahooFinanceDefault from "yahoo-finance2";
import { db } from "./db";
import { screenerUniverse, screenerMetrics, type InsertScreenerUniverse } from "@shared/schema";
import { eq, desc, and, sql } from "drizzle-orm";
import fs from "fs";
import path from "path";

const YahooFinance = (YahooFinanceDefault as any).default || YahooFinanceDefault;
const yahoo = new YahooFinance();

const SCAN_TIMEOUT_MS = 12000;
const SCAN_CONCURRENCY = 8;

interface ScanProgress {
  running: boolean;
  total: number;
  completed: number;
  failed: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  lastError: string | null;
}

const progress: ScanProgress = {
  running: false,
  total: 0,
  completed: 0,
  failed: 0,
  startedAt: null,
  finishedAt: null,
  lastError: null,
};

export function getScanProgress(): ScanProgress {
  return { ...progress };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    p,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

function loadJsonList(file: string): { ticker: string; name: string }[] {
  try {
    const full = path.join(process.cwd(), "server", "data", file);
    const raw = fs.readFileSync(full, "utf-8");
    return JSON.parse(raw);
  } catch (e: any) {
    console.error(`[screener] Failed to load ${file}:`, e.message);
    return [];
  }
}

export async function seedScreenerUniverse(): Promise<{ inserted: number; total: number }> {
  const sp = loadJsonList("sp500.json").map((r) => ({
    ticker: r.ticker.toUpperCase(),
    name: r.name,
    exchange: "US",
    country: "US",
    source: "sp500",
  }));
  const nifty = loadJsonList("nifty500.json").map((r) => ({
    ticker: r.ticker.toUpperCase(),
    name: r.name,
    exchange: "NSE",
    country: "India",
    source: "nifty500",
  }));
  const all: InsertScreenerUniverse[] = [...sp, ...nifty];
  let inserted = 0;
  for (const row of all) {
    try {
      await db
        .insert(screenerUniverse)
        .values(row)
        .onConflictDoUpdate({
          target: screenerUniverse.ticker,
          set: { name: row.name, exchange: row.exchange, country: row.country, source: row.source, updatedAt: new Date() },
        });
      inserted++;
    } catch (e: any) {
      console.error(`[screener-seed] ${row.ticker}:`, e.message);
    }
  }
  return { inserted, total: all.length };
}

function marketCapBucket(mc: number | null | undefined, country: string | null | undefined): string | null {
  if (!mc) return null;
  if (country === "India") {
    if (mc >= 50000 * 1e7) return "Large";
    if (mc >= 8500 * 1e7) return "Mid";
    return "Small";
  }
  if (mc >= 10e9) return "Large";
  if (mc >= 2e9) return "Mid";
  return "Small";
}

async function scanTicker(
  ticker: string,
  name: string,
  country: string | null,
  exchange: string | null,
): Promise<void> {
  try {
    const summaryResult = await withTimeout(
      yahoo.quoteSummary(ticker, {
        modules: ["price", "summaryDetail", "defaultKeyStatistics", "financialData", "earningsTrend", "recommendationTrend", "assetProfile", "summaryProfile"],
      }),
      SCAN_TIMEOUT_MS,
    );

    if (!summaryResult) {
      await db
        .insert(screenerMetrics)
        .values({
          ticker,
          name,
          exchange,
          country,
          scanError: "timeout",
          lastScannedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: screenerMetrics.ticker,
          set: { scanError: "timeout", lastScannedAt: new Date() },
        });
      progress.failed++;
      return;
    }

    const s: any = summaryResult;
    const price = s.price || {};
    const sd = s.summaryDetail || {};
    const ks = s.defaultKeyStatistics || {};
    const fd = s.financialData || {};
    const et = s.earningsTrend || {};
    const rt = s.recommendationTrend || {};

    const currentPrice = fd.currentPrice || price.regularMarketPrice || null;
    const targetMean = fd.targetMeanPrice || null;
    const numAnalysts = fd.numberOfAnalystOpinions || null;
    const forwardPE = sd.forwardPE || ks.forwardPE || null;
    const trailingPE = sd.trailingPE || null;
    const peg = ks.pegRatio || null;
    const revenueGrowth = fd.revenueGrowth || null;
    const marketCap = price.marketCap || sd.marketCap || null;
    const ap = s.assetProfile || {};
    const sp = s.summaryProfile || {};
    const sector = ap.sector || sp.sector || price.sector || null;
    const industry = ap.industry || sp.industry || price.industry || null;
    const currency = price.currency || sd.currency || null;

    let epsGrowthNextYear: number | null = null;
    const trends = Array.isArray(et.trend) ? et.trend : [];
    const yearTrend = trends.find((t: any) => t.period === "+1y");
    if (yearTrend?.earningsEstimate?.growth != null) {
      epsGrowthNextYear = yearTrend.earningsEstimate.growth;
    }

    let earningsSurprises = 0;
    for (const t of trends) {
      const est = t.earningsEstimate?.avg;
      const act = t.epsActual;
      if (typeof est === "number" && typeof act === "number" && act > est) earningsSurprises++;
    }

    const targetUpside =
      targetMean != null && currentPrice != null && currentPrice > 0
        ? (targetMean - currentPrice) / currentPrice
        : null;

    // Historical returns via chart
    let return1m: number | null = null;
    let return3m: number | null = null;
    try {
      const period1 = new Date();
      period1.setMonth(period1.getMonth() - 4);
      const chart: any = await withTimeout(
        yahoo.chart(ticker, { period1, interval: "1d" } as any),
        SCAN_TIMEOUT_MS,
      );
      const quotes = chart?.quotes || [];
      if (quotes.length > 0 && currentPrice) {
        const findPrice = (daysAgo: number) => {
          const target = new Date();
          target.setDate(target.getDate() - daysAgo);
          let best: any = null;
          let bestDiff = Infinity;
          for (const q of quotes) {
            const d = new Date(q.date).getTime();
            const diff = Math.abs(d - target.getTime());
            if (diff < bestDiff && q.close) {
              bestDiff = diff;
              best = q;
            }
          }
          return best?.close ?? null;
        };
        const p1m = findPrice(30);
        const p3m = findPrice(90);
        if (p1m) return1m = (currentPrice - p1m) / p1m;
        if (p3m) return3m = (currentPrice - p3m) / p3m;
      }
    } catch {}

    await db
      .insert(screenerMetrics)
      .values({
        ticker,
        name,
        exchange,
        country,
        sector,
        industry,
        currency,
        marketCap,
        marketCapBucket: marketCapBucket(marketCap, country),
        price: currentPrice,
        forwardPE,
        trailingPE,
        peg,
        epsGrowthNextYear,
        revenueGrowthTtm: revenueGrowth,
        numAnalysts,
        targetMean,
        targetUpsidePct: targetUpside,
        earningsSurprises,
        return1m,
        return3m,
        lastScannedAt: new Date(),
        scanError: null,
      })
      .onConflictDoUpdate({
        target: screenerMetrics.ticker,
        set: {
          name,
          exchange,
          country,
          sector,
          industry,
          currency,
          marketCap,
          marketCapBucket: marketCapBucket(marketCap, country),
          price: currentPrice,
          forwardPE,
          trailingPE,
          peg,
          epsGrowthNextYear,
          revenueGrowthTtm: revenueGrowth,
          numAnalysts,
          targetMean,
          targetUpsidePct: targetUpside,
          earningsSurprises,
          return1m,
          return3m,
          lastScannedAt: new Date(),
          scanError: null,
        },
      });
    progress.completed++;
  } catch (e: any) {
    progress.failed++;
    progress.lastError = e.message;
    try {
      await db
        .insert(screenerMetrics)
        .values({ ticker, name, exchange, country, scanError: e.message?.slice(0, 200) || "error", lastScannedAt: new Date() })
        .onConflictDoUpdate({
          target: screenerMetrics.ticker,
          set: { scanError: e.message?.slice(0, 200) || "error", lastScannedAt: new Date() },
        });
    } catch {}
  }
}

function percentileRanks(values: (number | null)[]): (number | null)[] {
  const valid: { idx: number; v: number }[] = [];
  values.forEach((v, idx) => {
    if (typeof v === "number" && isFinite(v)) valid.push({ idx, v });
  });
  if (valid.length === 0) return values.map(() => null);
  valid.sort((a, b) => a.v - b.v);
  const out: (number | null)[] = values.map(() => null);
  valid.forEach((entry, rank) => {
    out[entry.idx] = (rank / Math.max(valid.length - 1, 1)) * 100;
  });
  return out;
}

function inverseRanks(values: (number | null)[]): (number | null)[] {
  const ranks = percentileRanks(values);
  return ranks.map((r) => (r == null ? null : 100 - r));
}

function avgScore(parts: (number | null)[]): number | null {
  const valid = parts.filter((v): v is number => typeof v === "number" && isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function _bustCacheOnWrite() { try { invalidateOpportunityCache(); } catch {} }

export async function recomputeScores(): Promise<{ updated: number }> {
  const rows = await db.select().from(screenerMetrics);
  if (rows.length === 0) return { updated: 0 };

  // Growth sub-components
  const epsGrowthRanks = percentileRanks(rows.map((r) => r.epsGrowthNextYear));
  const revGrowthRanks = percentileRanks(rows.map((r) => r.revenueGrowthTtm));
  const surpriseRanks = percentileRanks(rows.map((r) => r.earningsSurprises));

  // Value sub-components (lower is better, so invert)
  // forward PE: rank within sector
  const sectorGroups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    if (r.sector && typeof r.forwardPE === "number" && r.forwardPE > 0) {
      if (!sectorGroups.has(r.sector)) sectorGroups.set(r.sector, []);
      sectorGroups.get(r.sector)!.push(i);
    }
  });
  const fwdPeSectorRanks: (number | null)[] = rows.map(() => null);
  for (const [, idxs] of sectorGroups) {
    if (idxs.length < 2) continue;
    const subset = idxs.map((i) => rows[i].forwardPE!);
    const subsetRanks = inverseRanks(subset);
    idxs.forEach((origIdx, k) => {
      fwdPeSectorRanks[origIdx] = subsetRanks[k];
    });
  }
  // Fallback for rows without sector match: global inverse rank
  const fwdPeGlobalInv = inverseRanks(rows.map((r) => (typeof r.forwardPE === "number" && r.forwardPE > 0 ? r.forwardPE : null)));
  for (let i = 0; i < rows.length; i++) {
    if (fwdPeSectorRanks[i] == null) fwdPeSectorRanks[i] = fwdPeGlobalInv[i];
  }

  const pegInv = inverseRanks(rows.map((r) => (typeof r.peg === "number" && r.peg > 0 ? r.peg : null)));
  const upsideRanks = percentileRanks(rows.map((r) => r.targetUpsidePct));

  // Momentum
  const r1mRanks = percentileRanks(rows.map((r) => r.return1m));
  const r3mRanks = percentileRanks(rows.map((r) => r.return3m));

  let updated = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const growth = avgScore([epsGrowthRanks[i], revGrowthRanks[i], surpriseRanks[i]]);
    const value = avgScore([fwdPeSectorRanks[i], pegInv[i], upsideRanks[i]]);
    const momentum = avgScore([r1mRanks[i], r3mRanks[i]]);

    // Composite: renormalize if any sub-score missing
    const parts: { score: number; weight: number }[] = [];
    if (growth != null) parts.push({ score: growth, weight: 0.5 });
    if (value != null) parts.push({ score: value, weight: 0.4 });
    if (momentum != null) parts.push({ score: momentum, weight: 0.1 });
    let composite: number | null = null;
    if (parts.length > 0) {
      const totalW = parts.reduce((a, b) => a + b.weight, 0);
      composite = parts.reduce((a, b) => a + b.score * b.weight, 0) / totalW;
    }

    await db
      .update(screenerMetrics)
      .set({ growthScore: growth, valueScore: value, momentumScore: momentum, compositeScore: composite })
      .where(eq(screenerMetrics.ticker, r.ticker));
    updated++;
  }
  return { updated };
}

export async function runFullScan(): Promise<void> {
  if (progress.running) {
    console.log("[screener] Scan already running, skip");
    return;
  }
  const universe = await db.select().from(screenerUniverse);
  if (universe.length === 0) {
    console.log("[screener] Universe empty — running seed first");
    await seedScreenerUniverse();
  }
  const all = await db.select().from(screenerUniverse);
  progress.running = true;
  progress.total = all.length;
  progress.completed = 0;
  progress.failed = 0;
  progress.startedAt = new Date();
  progress.finishedAt = null;
  progress.lastError = null;

  console.log(`[screener] Starting scan of ${all.length} tickers, concurrency=${SCAN_CONCURRENCY}`);

  let cursor = 0;
  async function worker() {
    while (cursor < all.length) {
      const idx = cursor++;
      const row = all[idx];
      await scanTicker(row.ticker, row.name, row.country, row.exchange);
      if ((progress.completed + progress.failed) % 50 === 0) {
        console.log(`[screener] progress ${progress.completed + progress.failed}/${all.length}`);
      }
    }
  }
  await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, () => worker()));

  console.log(`[screener] Scan done. completed=${progress.completed} failed=${progress.failed}. Computing scores…`);
  try {
    const { updated } = await recomputeScores();
    console.log(`[screener] Scored ${updated} rows`);
  } catch (e: any) {
    console.error("[screener] scoring failed:", e.message);
    progress.lastError = e.message;
  }
  progress.running = false;
  progress.finishedAt = new Date();
}

export interface OpportunityRow {
  ticker: string;
  name: string | null;
  exchange: string | null;
  country: string | null;
  sector: string | null;
  industry: string | null;
  currency: string | null;
  marketCap: number | null;
  marketCapBucket: string | null;
  price: number | null;
  forwardPE: number | null;
  trailingPE: number | null;
  peg: number | null;
  epsGrowthNextYear: number | null;
  revenueGrowthTtm: number | null;
  numAnalysts: number | null;
  targetMean: number | null;
  targetUpsidePct: number | null;
  return1m: number | null;
  return3m: number | null;
  growthScore: number | null;
  valueScore: number | null;
  momentumScore: number | null;
  compositeScore: number | null;
  lastScannedAt: Date | null;
}

const SORTABLE_COLUMNS: Record<string, any> = {
  ticker: screenerMetrics.ticker,
  marketCap: screenerMetrics.marketCap,
  price: screenerMetrics.price,
  forwardPE: screenerMetrics.forwardPE,
  peg: screenerMetrics.peg,
  epsGrowthNextYear: screenerMetrics.epsGrowthNextYear,
  revenueGrowthTtm: screenerMetrics.revenueGrowthTtm,
  numAnalysts: screenerMetrics.numAnalysts,
  targetUpsidePct: screenerMetrics.targetUpsidePct,
  growthScore: screenerMetrics.growthScore,
  valueScore: screenerMetrics.valueScore,
  momentumScore: screenerMetrics.momentumScore,
  compositeScore: screenerMetrics.compositeScore,
};

const OPPORTUNITY_CACHE_TTL_MS = 60_000;
const opportunityCache = new Map<string, { ts: number; rows: OpportunityRow[] }>();

export function invalidateOpportunityCache(): void {
  opportunityCache.clear();
}

export async function getOpportunities(filters: {
  country?: string;
  sector?: string;
  bucket?: string;
  minAnalysts?: number;
  minEpsGrowth?: number;
  maxPeg?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
} = {}): Promise<OpportunityRow[]> {
  const sortBy = filters.sortBy && SORTABLE_COLUMNS[filters.sortBy] ? filters.sortBy : "compositeScore";
  const sortDir = filters.sortDir === "asc" ? "asc" : "desc";
  const cacheKey = JSON.stringify({ ...filters, sortBy, sortDir });
  const cached = opportunityCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < OPPORTUNITY_CACHE_TTL_MS) {
    return cached.rows;
  }

  const conds: any[] = [];
  if (filters.country && filters.country !== "All") conds.push(eq(screenerMetrics.country, filters.country));
  if (filters.sector && filters.sector !== "All") conds.push(eq(screenerMetrics.sector, filters.sector));
  if (filters.bucket && filters.bucket !== "All") conds.push(eq(screenerMetrics.marketCapBucket, filters.bucket));
  if (filters.minAnalysts != null) conds.push(sql`${screenerMetrics.numAnalysts} >= ${filters.minAnalysts}`);
  if (filters.minEpsGrowth != null) conds.push(sql`${screenerMetrics.epsGrowthNextYear} >= ${filters.minEpsGrowth}`);
  if (filters.maxPeg != null) conds.push(sql`${screenerMetrics.peg} <= ${filters.maxPeg}`);

  const sortCol = SORTABLE_COLUMNS[sortBy];
  const orderExpr = sortDir === "asc"
    ? sql`${sortCol} ASC NULLS LAST`
    : sql`${sortCol} DESC NULLS LAST`;

  const base = db.select().from(screenerMetrics);
  const query = conds.length > 0
    ? base.where(and(...conds)).orderBy(orderExpr)
    : base.orderBy(orderExpr);
  const rows = (await query) as OpportunityRow[];

  opportunityCache.set(cacheKey, { ts: Date.now(), rows });
  return rows;
}

export async function getLastFullRefreshAt(): Promise<Date | null> {
  const rows = await db
    .select({ ts: screenerMetrics.lastScannedAt })
    .from(screenerMetrics)
    .orderBy(desc(screenerMetrics.lastScannedAt))
    .limit(1);
  return rows[0]?.ts ?? null;
}
