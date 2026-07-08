// Performance Scorecard engine
// ─────────────────────────────
// Builds one consolidated, tenant-scoped comparison of our equity book
// (Mutual Funds, PMS, Direct Equity, LRS/foreign, IIFL) against the major
// market indexes (Nifty 50 / 100 / 500 TRI, Midcap 150 TRI, Smallcap 250 TRI)
// across 1M / 3M / 1Y / 3Y / 5Y + Since Inception.
//
// Comparison basis is TWRR (point-to-point for <=1y, CAGR for >1y) computed
// from total-return series — mutual-fund/index NAVs (growth option ≈ TRI) and
// dividend-adjusted stock prices — so it is apples-to-apples with the TRI
// indexes. XIRR is surfaced only as an extra context column, never as the
// comparison basis. Young funds (age < period) yield "—" for that period, and
// blended bucket returns renormalise weights over the constituents that
// actually have data for each period (never penalising a young fund with a
// zero contribution).

import { storage } from "./storage";
import { fetchNavHistory, searchAndMatchScheme } from "./mf-data";
import { resolveYahooTicker, getExchangeRate } from "./financial-data";
import { bestSeedMatch, buildSeedNorms } from "./pmsMatch";
import YahooFinanceDefault from "yahoo-finance2";

// yahoo-finance2 v3 requires an instance (the default export is a class, not a
// singleton). Lazily construct one and reuse it for all chart fetches.
const YahooFinance = (YahooFinanceDefault as any).default || YahooFinanceDefault;
let _yahoo: any = null;
function getYahoo() {
  if (!_yahoo) _yahoo = new YahooFinance();
  return _yahoo;
}

const MS_DAY = 24 * 60 * 60 * 1000;
const YEAR_MS = 365.25 * MS_DAY;

export interface PeriodReturns {
  r1m: number | null;
  r3m: number | null;
  r1y: number | null;
  r3y: number | null;
  r5y: number | null;
  rSI: number | null;
  ageYears: number | null;
  inceptionMs: number | null;
}

const EMPTY_RETURNS = (): PeriodReturns => ({
  r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null, ageYears: null, inceptionMs: null,
});

interface Point { t: number; v: number } // epoch ms + value, stored newest-first

const PERIOD_KEYS = ["r1m", "r3m", "r1y", "r3y", "r5y"] as const;
type PeriodKey = typeof PERIOD_KEYS[number];
const PERIOD_YEARS: Record<PeriodKey, number> = { r1m: 1 / 12, r3m: 0.25, r1y: 1, r3y: 3, r5y: 5 };
// Max drift (days) between the target lookback date and the nearest data point
// before the period is suppressed (avoids inflated figures from data gaps).
const TOL_DAYS: Record<PeriodKey, number> = { r1m: 12, r3m: 20, r1y: 45, r3y: 75, r5y: 90 };

function parseNavDate(dateStr: string): Date {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    const day = parseInt(parts[0]);
    const monthStr = parts[1];
    const year = parseInt(parts[2]);
    const months: Record<string, number> = {
      "01": 0, "02": 1, "03": 2, "04": 3, "05": 4, "06": 5,
      "07": 6, "08": 7, "09": 8, "10": 9, "11": 10, "12": 11,
      Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
      Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
    };
    const month = months[monthStr] ?? parseInt(monthStr) - 1;
    return new Date(year, month, day);
  }
  return new Date(dateStr);
}

function onOrBefore(points: Point[], targetMs: number): Point | null {
  for (const p of points) if (p.t <= targetMs) return p;
  return null;
}

