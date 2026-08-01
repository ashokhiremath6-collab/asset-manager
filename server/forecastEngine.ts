// ════════════════════════════════════════════════════════════════════════════
// Advanced Stock Forecast Engine
// ----------------------------------------------------------------------------
// A multi-method, driver-based replacement for single-line EPS extrapolation.
//
//   Tier 1 — Driver-based 3-stage earnings model
//            Revenue → operating margin → interest/depr/other-income → tax →
//            net income → shares → EPS, with a growth fade curve and a
//            sustainable-growth (ROE × retention) ceiling.
//   Tier 2 — Valuation triangulation: forward DCF (CAPM cost of equity),
//            justified P/E (Gordon growth), relative P/E — blended to a fair
//            value, plus expected return vs hurdle and a "priced for
//            perfection" check.
//   Tier 3 — Monte Carlo over the key drivers → P10/P50/P90 price targets,
//            probability of loss, return distribution.
//   Tier 4 — Earnings-quality overlay (Beneish / cash conversion / accruals)
//            and a backtest harness that replays the model as of t−3y.
//
// Every computation is guarded: missing / noisy inputs degrade gracefully to a
// simpler net-margin path rather than producing NaN or runaway figures.
// ════════════════════════════════════════════════════════════════════════════

import type {
  ScreenerHistoricals,
  StockForecast,
  ForecastScenario,
  ForensicReport,
} from "./financial-data";