// Computes period returns from a newest-first total-return series.
function periodReturns(points: Point[]): PeriodReturns {
  const out = EMPTY_RETURNS();
  if (!points || points.length < 2) return out;
  const latest = points[0];
  const oldest = points[points.length - 1];
  if (latest.v <= 0) return out;
  const ageYears = (latest.t - oldest.t) / YEAR_MS;
  out.ageYears = ageYears;
  out.inceptionMs = oldest.t;

  const targetFor = (key: PeriodKey): number => {
    const d = new Date(latest.t);
    if (key === "r1m") d.setMonth(d.getMonth() - 1);
    else if (key === "r3m") d.setMonth(d.getMonth() - 3);
    else if (key === "r1y") d.setFullYear(d.getFullYear() - 1);
    else if (key === "r3y") d.setFullYear(d.getFullYear() - 3);
    else if (key === "r5y") d.setFullYear(d.getFullYear() - 5);
    return d.getTime();
  };

  for (const key of PERIOD_KEYS) {
    const py = PERIOD_YEARS[key];
    // Young-fund gate: require the series to actually span the period.
    const slack = py <= 0.25 ? 0.02 : 0.08;
    if (ageYears < py - slack) continue;
    const tgt = targetFor(key);
    const hit = onOrBefore(points, tgt);
    if (!hit || hit.v <= 0) continue;
    const gapDays = (tgt - hit.t) / MS_DAY;
    if (gapDays > TOL_DAYS[key]) continue;
    const years = (latest.t - hit.t) / YEAR_MS;
    out[key] = years <= 1.0001
      ? ((latest.v - hit.v) / hit.v) * 100
      : (Math.pow(latest.v / hit.v, 1 / years) - 1) * 100;
  }

  if (oldest.v > 0 && ageYears > 0.02) {
    out.rSI = ageYears <= 1.0001
      ? ((latest.v - oldest.v) / oldest.v) * 100
      : (Math.pow(latest.v / oldest.v, 1 / ageYears) - 1) * 100;
  }
  return out;
}

async function navSeries(schemeCode: string): Promise<Point[]> {
  const data = await fetchNavHistory(schemeCode);
  if (!data?.data?.length) return [];
  return data.data
    .map((e: any) => ({ t: parseNavDate(e.date).getTime(), v: parseFloat(e.nav) }))
    .filter((p: Point) => !isNaN(p.t) && p.v > 0);
}

const chartCache = new Map<string, { pts: Point[]; ts: number }>();
const CHART_TTL = 6 * 60 * 60 * 1000;
async function priceSeries(symbol: string): Promise<Point[]> {
  const key = symbol.toUpperCase();
  const cached = chartCache.get(key);
  if (cached && Date.now() - cached.ts < CHART_TTL) return cached.pts;
  try {
    const yf = getYahoo();
    const period1 = new Date(Date.now() - 5.4 * YEAR_MS);
    const res: any = await Promise.race([
      yf.chart(symbol, { period1, interval: "1d" } as any, { validateResult: false } as any),
      new Promise((_, rej) => setTimeout(() => rej(new Error("chart timeout")), 15000)),
    ]);
    const quotes: any[] = res?.quotes || [];
    const pts: Point[] = quotes
      .filter((q) => q?.date && (q.adjclose ?? q.close))
      .map((q) => ({ t: new Date(q.date).getTime(), v: (q.adjclose ?? q.close) as number }))
      .filter((p) => p.v > 0)
      .sort((a, b) => b.t - a.t);
    chartCache.set(key, { pts, ts: Date.now() });
    return pts;
  } catch (err: any) {
    console.error(`[scorecard] chart fetch failed for ${symbol}: ${err?.message || err}`);
    return [];
  }
}

// Converts a local-currency price series to INR using a historical FX series,
// so foreign/LRS returns include the currency effect and are apples-to-apples
// with the INR-denominated TRI benchmarks. Both series are newest-first.
function toInrSeries(price: Point[], fx: Point[]): Point[] {
  if (!fx.length) return price;
  const out: Point[] = [];
  for (const p of price) {
    const f = onOrBefore(fx, p.t);
    if (f && f.v > 0) out.push({ t: p.t, v: p.v * f.v });
  }
  return out;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length || 1) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

export interface Constituent {
  name: string;
  valueInr: number;
  returns: PeriodReturns;
  xirr: number | null;
  young: boolean; // constituent age < 3 years
  gainPct?: number | null; // PMS (real): cumulative gain since invested (current vs cost)
  invested?: number | null; // PMS (real): total cost / invested amount
  historyPoints?: number; // PMS (real): # of dated snapshots available for period returns
  matched?: boolean; // PMS only: whether the portfolio matched a catalog scheme
  matchedName?: string; // PMS only: the catalog scheme it matched to (for transparency)
  portfolioId?: string; // PMS only: portfolio id, so the UI can set a manual override
  matchedSchemeId?: string; // PMS only: catalog scheme id currently resolved (auto or manual)
  manualMatch?: boolean; // PMS only: true when resolved via a manual override, not fuzzy match
  source?: string; // PMS only: provenance of the catalog returns (e.g. "PMS AIF World QRC")
  asOfDate?: string; // PMS only: as-of date of the catalog returns (e.g. "2025-12-31")
}

export interface BucketRow {
  key: string;
  label: string;
  valueInr: number;
  weightPct: number;
  returns: PeriodReturns;
  returnsGross?: PeriodReturns; // PMS Universe: gross-of-fees returns (returns = net)
  xirr: number | null;
  coverage: { total: number; withData: number; matched?: number };
  constituents: Constituent[];
  gainPct?: number | null; // PMS (real): value-weighted cumulative gain since invested
  reference?: boolean; // true = reference-only row, excluded from the Total Equity Book
  asOfDate?: string;   // PMS Universe: "as of" date of the QRC report data
}

function isYoung(r: PeriodReturns): boolean {
  return r.ageYears != null && r.ageYears < 3;
}

// Value-weighted blend across constituents, renormalising per period over the
// constituents that have a value for that period.
function blend(items: { w: number; r: PeriodReturns; xirr: number | null }[]): { returns: PeriodReturns; xirr: number | null } {
  const out = EMPTY_RETURNS();
  for (const key of [...PERIOD_KEYS, "rSI"] as (keyof PeriodReturns)[]) {
    let wsum = 0, acc = 0;
    for (const it of items) {
      const val = it.r[key] as number | null;
      if (val != null && it.w > 0) { acc += val * it.w; wsum += it.w; }
    }
    if (wsum > 0) (out[key] as number) = acc / wsum;
  }
  let xw = 0, xa = 0;
  for (const it of items) {
    if (it.xirr != null && it.w > 0) { xa += it.xirr * it.w; xw += it.w; }
  }
  return { returns: out, xirr: xw > 0 ? xa / xw : null };
}

function parseSnapshotDateMs(s: string | null | undefined): number {
  if (!s) return 0;
  const t = Date.parse(String(s).replace(/-/g, " "));
  return Number.isNaN(t) ? 0 : t;
}

// Latest-snapshot holdings for the given portfolio types, deduped across
// shared-group users (same as the dashboard) keeping the newest snapshot.
async function portfolioHoldings(tenantId: string, types: string[]) {
  const ports = (await storage.getPortfolios(undefined, tenantId)).filter((p: any) => types.includes(p.type));
  // Resolve each portfolio's latest snapshot first, then dedupe by
  // type+name+entity keeping the one with the NEWEST snapshot (matching the
  // dashboard) — never the oldest createdAt record.
  const withSnap: { portfolio: any; latest: any; snapshotMs: number }[] = [];
  for (const p of ports) {
    const snaps = await storage.getSnapshotsByPortfolio(p.id);
    const latest = snaps[0];
    if (!latest) continue;
    withSnap.push({ portfolio: p, latest, snapshotMs: parseSnapshotDateMs(latest.asOfDate) });
  }
  const byKey = new Map<string, { portfolio: any; latest: any; snapshotMs: number }>();
  for (const e of withSnap) {
    const p = e.portfolio;
    const entityPart = p.type === "MUTUAL_FUND" ? "" : (p.entityId || "");
    const key = `${p.type}::${(p.name || "").trim().toUpperCase()}::${entityPart}`;
    const prev = byKey.get(key);
    if (!prev || e.snapshotMs > prev.snapshotMs) byKey.set(key, e);
  }
  const result: { portfolio: any; holdings: any[]; totalValue: number; snapshotMs: number }[] = [];
  for (const e of Array.from(byKey.values())) {
    const holdings = await storage.getHoldingsBySnapshot(e.latest.id);
    result.push({ portfolio: e.portfolio, holdings, totalValue: e.latest.totalValue || 0, snapshotMs: e.snapshotMs });
  }
  return result;
}

// ─── MF scheme-code resolution (cached) ─────────────────────────────────────
const schemeResolveCache = new Map<string, string | null>();
async function resolveScheme(name: string): Promise<string | null> {
  const key = name.trim().toLowerCase();
  if (schemeResolveCache.has(key)) return schemeResolveCache.get(key)!;
  let code: string | null = null;
  try {
    const match = await searchAndMatchScheme(name);
    if (match?.schemeCode) code = String(match.schemeCode);
  } catch { /* ignore */ }
  schemeResolveCache.set(key, code);
  return code;
}