// ── small numeric helpers ───────────────────────────────────────────────────
const fin = (x: any): x is number => typeof x === "number" && isFinite(x);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
function median(arr: number[]): number {
  const s = arr.filter(fin).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function stdev(arr: number[]): number {
  const a = arr.filter(fin);
  if (a.length < 2) return NaN;
  const mean = a.reduce((p, q) => p + q, 0) / a.length;
  const v = a.reduce((p, q) => p + (q - mean) ** 2, 0) / (a.length - 1);
  return Math.sqrt(v);
}
// Robust log-linear CAGR via Theil–Sen (median of pairwise slopes), winsorized.
function robustCAGR(values: (number | null | undefined)[]): number | null {
  const pts: { i: number; v: number }[] = [];
  values.forEach((v, i) => { if (fin(v) && (v as number) > 0) pts.push({ i, v: v as number }); });
  if (pts.length < 2) return null;
  const med = median(pts.map(p => p.v));
  const lo = Math.max(med * 0.25, 1e-6), hi = Math.max(med * 4, lo);
  const ys = pts.map(p => Math.log(clamp(p.v, lo, hi)));
  const xs = pts.map(p => p.i);
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const dx = xs[j] - xs[i];
      if (dx !== 0) slopes.push((ys[j] - ys[i]) / dx);
    }
  if (slopes.length === 0) return null;
  return Math.exp(median(slopes)) - 1;
}
// Seeded RNG (mulberry32) so Monte Carlo output is deterministic per ticker.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeNormal(rng: () => number) {
  return (mean: number, sd: number) => {
    // Box–Muller
    const u1 = Math.max(rng(), 1e-12), u2 = rng();
    return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

// ── market-level CAPM defaults ──────────────────────────────────────────────
export type Market = "IN" | "US" | "ASIA";
function capmParams(market: Market) {
  switch (market) {
    case "US":   return { riskFree: 0.043, erp: 0.050, terminalGrowth: 0.045 };
    case "ASIA": return { riskFree: 0.050, erp: 0.060, terminalGrowth: 0.055 };
    default:     return { riskFree: 0.070, erp: 0.065, terminalGrowth: 0.060 }; // IN
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Result type
// ════════════════════════════════════════════════════════════════════════════
export interface AdvancedForecast {
  method: "driver-based-3stage";
  horizon: number;           // visible projection years (matches legacy = 3)
  currency: string;

  drivers: {
    years: string[];
    revenue: number[];
    revenueGrowth: number[];
    ebitMargin: number[];
    netMargin: number[];
    netIncome: number[];
    eps: number[];           // base-case driver EPS path
    shares: number;
  };

  stages: {
    startRevenue: number;
    startEbitMargin: number;
    midCycleEbitMargin: number;
    stage1RevGrowth: number; // near-term revenue CAGR
    terminalGrowth: number;
    fadeYears: number;
    taxRate: number;
    netMarginStart: number;
    netMarginMidCycle: number;
    usedFullBuildUp: boolean; // false → degraded to net-margin path
  };

  sustainableGrowth: {
    roe: number | null;
    retention: number | null;
    sgr: number | null;            // ROE × retention
    extrapolatedEpsCAGR: number | null;
    terminalEarningsGrowth: number; // capped by SGR
    constraintBinding: boolean;
    note: string;
  };

  valuation: {
    costOfEquity: number;
    capm: { riskFree: number; beta: number; erp: number };
    forwardDCF: { value: number | null; horizon: number; terminalGrowth: number };
    justifiedPE: { pe: number | null; value: number | null; g: number; payout: number };
    relativePE: { pe: number; value: number | null };
    blendedFairValue: number | null;
    weights: { dcf: number; justified: number; relative: number };
    evEbitda: {
      ev: number | null;
      ebitda: number | null;
      currentMultiple: number | null;
      netDebtPerShare: number | null;
    } | null;
  };

  expectedReturn: {
    currentPrice: number | null;
    target: number | null;     // base price target at horizon
    upsidePct: number | null;
    annualizedReturn: number | null;
    hurdle: number;            // = cost of equity
    verdict: "attractive" | "fair" | "expensive" | null;
    pricedForPerfection: boolean;
    impliedGrowth: number | null; // reverse-DCF implied EPS growth
  };

  monteCarlo: {
    runs: number;
    horizonYears: number;
    p10: number; p25: number; p50: number; p75: number; p90: number;
    mean: number;
    probLoss: number;
    probBeatHurdle: number;
    histogram: { x: number; count: number }[];
    inputs: { revGrowthSd: number; marginSd: number; exitPESd: number };
  } | null;

  fcfDCF: {
    fcfPerShare: number | null;
    fcfPerShareHistory: { year: string; value: number | null }[];
    growthRate: number;
    discountRate: number;
    terminalGrowth: number;
    intrinsicValue: number | null;
  } | null;

  quality: {
    available: boolean;
    beneishScore: number | null;
    beneishVerdict: string | null;
    cashConversion: number | null;
    accrualRatio: number | null;
    flags: { label: string; severity: "high" | "medium" | "low" }[];
    confidenceHaircut: number;       // 0..0.30
    qualityAdjustedTarget: number | null;
    note: string;
    verdict: "strong" | "mixed" | "weak" | "red-flag";
    reason: string;
    fcfTrend: "improving" | "declining" | "stable" | null;
  };

  backtest: {
    available: boolean;
    trainedThroughFY: string | null;
    rows: { year: string; predicted: number; actual: number | null; errorPct: number | null }[];
    medianAbsErrorPct: number | null;
    directionalAccuracy: number | null;
    note: string;
  };
}

export interface AdvancedResult {
  detail: AdvancedForecast;
  projections: ForecastScenario[];
  assumptionPatch: Partial<StockForecast["assumptions"]>;
}

export interface AdvancedOpts {
  peerMedianPE?: number | null;
  beta?: number | null;
  market?: Market;
  forensic?: ForensicReport | null;
  analystTargetMean?: number | null;
}

// ════════════════════════════════════════════════════════════════════════════
// Main entry
// ════════════════════════════════════════════════════════════════════════════
const VISIBLE_HORIZON = 3;
const DCF_HORIZON = 10;
const FADE_YEARS = 10;
const MC_RUNS = 10000;

export function computeAdvancedForecast(
  h: ScreenerHistoricals,
  base: StockForecast,
  opts: AdvancedOpts = {},
): AdvancedResult | null {
  const market: Market = opts.market ?? "IN";
  const { riskFree, erp, terminalGrowth: mktTerminal } = capmParams(market);
  const beta = fin(opts.beta) && opts.beta! > 0 ? opts.beta! : 1.0;
  const costOfEquity = clamp(riskFree + beta * erp, 0.08, 0.22);
  const currency = h.currency ?? base.currency ?? "INR";

  // ── assemble clean historical driver series ──────────────────────────────
  const years = h.years ?? [];
  const sales = h.sales ?? [];
  const np = h.netProfit ?? [];
  const eps = h.eps ?? [];
  const opmSeries = h.opm ?? [];
  const interest = h.interest ?? [];
  const depreciation = h.depreciation ?? [];
  const otherIncome = h.otherIncome ?? [];
  const taxPctSeries = h.taxPct ?? [];
  const payoutSeries = h.dividendPayoutPct ?? [];

  // Latest-year anchors (prefer TTM where available)
  const ttm = h.ttm ?? null;
  const lastIdx = years.length - 1;
  if (lastIdx < 1) return null;

  const startRevenue = fin(ttm?.sales) ? ttm!.sales! : lastDefined(sales);
  if (!fin(startRevenue) || startRevenue <= 0) return null;

  // shares outstanding (Cr) from latest year with both NP & EPS
  let shares = NaN;
  for (let i = lastIdx; i >= 0; i--) {
    if (fin(np[i]) && (np[i] as number) > 0 && fin(eps[i]) && (eps[i] as number) > 0) {
      shares = (np[i] as number) / (eps[i] as number);
      break;
    }
  }
  if (!fin(shares) || shares <= 0) return null;

  const currentEPS = base.currentEPS ?? lastDefined(eps);
  if (!fin(currentEPS) || currentEPS <= 0) return null;

  // ── Tier 1: driver assumptions ───────────────────────────────────────────
  const startEbitMargin = pct(fin(ttm?.opm) ? ttm!.opm! : lastDefined(opmSeries));
  const midCycleEbitMargin = pct(median(opmSeries.filter(fin) as number[]));
  const ebitMarginValid = fin(startEbitMargin) && fin(midCycleEbitMargin);

  // tax rate normalized (median, clamped to a sane band)
  const taxRate = clamp(
    fin(median(taxPctSeries.filter(fin) as number[])) ? median(taxPctSeries.filter(fin) as number[]) / 100 : 0.25,
    0.10, 0.35,
  );

  // structural items as % of revenue (median over history)
  const ratioToRev = (series: (number | null)[]) =>
    median(series.map((v, i) => (fin(v) && fin(sales[i]) && (sales[i] as number) > 0 ? (v as number) / (sales[i] as number) : NaN)).filter(fin));
  const interestPctRev = ratioToRev(interest);
  const deprPctRev = ratioToRev(depreciation);
  const otherIncPctRev = ratioToRev(otherIncome);

  // net margin (fallback path)
  const netMarginSeries = np.map((v, i) => (fin(v) && fin(sales[i]) && (sales[i] as number) > 0 ? (v as number) / (sales[i] as number) : NaN));
  const netMarginStart = fin(ttm?.netProfit) && fin(ttm?.sales) && (ttm!.sales as number) > 0
    ? (ttm!.netProfit as number) / (ttm!.sales as number)
    : lastDefined(netMarginSeries.map(v => (fin(v) ? v : null)));
  const netMarginMidCycle = median(netMarginSeries.filter(fin) as number[]);

  // revenue growth: robust historical CAGR, blended toward long-run, banded
  const histRevCAGR = robustCAGR(sales) ?? 0.10;
  const stage1RevGrowth = clamp(0.6 * histRevCAGR + 0.4 * mktTerminal, -0.05, 0.30);

  // sustainable growth ceiling
  const roe = fin(h.roe) ? (h.roe as number) / (Math.abs(h.roe as number) > 1.5 ? 100 : 1) : null; // accept 18 or 0.18
  const payout = clamp(
    fin(ttm?.dividendPayoutPct) ? (ttm!.dividendPayoutPct as number) / 100
      : (fin(median(payoutSeries.filter(fin) as number[])) ? median(payoutSeries.filter(fin) as number[]) / 100 : 0.20),
    0, 0.95,
  );
  const retention = 1 - payout;
  const sgr = fin(roe) ? clamp((roe as number) * retention, -0.05, 0.40) : null;

  const extrapolatedEpsCAGR = robustCAGR(eps);
  // terminal earnings growth capped by SGR (can't outgrow funded reinvestment forever)
  const terminalGrowth = fin(sgr)
    ? clamp(Math.min(mktTerminal, Math.max(sgr as number, 0.02)), 0.02, 0.12)
    : mktTerminal;
  const constraintBinding = fin(sgr) && fin(extrapolatedEpsCAGR)
    ? (extrapolatedEpsCAGR as number) > (sgr as number) + 0.03
    : false;

  // ── build the base-case revenue/margin/EPS path over the full fade horizon ─
  const usedFullBuildUp = ebitMarginValid && fin(interestPctRev) && fin(deprPctRev);
  const buildPath = (revGrowthFn: (t: number) => number, marginFn: (t: number) => number, fallbackNetMarginFn: (t: number) => number) => {
    const rev: number[] = [];
    const revG: number[] = [];
    const ebitM: number[] = [];
    const netM: number[] = [];
    const ni: number[] = [];
    const epsP: number[] = [];
    let prevRev = startRevenue;
    for (let t = 1; t <= DCF_HORIZON; t++) {
      const g = revGrowthFn(t);
      const r = prevRev * (1 + g);
      let netIncome: number, nm: number, em: number;
      if (usedFullBuildUp) {
        em = marginFn(t);
        const ebit = r * em;
        const pbt = ebit + r * (fin(otherIncPctRev) ? otherIncPctRev : 0) - r * interestPctRev - r * deprPctRev;
        netIncome = pbt * (1 - taxRate);
        nm = r > 0 ? netIncome / r : NaN;
      } else {
        nm = fallbackNetMarginFn(t);
        netIncome = r * nm;
        em = NaN;
      }
      rev.push(r); revG.push(g); ebitM.push(em); netM.push(nm);
      ni.push(netIncome); epsP.push(netIncome / shares);
      prevRev = r;
    }
    return { rev, revG, ebitM, netM, ni, epsP };
  };

  // linear fade helpers: value goes from v0 (year1) to vT (fadeYears) then holds
  const fade = (v0: number, vT: number) => (t: number) => {
    if (t >= FADE_YEARS) return vT;
    return v0 + (vT - v0) * ((t - 1) / (FADE_YEARS - 1));
  };

  // BASE scenario
  const baseRevG = fade(stage1RevGrowth, terminalGrowth);
  const baseMargin = fade(startEbitMargin, midCycleEbitMargin);
  const baseNetMargin = fade(fin(netMarginStart) ? netMarginStart : (fin(netMarginMidCycle) ? netMarginMidCycle : 0.10),
                             fin(netMarginMidCycle) ? netMarginMidCycle : (fin(netMarginStart) ? netMarginStart : 0.10));
  const basePath = buildPath(baseRevG, baseMargin, baseNetMargin);

  // BULL: faster revenue, margins hold near peak, exit re-rates
  const spread = Math.max(0.03, 0.30 * Math.abs(stage1RevGrowth));
  const bullRevG = fade(clamp(stage1RevGrowth + spread, -0.05, 0.35), Math.max(terminalGrowth, mktTerminal));
  const bullMargin = fade(startEbitMargin, Math.max(startEbitMargin, midCycleEbitMargin)); // no down-reversion
  const bullNetMargin = fade(fin(netMarginStart) ? netMarginStart : 0.10, Math.max(fin(netMarginStart) ? netMarginStart : 0.10, fin(netMarginMidCycle) ? netMarginMidCycle : 0.10));
  const bullPath = buildPath(bullRevG, bullMargin, bullNetMargin);

  // BEAR: slower revenue, margins compress below mid-cycle, exit de-rates
  const bearRevG = fade(clamp(stage1RevGrowth - spread, -0.15, 0.20), Math.min(terminalGrowth, mktTerminal) * 0.8);
  const bearMargin = fade(startEbitMargin, (fin(midCycleEbitMargin) ? midCycleEbitMargin : startEbitMargin) * 0.90);
  const bearNetMargin = fade(fin(netMarginStart) ? netMarginStart : 0.10, (fin(netMarginMidCycle) ? netMarginMidCycle : 0.10) * 0.90);
  const bearPath = buildPath(bearRevG, bearMargin, bearNetMargin);

  // ── Tier 2: valuation triangulation ──────────────────────────────────────
  const currentPrice = base.currentPrice ?? h.currentPrice ?? null;

  // relative P/E (reuse the peer-adjusted basePE from the legacy engine)
  const relativePE = fin(base.assumptions?.basePE) && base.assumptions.basePE > 0 ? base.assumptions.basePE : (fin(opts.peerMedianPE) ? (opts.peerMedianPE as number) : 22);
  const relativeValue = relativePE * currentEPS;

  // justified P/E (Gordon): PE = payout × (1+g) / (r − g)
  const gJust = fin(sgr) ? clamp(Math.min(sgr as number, costOfEquity - 0.02), -0.02, costOfEquity - 0.005) : Math.min(terminalGrowth, costOfEquity - 0.02);
  let justifiedPE: number | null = null;
  if (costOfEquity - gJust > 0.005) justifiedPE = clamp((payout * (1 + gJust)) / (costOfEquity - gJust), 5, 60);
  const justifiedValue = fin(justifiedPE) ? (justifiedPE as number) * currentEPS : null;

  // forward DCF on FCFE per share: FCFE = EPS × (1 − reinvestment), reinvestment = g/ROE
  let dcfValue: number | null = null;
  {
    const epsForDCF = basePath.epsP;
    const reinvest = (g: number) => {
      if (fin(roe) && (roe as number) > 0) return clamp(g / (roe as number), 0, 0.9);
      return clamp(1 - payout, 0, 0.9); // fall back to retention
    };
    let pv = 0; let ok = true;
    for (let t = 1; t <= DCF_HORIZON; t++) {
      const e = epsForDCF[t - 1];
      const g = baseRevG(t);
      if (!fin(e) || e <= 0) { ok = false; break; }
      const fcfe = e * (1 - reinvest(g));
      pv += fcfe / Math.pow(1 + costOfEquity, t);
    }
    const eN = epsForDCF[DCF_HORIZON - 1];
    if (ok && fin(eN) && eN > 0 && costOfEquity - terminalGrowth > 0.01) {
      const fcfeN1 = eN * (1 - reinvest(terminalGrowth)) * (1 + terminalGrowth);
      const tv = fcfeN1 / (costOfEquity - terminalGrowth);
      pv += tv / Math.pow(1 + costOfEquity, DCF_HORIZON);
      dcfValue = pv;
    }
  }

  // blend (drop nulls, renormalize)
  const wRaw = { dcf: 0.40, justified: 0.30, relative: 0.30 };
  const parts: { v: number; w: number }[] = [];
  if (fin(dcfValue)) parts.push({ v: dcfValue as number, w: wRaw.dcf });
  if (fin(justifiedValue)) parts.push({ v: justifiedValue as number, w: wRaw.justified });
  if (fin(relativeValue)) parts.push({ v: relativeValue, w: wRaw.relative });
  const wSum = parts.reduce((p, q) => p + q.w, 0);
  const blendedFairValue = wSum > 0 ? parts.reduce((p, q) => p + q.v * q.w, 0) / wSum : null;

  // ── visible 3Y projections (driver model) ────────────────────────────────
  const exitPEBase = fin(justifiedPE) ? (relativePE * 0.5 + (justifiedPE as number) * 0.5) : relativePE;
  const exitPEBear = exitPEBase * 0.78;
  const exitPEBull = exitPEBase * 1.15;
  const lastFYNum = parseInt((years[lastIdx] || "").replace(/[^0-9]/g, "").slice(-4)) || new Date().getFullYear();

  const projections: ForecastScenario[] = [1, 2, 3].map(yr => {
    const baseEPS = basePath.epsP[yr - 1];
    const bearEPS = bearPath.epsP[yr - 1];
    const bullEPS = bullPath.epsP[yr - 1];
    return {
      year: `FY${lastFYNum + yr}`,
      projectedEPS: baseEPS,
      projectedEPSBear: bearEPS,
      projectedEPSBull: bullEPS,
      trendEPS: baseEPS,
      priceTargetBear: bearEPS * exitPEBear,
      priceTargetBase: baseEPS * exitPEBase,
      priceTargetBull: bullEPS * exitPEBull,
    };
  });

  // expected return vs hurdle
  const target3Y = projections[VISIBLE_HORIZON - 1]?.priceTargetBase ?? null;
  const upsidePct = fin(currentPrice) && currentPrice! > 0 && fin(target3Y)
    ? ((target3Y as number) - currentPrice!) / currentPrice! * 100 : null;
  const annualizedReturn = fin(currentPrice) && currentPrice! > 0 && fin(target3Y) && (target3Y as number) > 0
    ? Math.pow((target3Y as number) / currentPrice!, 1 / VISIBLE_HORIZON) - 1 : null;
  let verdict: "attractive" | "fair" | "expensive" | null = null;
  if (fin(annualizedReturn)) {
    if ((annualizedReturn as number) > costOfEquity + 0.03) verdict = "attractive";
    else if ((annualizedReturn as number) < costOfEquity - 0.03) verdict = "expensive";
    else verdict = "fair";
  }
  // reverse-DCF implied EPS growth → "priced for perfection"
  const impliedGrowth = base.reverseDCF?.impliedGrowthAtBase ?? null;
  const pricedForPerfection = fin(impliedGrowth) && fin(sgr)
    ? (impliedGrowth as number) > (sgr as number) + 0.02
    : (fin(impliedGrowth) ? (impliedGrowth as number) > 0.20 : false);

  // ── Tier 3: Monte Carlo ──────────────────────────────────────────────────
  const monteCarlo = runMonteCarlo({
    seed: hashSeed(h.ticker || base.ticker || "x"),
    startEPS: currentEPS,
    horizon: VISIBLE_HORIZON,
    revGrowthMean: stage1RevGrowth,
    revGrowthSd: clamp(fin(stdev(yoy(sales))) ? stdev(yoy(sales)) : 0.06, 0.03, 0.15),
    marginStart: fin(startEbitMargin) ? startEbitMargin : (fin(netMarginStart) ? netMarginStart : 0.12),
    marginMean: fin(midCycleEbitMargin) ? midCycleEbitMargin : (fin(netMarginMidCycle) ? netMarginMidCycle : 0.12),
    marginSd: clamp(fin(stdev((opmSeries.filter(fin) as number[]).map(v => v / 100))) ? stdev((opmSeries.filter(fin) as number[]).map(v => v / 100)) : 0.02, 0.01, 0.08),
    exitPEMean: exitPEBase,
    exitPESd: Math.max(2, exitPEBase * 0.25),
    currentPrice: fin(currentPrice) ? currentPrice! : null,
    hurdle: costOfEquity,
  });

  // ── Tier 4: quality overlay ──────────────────────────────────────────────
  const quality = buildQuality(opts.forensic ?? null, target3Y);

  // ── Tier 4: backtest ─────────────────────────────────────────────────────
  const backtest = runBacktest(years, eps, sales, shares, mktTerminal);

  // ── EV/EBITDA from forensic data (India only) ─────────────────────────────
  let evEbitda: AdvancedForecast["valuation"]["evEbitda"] = null;
  if (opts.forensic && opts.forensic.status === "ok") {
    const fr = opts.forensic;
    const mcap = fr.currentMarketCap; // ₹ Crore
    const debtArr = (fr.balanceSheet?.borrowings ?? []).filter(fin) as number[];
    const cashArr = (fr.balanceSheet?.cash ?? []).filter(fin) as number[];
    const ebitdaArr = (fr.financials?.ebitda ?? []).filter(fin) as number[];
    const debt  = debtArr.length  ? debtArr[debtArr.length - 1]   : 0;
    const cash  = cashArr.length  ? cashArr[cashArr.length - 1]    : 0;
    const ebitdaLast = ebitdaArr.length ? ebitdaArr[ebitdaArr.length - 1] : NaN;
    if (fin(mcap) && mcap > 0 && fin(ebitdaLast) && ebitdaLast > 0) {
      const ev = (mcap as number) + debt - cash;
      const multiple = ev / ebitdaLast;
      const netDebtPerShare = fin(shares) && shares > 0 ? (debt - cash) / shares : null;
      evEbitda = {
        ev: fin(ev) ? ev : null,
        ebitda: ebitdaLast,
        currentMultiple: fin(multiple) && multiple > 0 ? multiple : null,
        netDebtPerShare,
      };
    }
  }

  // ── FCF DCF (2-stage, 5-yr near-term + terminal) from forensic ────────────
  let fcfDCF: AdvancedForecast["fcfDCF"] = null;
  if (opts.forensic && opts.forensic.status === "ok" && fin(shares) && shares > 0) {
    const allFCF = opts.forensic.cashFlows?.fcf ?? [];
    const forensicYears = opts.forensic.years ?? [];

    // Per-year FCF/share history — includes negative years so the chart can show
    // when book profits and cash earnings diverged.
    const fcfPerShareHistory: { year: string; value: number | null }[] =
      forensicYears.map((yr, i) => {
        const fcf = allFCF[i];
        const value = (fin(fcf)) ? (fcf as number) / (shares as number) : null;
        return { year: yr, value };
      });

    const posFCF = (allFCF.filter(v => fin(v) && (v as number) > 0) as number[]);
    if (posFCF.length >= 1) {
      const recentFCF = posFCF.slice(-Math.min(3, posFCF.length));
      const medFCF = median(recentFCF);
      const fcfPerShare = medFCF / (shares as number);
      if (fin(fcfPerShare) && fcfPerShare > 0) {
        const g1 = clamp(stage1RevGrowth, -0.05, 0.25);
        const g2 = terminalGrowth;
        const r = costOfEquity;
        let pv = 0;
        for (let t = 1; t <= 5; t++) {
          pv += (fcfPerShare * Math.pow(1 + g1, t)) / Math.pow(1 + r, t);
        }
        const fcf5 = fcfPerShare * Math.pow(1 + g1, 5);
        if (r - g2 > 0.01) {
          pv += (fcf5 * (1 + g2) / (r - g2)) / Math.pow(1 + r, 5);
        }
        fcfDCF = {
          fcfPerShare: fin(fcfPerShare) ? fcfPerShare : null,
          fcfPerShareHistory,
          growthRate: g1,
          discountRate: r,
          terminalGrowth: g2,
          intrinsicValue: fin(pv) && pv > 0 ? pv : null,
        };
      }
    }
    // Even if no year had positive FCF, expose history so the chart still renders
    // (all values will appear as red negative bars/dots).
    if (!fcfDCF && fcfPerShareHistory.some(h => h.value !== null)) {
      fcfDCF = {
        fcfPerShare: null,
        fcfPerShareHistory,
        growthRate: 0,
        discountRate: costOfEquity,
        terminalGrowth,
        intrinsicValue: null,
      };
    }
  }

  const detail: AdvancedForecast = {
    method: "driver-based-3stage",
    horizon: VISIBLE_HORIZON,
    currency,
    drivers: {
      years: [1, 2, 3].map(y => `FY${lastFYNum + y}`),
      revenue: basePath.rev.slice(0, 3),
      revenueGrowth: basePath.revG.slice(0, 3),
      ebitMargin: basePath.ebitM.slice(0, 3),
      netMargin: basePath.netM.slice(0, 3),
      netIncome: basePath.ni.slice(0, 3),
      eps: basePath.epsP.slice(0, 3),
      shares,
    },
    stages: {
      startRevenue, startEbitMargin, midCycleEbitMargin,
      stage1RevGrowth, terminalGrowth, fadeYears: FADE_YEARS, taxRate,
      netMarginStart: fin(netMarginStart) ? netMarginStart : NaN,
      netMarginMidCycle: fin(netMarginMidCycle) ? netMarginMidCycle : NaN,
      usedFullBuildUp,
    },
    sustainableGrowth: {
      roe, retention, sgr, extrapolatedEpsCAGR,
      terminalEarningsGrowth: terminalGrowth, constraintBinding,
      note: constraintBinding
        ? `Historical EPS growth (${pctStr(extrapolatedEpsCAGR)}) exceeds what reinvestment can fund (sustainable growth ≈ ${pctStr(sgr)} = ROE × retention). Earnings growth is faded toward the sustainable rate; near-term out-performance must come from margin expansion or external capital, not compounding.`
        : `Projected growth is consistent with the firm's sustainable growth rate (ROE × retention ≈ ${pctStr(sgr)}).`,
    },
    valuation: {
      costOfEquity,
      capm: { riskFree, beta, erp },
      forwardDCF: { value: dcfValue, horizon: DCF_HORIZON, terminalGrowth },
      justifiedPE: { pe: justifiedPE, value: justifiedValue, g: gJust, payout },
      relativePE: { pe: relativePE, value: relativeValue },
      blendedFairValue,
      weights: wRaw,
      evEbitda,
    },
    expectedReturn: {
      currentPrice: fin(currentPrice) ? currentPrice! : null,
      target: target3Y, upsidePct, annualizedReturn,
      hurdle: costOfEquity, verdict, pricedForPerfection, impliedGrowth,
    },
    monteCarlo,
    fcfDCF,
    quality,
    backtest,
  };

  const assumptionPatch: Partial<StockForecast["assumptions"]> = {
    rawEpsCAGR: fin(extrapolatedEpsCAGR) ? (extrapolatedEpsCAGR as number) : base.assumptions?.rawEpsCAGR,
    bearEpsCAGR: cagrOf(currentEPS, bearPath.epsP[VISIBLE_HORIZON - 1], VISIBLE_HORIZON),
    baseEpsCAGR: cagrOf(currentEPS, basePath.epsP[VISIBLE_HORIZON - 1], VISIBLE_HORIZON),
    bullEpsCAGR: cagrOf(currentEPS, bullPath.epsP[VISIBLE_HORIZON - 1], VISIBLE_HORIZON),
    startEPS: currentEPS,
    basePE: Math.round(exitPEBase),
    bearPE: Math.round(exitPEBear),
    bullPE: Math.round(exitPEBull),
  };

  return { detail, projections, assumptionPatch };
}

// ── Monte Carlo over revenue growth × terminal margin × exit multiple ───────
function runMonteCarlo(p: {
  seed: number; startEPS: number; horizon: number;
  revGrowthMean: number; revGrowthSd: number;
  marginStart: number; marginMean: number; marginSd: number;
  exitPEMean: number; exitPESd: number;
  currentPrice: number | null; hurdle: number;
}): AdvancedForecast["monteCarlo"] {
  if (!fin(p.startEPS) || p.startEPS <= 0 || !fin(p.exitPEMean) || p.exitPEMean <= 0) return null;
  const rng = mulberry32(p.seed);
  const norm = makeNormal(rng);
  const prices: number[] = [];
  const marginStart = fin(p.marginStart) && p.marginStart > 0 ? p.marginStart : p.marginMean;
  for (let i = 0; i < MC_RUNS; i++) {
    const g = clamp(norm(p.revGrowthMean, p.revGrowthSd), -0.25, 0.45);
    const mEnd = Math.max(0.01, norm(p.marginMean, p.marginSd));
    const exitPE = Math.max(3, norm(p.exitPEMean, p.exitPESd));
    // earnings scale with revenue growth × margin shift
    const marginRatio = marginStart > 0 ? mEnd / marginStart : 1;
    const epsH = p.startEPS * Math.pow(1 + g, p.horizon) * clamp(marginRatio, 0.3, 2.5);
    prices.push(Math.max(0, epsH * exitPE));
  }
  prices.sort((a, b) => a - b);
  const q = (f: number) => prices[clamp(Math.floor(f * (prices.length - 1)), 0, prices.length - 1)];
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const probLoss = p.currentPrice && p.currentPrice > 0
    ? prices.filter(x => x < p.currentPrice!).length / prices.length : 0;
  const probBeatHurdle = p.currentPrice && p.currentPrice > 0
    ? prices.filter(x => Math.pow(x / p.currentPrice!, 1 / p.horizon) - 1 > p.hurdle).length / prices.length : 0;
  // histogram (24 buckets between p2 and p98 to avoid outlier squash)
  const lo = q(0.02), hi = q(0.98), nb = 24;
  const width = (hi - lo) / nb || 1;
  const hist = Array.from({ length: nb }, (_, k) => ({ x: lo + (k + 0.5) * width, count: 0 }));
  for (const x of prices) {
    if (x < lo || x > hi) continue;
    const k = clamp(Math.floor((x - lo) / width), 0, nb - 1);
    hist[k].count++;
  }
  return {
    runs: MC_RUNS, horizonYears: p.horizon,
    p10: q(0.10), p25: q(0.25), p50: q(0.50), p75: q(0.75), p90: q(0.90),
    mean, probLoss, probBeatHurdle, histogram: hist,
    inputs: { revGrowthSd: p.revGrowthSd, marginSd: p.marginSd, exitPESd: p.exitPESd },
  };
}

// ── quality overlay from forensic report ────────────────────────────────────
function buildQuality(fr: ForensicReport | null, target: number | null): AdvancedForecast["quality"] {
  // Guard against both a missing report AND a structured error report
  // (fetchForensicData returns a {status:'error'} object — not null — on failure).
  // Treating an error object as "available" would wrongly emit a clean bill of health.
  const unavailable: AdvancedForecast["quality"] = {
    available: false, beneishScore: null, beneishVerdict: null, cashConversion: null,
    accrualRatio: null, flags: [], confidenceHaircut: 0, qualityAdjustedTarget: target,
    note: "Earnings-quality data unavailable.",
    verdict: "mixed", reason: "Earnings-quality data unavailable.", fcfTrend: null,
  };
  if (!fr || fr.status !== "ok") return unavailable;

  const beneishScore = fr.beneish?.score ?? null;
  const beneishVerdict = fr.beneish?.verdict ?? null;
  const ccrArr = (fr.metrics?.cashConversionRatio ?? []).filter(fin) as number[];
  const cashConversion = ccrArr.length ? ccrArr[ccrArr.length - 1] : null;
  const accArr = (fr.metrics?.accrualRatio ?? []).filter(fin) as number[];
  const accrualRatio = accArr.length ? accArr[accArr.length - 1] : null;

  const flags: { label: string; severity: "high" | "medium" | "low" }[] = [];
  let haircut = 0;
  if (beneishVerdict === "manipulator" || (fin(beneishScore) && (beneishScore as number) > -1.78)) {
    flags.push({ label: `Beneish M-Score elevated (${fin(beneishScore) ? (beneishScore as number).toFixed(2) : "n/a"}) — earnings-manipulation risk`, severity: "high" });
    haircut += 0.15;
  } else if (beneishVerdict === "gray") {
    flags.push({ label: `Beneish M-Score in the grey zone (${fin(beneishScore) ? (beneishScore as number).toFixed(2) : "n/a"}) — monitor earnings quality`, severity: "low" });
    haircut += 0.05;
  }
  if (fin(cashConversion) && (cashConversion as number) < 0.6) {
    flags.push({ label: `Weak cash conversion (CFO/PAT ${(cashConversion as number).toFixed(2)}) — earnings not backed by cash`, severity: "medium" });
    haircut += 0.10;
  }
  if (fin(accrualRatio) && (accrualRatio as number) > 0.20) {
    flags.push({ label: `High accruals (${(accrualRatio as number).toFixed(2)}) — aggressive revenue recognition possible`, severity: "medium" });
    haircut += 0.08;
  }
  haircut = clamp(haircut, 0, 0.30);
  const qualityAdjustedTarget = fin(target) ? (target as number) * (1 - haircut) : null;

  // FCF trend: direction of free cash flow over last 3 positive values
  let fcfTrend: "improving" | "declining" | "stable" | null = null;
  const fcfAll = (fr.cashFlows?.fcf ?? []).filter(fin) as number[];
  const fcfPos = fcfAll.filter(v => v > 0);
  if (fcfPos.length >= 3) {
    const last3 = fcfPos.slice(-3);
    const slope = (last3[2] - last3[0]) / 2;
    const threshold = Math.abs(last3[0]) * 0.1;
    fcfTrend = slope > threshold ? "improving" : slope < -threshold ? "declining" : "stable";
  }

  // RAG verdict + one-line reason
  const isRedFlag = beneishVerdict === "manipulator" || (fin(beneishScore) && (beneishScore as number) > -1.78);
  const isWeak = (fin(cashConversion) && (cashConversion as number) < 0.6) ||
                 (fin(accrualRatio) && (accrualRatio as number) > 0.20);
  const isGray = beneishVerdict === "gray";

  let verdict: AdvancedForecast["quality"]["verdict"];
  let reason: string;
  if (isRedFlag) {
    verdict = "red-flag";
    reason = `Beneish M-Score elevated (${fin(beneishScore) ? (beneishScore as number).toFixed(2) : "n/a"}) — potential earnings-manipulation risk.`;
  } else if (isWeak && isGray) {
    verdict = "red-flag";
    reason = `Multiple quality concerns: grey-zone Beneish score combined with weak cash conversion or high accruals.`;
  } else if (isWeak) {
    verdict = "weak";
    if (fin(cashConversion) && (cashConversion as number) < 0.6) {
      reason = `Earnings quality is weak — CFO is only ${((cashConversion as number) * 100).toFixed(0)}% of reported PAT. Profits may not be fully converting to cash.`;
    } else {
      reason = `High accrual ratio (${(accrualRatio as number).toFixed(2)}) — revenue recognition may be aggressive; cash earnings lag reported profits.`;
    }
  } else if (isGray || fcfTrend === "declining") {
    verdict = "mixed";
    reason = isGray
      ? `Beneish M-Score in the grey zone (${fin(beneishScore) ? (beneishScore as number).toFixed(2) : "n/a"}) — monitor for further deterioration in earnings quality.`
      : `FCF trend is declining even as reported profits grow — worth monitoring cash conversion over coming quarters.`;
  } else {
    verdict = "strong";
    reason = `Cash conversion, accrual ratio and Beneish M-Score are all within normal ranges — no earnings-quality concerns.`;
  }

  return {
    available: true, beneishScore, beneishVerdict, cashConversion, accrualRatio,
    flags, confidenceHaircut: haircut, qualityAdjustedTarget,
    note: flags.length
      ? `${flags.length} earnings-quality flag(s); base target haircut ${(haircut * 100).toFixed(0)}% for confidence.`
      : "No major earnings-quality flags; full confidence in the base target.",
    verdict, reason, fcfTrend,
  };
}

// ── backtest: replay the base-growth method as of t−3y ──────────────────────
function runBacktest(years: string[], eps: (number | null)[], sales: (number | null)[], shares: number, mktTerminal: number): AdvancedForecast["backtest"] {
  const n = years.length;
  if (n < 6) return { available: false, trainedThroughFY: null, rows: [], medianAbsErrorPct: null, directionalAccuracy: null, note: "Need ≥6 years of history to backtest." };
  const k = n - 4; // train through index k, predict k+1..k+3
  const trainEps = eps.slice(0, k + 1);
  const trainSales = sales.slice(0, k + 1);
  const g = robustCAGR(trainSales) ?? robustCAGR(trainEps) ?? mktTerminal;
  const baseG = clamp(0.6 * g + 0.4 * mktTerminal, -0.10, 0.30);
  let startEps = NaN;
  for (let i = k; i >= 0; i--) { if (fin(eps[i]) && (eps[i] as number) > 0) { startEps = eps[i] as number; break; } }
  if (!fin(startEps)) return { available: false, trainedThroughFY: years[k] ?? null, rows: [], medianAbsErrorPct: null, directionalAccuracy: null, note: "No positive training EPS." };

  const rows: { year: string; predicted: number; actual: number | null; errorPct: number | null }[] = [];
  const errs: number[] = []; let dirHit = 0, dirTot = 0;
  for (let j = 1; j <= 3; j++) {
    const idx = k + j;
    if (idx >= n) break;
    const predicted = startEps * Math.pow(1 + baseG, j);
    const actual = fin(eps[idx]) ? (eps[idx] as number) : null;
    // Error from the investor's perspective: actual vs predicted. Negative => model
    // over-predicted (actual EPS came in below forecast), shown red on the client.
    const errorPct = fin(actual) && (actual as number) !== 0 ? ((actual as number) - predicted) / Math.abs(actual as number) * 100 : null;
    if (fin(errorPct)) errs.push(Math.abs(errorPct as number));
    if (fin(actual)) {
      dirTot++;
      const predUp = predicted >= startEps, actUp = (actual as number) >= startEps;
      if (predUp === actUp) dirHit++;
    }
    rows.push({ year: years[idx], predicted, actual, errorPct });
  }
  return {
    available: rows.length > 0,
    trainedThroughFY: years[k] ?? null,
    rows,
    medianAbsErrorPct: errs.length ? median(errs) : null,
    directionalAccuracy: dirTot ? (dirHit / dirTot) * 100 : null,
    note: `Model trained on data through ${years[k]} and asked to predict the ${rows.length} following year(s) of EPS that actually occurred.`,
  };
}

// ── misc helpers ────────────────────────────────────────────────────────────
function lastDefined(arr: (number | null | undefined)[]): number {
  for (let i = arr.length - 1; i >= 0; i--) if (fin(arr[i])) return arr[i] as number;
  return NaN;
}
function pct(v: number): number { return fin(v) ? v / 100 : NaN; } // OPM stored as % → fraction
function yoy(arr: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < arr.length; i++) {
    if (fin(arr[i]) && fin(arr[i - 1]) && (arr[i - 1] as number) > 0) out.push((arr[i] as number) / (arr[i - 1] as number) - 1);
  }
  return out;
}
function cagrOf(start: number, end: number, yrs: number): number {
  if (!fin(start) || start <= 0 || !fin(end) || end <= 0 || yrs <= 0) return 0;
  return Math.pow(end / start, 1 / yrs) - 1;
}
function pctStr(v: number | null): string { return fin(v) ? `${((v as number) * 100).toFixed(1)}%` : "n/a"; }
function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