async function buildMfBucket(tenantId: string): Promise<BucketRow> {
  const entries = await portfolioHoldings(tenantId, ["MUTUAL_FUND"]);
  const holdings: any[] = [];
  for (const e of entries) for (const h of e.holdings) holdings.push(h);
  const priced = holdings.filter((h) => (h.currentValue || 0) > 0 && h.companyName);

  const computed = await mapLimit(priced, 5, async (h): Promise<Constituent | null> => {
    const code = await resolveScheme(h.companyName);
    if (!code) return null;
    const series = await navSeries(code);
    if (series.length < 2) return null;
    const returns = periodReturns(series);
    return {
      name: h.companyName,
      valueInr: h.currentValue || 0,
      returns,
      xirr: typeof h.irr === "number" ? h.irr : null,
      young: isYoung(returns),
    };
  });

  const constituents = computed.filter((c): c is Constituent => c != null);
  const totalValue = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
  const { returns, xirr } = blend(constituents.map((c) => ({ w: c.valueInr, r: c.returns, xirr: c.xirr })));
  return {
    key: "mutual_funds", label: "Equity Mutual Funds", valueInr: totalValue, weightPct: 0,
    returns, xirr, coverage: { total: priced.length, withData: constituents.length },
    constituents: constituents.sort((a, b) => b.valueInr - a.valueInr),
  };
}

// Builds Yahoo symbol candidates from a holding's stored ticker WITHOUT a
// network search. Indian stocks get the .NS/.BO suffixes (per app convention);
// foreign stocks use the bare symbol (or .L for UK). This avoids hammering
// Yahoo's search endpoint (which rate-limits and would otherwise fail the whole
// bucket); the search-based resolver is kept only as a fallback.
function tickerCandidates(h: any, foreign: boolean): string[] {
  const raw = (h.ticker || "").trim();
  if (!raw) return [];
  // Strip any trailing exchange token (e.g. .NS, .BO, .NSE, .BSE, .L) so we
  // normalise variants like RELIANCE.NSE down to a clean base symbol.
  const base = raw.replace(/\.(NSE|BSE|NS|BO|L|IL)$/i, "").toUpperCase();
  if (!base || base.includes(".")) {
    // Unrecognised dotted form — try it verbatim only; let search handle the rest.
    return raw ? [raw.toUpperCase()] : [];
  }
  const dedupe = (arr: string[]) => Array.from(new Set(arr.filter(Boolean)));
  if (foreign) {
    const m = (h.market || "US").toLowerCase();
    if (m === "uk") return dedupe([`${base}.L`, base]);
    return dedupe([base]);
  }
  // India: prefer NSE, then BSE. Numeric codes are BSE scrip codes.
  if (/^\d+$/.test(base)) return dedupe([`${base}.BO`]);
  return dedupe([`${base}.NS`, `${base}.BO`]);
}

async function buildStockBucket(
  tenantId: string, types: string[], key: string, label: string, foreign: boolean,
): Promise<BucketRow> {
  const entries = await portfolioHoldings(tenantId, types);
  const holdings: any[] = [];
  for (const e of entries) for (const h of e.holdings) holdings.push(h);
  // Returns are price-based, so quantity is not required (only value + an
  // identifier). This matches the MF bucket and stops value-only imports from
  // being silently dropped.
  const priceable = holdings.filter(
    (h) => (h.currentValue || 0) > 0 && (h.ticker || h.companyName),
  );

  // FX rates to normalise foreign values to INR for weighting.
  const fx: Record<string, number> = { INR: 1 };
  if (foreign) {
    const currencies = Array.from(new Set(priceable.map((h) => (h.currency || "USD").toUpperCase())));
    for (const cur of currencies) {
      if (cur !== "INR" && !fx[cur]) {
        try { fx[cur] = await getExchangeRate(cur, "INR"); } catch { fx[cur] = 1; }
      }
    }
  }
  const valueInrOf = (h: any) => (h.currentValue || 0) * (foreign ? (fx[(h.currency || "USD").toUpperCase()] || 1) : 1);

  const computed = await mapLimit(priceable, 4, async (h): Promise<Constituent | null> => {
    let series: Point[] = [];
    // 1) Fast path: try the stored ticker's direct symbol(s), no network search.
    for (const sym of tickerCandidates(h, foreign)) {
      const s = await priceSeries(sym);
      if (s.length >= 2) { series = s; break; }
    }
    // 2) Fallback: search-based resolution (handles missing/renamed tickers).
    if (series.length < 2) {
      const market = foreign ? (h.market || "US") : "India";
      const symbol = await resolveYahooTicker(h.ticker || h.companyName, h.companyName, market);
      if (symbol) {
        const s = await priceSeries(symbol);
        if (s.length >= 2) series = s;
      }
    }
    if (series.length < 2) return null;
    // Normalise foreign price series to INR so returns are comparable to the
    // INR benchmarks.
    if (foreign) {
      const cur = (h.currency || "USD").toUpperCase();
      if (cur !== "INR") {
        const fxSeries = await priceSeries(`${cur}INR=X`);
        series = toInrSeries(series, fxSeries);
        if (series.length < 2) return null;
      }
    }
    const returns = periodReturns(series);
    return {
      name: h.companyName, valueInr: valueInrOf(h), returns,
      xirr: typeof h.irr === "number" ? h.irr : null, young: isYoung(returns),
    };
  });

  const constituents = computed.filter((c): c is Constituent => c != null);
  console.log(`[scorecard] ${key}: ${constituents.length}/${priceable.length} priced`);
  const totalValue = holdings.reduce((s, h) => s + valueInrOf(h), 0);
  const { returns, xirr } = blend(constituents.map((c) => ({ w: c.valueInr, r: c.returns, xirr: c.xirr })));
  return {
    key, label, valueInr: totalValue, weightPct: 0, returns, xirr,
    coverage: { total: priceable.length, withData: constituents.length },
    constituents: constituents.sort((a, b) => b.valueInr - a.valueInr),
  };
}

// Real PMS performance, computed from the user's OWN portfolio data: cumulative
// gain since invested (current vs cost) + the stated IRR imported with each
// statement, value-weighted. Per-period (1M/3M/1Y…) returns are computed from
// the portfolio's dated snapshot value-series and only fill in once at least two
// dated snapshots exist that span the period — so they stay blank until enough
// statement history has been uploaded over time.
async function buildPmsBucket(tenantId: string): Promise<BucketRow> {
  // Group ALL PMS portfolios by the dedup key (name + entity). Re-importing a
  // statement creates a fresh portfolio row, so a fund's dated snapshots can be
  // spread across several portfolios — we union them here so the value-series
  // (and its per-period returns) accumulate over time as statements are uploaded.
  let ports: any[] = [];
  try { ports = (await storage.getPortfolios(undefined, tenantId)).filter((p: any) => p.type === "PMS"); }
  catch { ports = []; }

  const groups = new Map<string, { name: string; entityId: string | null; snaps: any[] }>();
  for (const p of ports) {
    const key = `${(p.name || "").trim().toUpperCase()}::${p.entityId || ""}`;
    let snaps: any[] = [];
    try { snaps = await storage.getSnapshotsByPortfolio(p.id); } catch { snaps = []; }
    const g = groups.get(key);
    if (g) g.snaps.push(...(snaps || []));
    else groups.set(key, { name: p.name, entityId: p.entityId || null, snaps: [...(snaps || [])] });
  }

  const constituents: Constituent[] = [];
  let totalValue = 0;
  for (const g of Array.from(groups.values())) {
    if (g.snaps.length === 0) continue;
    // Newest snapshot = current state; its holdings carry invested / current / IRR.
    // Sort newest-first by asOfDate, then break same-date ties by createdAt so
    // "newest wins" is deterministic (both for `latest` and per-date dedupe below).
    const createdMs = (s: any) => {
      const t = s?.createdAt ? new Date(s.createdAt).getTime() : 0;
      return Number.isFinite(t) ? t : 0;
    };
    const sorted = g.snaps.slice().sort((a, b) => {
      const d = parseSnapshotDateMs(b.asOfDate) - parseSnapshotDateMs(a.asOfDate);
      return d !== 0 ? d : createdMs(b) - createdMs(a);
    });
    const latest = sorted[0];
    const value = latest.totalValue || 0;
    totalValue += value;

    let invested = 0, current = 0, irrW = 0, irrA = 0;
    try {
      const holdings = await storage.getHoldingsBySnapshot(latest.id);
      for (const h of holdings) {
        const pv = typeof h.purchaseValue === "number" ? h.purchaseValue : 0;
        const cv = typeof h.currentValue === "number" ? h.currentValue : 0;
        invested += pv; current += cv;
        if (typeof h.irr === "number" && cv > 0) { irrA += h.irr * cv; irrW += cv; }
      }
    } catch { /* ignore */ }
    // Fall back to the snapshot total when holdings carry no current value.
    if (current <= 0) current = value;
    const gainPct = invested > 0 ? ((current - invested) / invested) * 100 : null;
    const statedIrr = irrW > 0 ? irrA / irrW : null;

    // Always compute TWRR from the dated value-series across all snapshots so we
    // have a baseline for any period that has no stated return. NOTE: without
    // dated cashflows a raw value-series can be distorted by contributions/
    // withdrawals between statements — surfaced as a UI caveat.
    const byDate = new Map<number, number>();
    for (const s of sorted) {
      const t = parseSnapshotDateMs(s.asOfDate);
      const v = s.totalValue || 0;
      if (t > 0 && v > 0 && !byDate.has(t)) byDate.set(t, v);
    }
    const series: Point[] = Array.from(byDate.entries())
      .map(([t, v]) => ({ t, v }))
      .sort((a, b) => b.t - a.t);
    const historyPoints = series.length;
    const twrr = series.length >= 2 ? periodReturns(series) : EMPTY_RETURNS();

    // Hybrid: prefer stated period returns from the latest snapshot (e.g. the PMS
    // manager's own reported 1M/1Y/SI figures) and fall back to TWRR where the
    // stated value is missing.  This means a snapshot that only carries rSI still
    // gets r1m/r1y/etc. from the value-series whenever enough history exists.
    let returns: PeriodReturns;
    const hasAnyStated = latest.r1m != null || latest.r3m != null || latest.r1y != null ||
      latest.r3y != null || latest.r5y != null || latest.rSI != null;
    if (hasAnyStated) {
      returns = {
        r1m:  latest.r1m  ?? twrr.r1m,
        r3m:  latest.r3m  ?? twrr.r3m,
        r1y:  latest.r1y  ?? twrr.r1y,
        r3y:  latest.r3y  ?? twrr.r3y,
        r5y:  latest.r5y  ?? twrr.r5y,
        rSI:  latest.rSI  ?? twrr.rSI,
        ageYears:    twrr.ageYears,
        inceptionMs: twrr.inceptionMs,
      };
    } else {
      returns = twrr;
    }

    constituents.push({
      name: g.name,
      valueInr: value,
      returns,
      xirr: statedIrr,
      young: isYoung(returns),
      gainPct,
      invested: invested > 0 ? invested : null,
      historyPoints,
      portfolioId: latest.portfolioId || undefined,
    });
  }

  const { returns, xirr } = blend(
    constituents.map((c) => ({ w: c.valueInr, r: c.returns, xirr: c.xirr })),
  );
  // Value-weighted cumulative gain across PMS that have a cost basis.
  let gw = 0, ga = 0;
  for (const c of constituents) {
    if (c.gainPct != null && c.valueInr > 0) { ga += c.gainPct * c.valueInr; gw += c.valueInr; }
  }
  const bucketGain = gw > 0 ? ga / gw : null;
  const withData = constituents.filter((c) => c.gainPct != null || c.xirr != null);
  return {
    key: "pms", label: "PMS", valueInr: totalValue, weightPct: 0, returns, xirr,
    gainPct: bucketGain,
    coverage: { total: constituents.length, withData: withData.length },
    constituents: constituents.sort((a, b) => b.valueInr - a.valueInr),
  };
}

// Reference-only row: equal-weighted average of ALL catalog schemes (PMS AIF
// World QRC), EXCLUDED from the Total Equity Book. Shows both gross (as
// published) and net-of-fees returns so the fee drag is visible.
// Deducts a standard PMS fee structure from a gross annual return (or CAGR):
//   1.5% p.a. fixed management fee + 50% performance fee on returns above 10% hurdle.
// Applied to each period return independently as a per-annum approximation.
function netOfFees(r: number | null): number | null {
  if (r === null) return null;
  const rFixed = r - 1.5; // after fixed management fee
  const perfFee = Math.max(0, rFixed - 10) * 0.5; // 50% above 10% hurdle
  return rFixed - perfFee;
}

// PMS Universe: equal-weighted average of ALL 102 catalog schemes (not just the
// user's matched portfolios). Assumes 1 Cr invested in each scheme. Returns both
// gross (catalog-stated) and net-of-fees (1.5% fixed + 50% profit share above
// 10% hurdle) blended returns so the fee drag is visible on the scorecard.
async function buildPmsUniverseBucket(_tenantId: string): Promise<BucketRow> {
  let seed: any[] = [];
  try { seed = await storage.getPmsIndustrySchemes(); } catch { seed = []; }

  const now = Date.now();
  const grossItems: { w: number; r: PeriodReturns; xirr: null }[] = [];
  const netItems: { w: number; r: PeriodReturns; xirr: null }[] = [];
  const constituents: Constituent[] = [];

  for (const s of seed) {
    const ageYears = s.inceptionDate
      ? (now - new Date(s.inceptionDate).getTime()) / YEAR_MS
      : null;

    // Gross returns — read directly from catalog, then apply young-fund gate.
    const grossR: PeriodReturns = {
      r1m: s.return1m ?? null, r3m: s.return3m ?? null,
      r1y: s.return1y ?? null, r3y: s.return3y ?? null,
      r5y: s.return5y ?? null, rSI: s.returnSI ?? null,
      ageYears, inceptionMs: s.inceptionDate ? new Date(s.inceptionDate).getTime() : null,
    };
    if (ageYears !== null) {
      for (const key of PERIOD_KEYS) {
        const py = PERIOD_YEARS[key];
        const slack = py <= 0.25 ? 0.02 : 0.08;
        if (ageYears < py - slack) grossR[key] = null;
      }
    }

    // Net-of-fees: apply fee deduction to each period return independently.
    const netR: PeriodReturns = {
      r1m: netOfFees(grossR.r1m), r3m: netOfFees(grossR.r3m),
      r1y: netOfFees(grossR.r1y), r3y: netOfFees(grossR.r3y),
      r5y: netOfFees(grossR.r5y), rSI: netOfFees(grossR.rSI),
      ageYears, inceptionMs: grossR.inceptionMs,
    };

    grossItems.push({ w: 1, r: grossR, xirr: null });
    netItems.push({ w: 1, r: netR, xirr: null });

    constituents.push({
      name: s.strategyName,
      valueInr: 1,
      returns: netR,
      xirr: null,
      young: ageYears !== null && ageYears < 3,
      matched: true,
      matchedName: s.managerName || undefined,
      source: s.source || undefined,
      asOfDate: s.asOfDate || undefined,
    });
  }

  const { returns: grossBlended } = blend(grossItems);
  const { returns: netBlended } = blend(netItems);
  const withData = seed.filter((s) => s.return1y != null || s.returnSI != null).length;
  // Derive "as of" date from seed — take the most common / max date across schemes.
  const dateCounts = new Map<string, number>();
  for (const s of seed) { if (s.asOfDate) dateCounts.set(s.asOfDate, (dateCounts.get(s.asOfDate) ?? 0) + 1); }
  const universeAsOfDate = dateCounts.size > 0
    ? [...dateCounts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    : undefined;

  return {
    key: "pms_universe",
    label: "PMS Universe (reference)",
    valueInr: seed.length * 10_000_000, // hypothetical 1 Cr per scheme
    weightPct: 0,
    returns: netBlended,    // net-of-fees is the headline figure
    returnsGross: grossBlended,
    xirr: null,
    reference: true,
    coverage: { total: seed.length, withData },
    constituents: constituents.sort((a, b) => (b.returns.rSI ?? 0) - (a.returns.rSI ?? 0)),
    asOfDate: universeAsOfDate,
  };
}

async function buildIiflBucket(tenantId: string): Promise<BucketRow> {
  let rows: any[] = [];
  try { rows = await storage.getEquityLineHoldings("IIFL", undefined, tenantId); } catch { rows = []; }
  const constituents: Constituent[] = rows.map((r) => ({
    name: r.name, valueInr: r.currentValue || 0, returns: EMPTY_RETURNS(),
    xirr: typeof r.irrPct === "number" ? r.irrPct : null, young: false,
  }));
  const totalValue = constituents.reduce((s, c) => s + c.valueInr, 0);
  // No per-line price history for the IIFL summary rows — periods stay "—";
  // XIRR (value-weighted imported IRR) is the only comparable figure.
  const { returns, xirr } = blend(constituents.map((c) => ({ w: c.valueInr, r: c.returns, xirr: c.xirr })));
  return {
    key: "iifl", label: "IIFL", valueInr: totalValue, weightPct: 0, returns, xirr,
    coverage: { total: constituents.length, withData: 0 },
    constituents: constituents.sort((a, b) => b.valueInr - a.valueInr),
  };
}

// ─── Benchmarks ─────────────────────────────────────────────────────────────
export interface BenchmarkRow { key: string; label: string; returns: PeriodReturns }

const BENCH_DEFS: { key: string; label: string; scheme: string; query: string }[] = [
  { key: "nifty50", label: "Nifty 50 TRI", scheme: "", query: "UTI Nifty 50 Index Fund Direct Growth" },
  { key: "nifty100", label: "Nifty 100 TRI", scheme: "", query: "Bandhan Nifty 100 Index Fund Direct Growth" },
  { key: "nifty500", label: "Nifty 500 TRI", scheme: "147625", query: "" },
  { key: "midcap150", label: "Nifty Midcap 150 TRI", scheme: "", query: "Motilal Oswal Nifty Midcap 150 Index Fund Direct Growth" },
  { key: "smallcap250", label: "Nifty Smallcap 250 TRI", scheme: "", query: "Nippon India Nifty Smallcap 250 Index Fund Direct Growth" },
];

const benchCodeCache = new Map<string, string | null>();
async function benchCode(def: { key: string; scheme: string; query: string }): Promise<string | null> {
  if (def.scheme) return def.scheme;
  if (benchCodeCache.has(def.key)) return benchCodeCache.get(def.key)!;
  let code: string | null = null;
  try {
    const match = await searchAndMatchScheme(def.query);
    if (match?.schemeCode) code = String(match.schemeCode);
  } catch { /* ignore */ }
  benchCodeCache.set(def.key, code);
  return code;
}

let benchCache: { data: BenchmarkRow[]; ts: number } | null = null;
const BENCH_TTL = 5 * 60 * 1000;
async function buildBenchmarks(): Promise<BenchmarkRow[]> {
  if (benchCache && Date.now() - benchCache.ts < BENCH_TTL) return benchCache.data;
  const data = await Promise.all(BENCH_DEFS.map(async (def) => {
    const code = await benchCode(def);
    let returns = EMPTY_RETURNS();
    if (code) {
      const series = await navSeries(code);
      if (series.length >= 2) returns = periodReturns(series);
    }
    return { key: def.key, label: def.label, returns };
  }));
  benchCache = { data, ts: Date.now() };
  return data;
}

export interface Scorecard {
  asOf: string;
  buckets: BucketRow[];
  total: BucketRow;
  benchmarks: BenchmarkRow[];
}

const scorecardCache = new Map<string, { data: Scorecard; ts: number }>();
const SCORECARD_TTL = 5 * 60 * 1000;

// Drop the cached scorecard for a tenant so the next request rebuilds it —
// used when a manual PMS→scheme override changes and the returns must refresh.
export function invalidateScorecardCache(tenantId: string): void {
  scorecardCache.delete(tenantId);
}

export async function buildScorecard(tenantId: string): Promise<Scorecard> {
  const cached = scorecardCache.get(tenantId);
  if (cached && Date.now() - cached.ts < SCORECARD_TTL) return cached.data;

  const [mf, directEquity, lrs, pms, pmsUniverse, iifl, benchmarks] = await Promise.all([
    buildMfBucket(tenantId),
    buildStockBucket(tenantId, ["DIRECT_EQUITY"], "direct_equity", "Direct Equity", false),
    buildStockBucket(tenantId, ["FOREIGN_STOCKS"], "lrs", "LRS / Foreign Equity", true),
    buildPmsBucket(tenantId),
    buildPmsUniverseBucket(tenantId),
    buildIiflBucket(tenantId),
    buildBenchmarks(),
  ]);

  // Reference rows (e.g. PMS Universe catalog) are kept alongside the real
  // buckets for display but EXCLUDED from the Total Equity Book and weights.
  const buckets = [mf, directEquity, pms, lrs, iifl, pmsUniverse].filter((b) => b.valueInr > 0);
  const coreBuckets = buckets.filter((b) => !b.reference);
  const totalValue = coreBuckets.reduce((s, b) => s + b.valueInr, 0);
  for (const b of coreBuckets) b.weightPct = totalValue > 0 ? (b.valueInr / totalValue) * 100 : 0;

  const { returns: totalReturns, xirr: totalXirr } = blend(
    coreBuckets.map((b) => ({ w: b.valueInr, r: b.returns, xirr: b.xirr })),
  );
  const total: BucketRow = {
    key: "total", label: "Total Equity Book", valueInr: totalValue, weightPct: 100,
    returns: totalReturns, xirr: totalXirr,
    coverage: { total: coreBuckets.length, withData: coreBuckets.length },
    constituents: [],
  };

  const data: Scorecard = { asOf: new Date().toISOString(), buckets, total, benchmarks };
  scorecardCache.set(tenantId, { data, ts: Date.now() });
  return data;
}
