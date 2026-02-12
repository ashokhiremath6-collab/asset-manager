import { calculateMfPerformance, fetchGrowwFundDetails, fetchNavHistory } from "./mf-data";

export interface FundInput {
  companyId: string;
  companyName: string;
  schemeCode: string;
  portfolioName: string;
  entityName: string | null;
  currentValue: number | null;
  investedValue: number | null;
  units: number | null;
  purchaseDate: string | null;
}

export interface FundScore {
  companyId: string;
  fundName: string;
  schemeCode: string;
  portfolioName: string;
  entityName: string | null;
  category: string | null;
  benchmark: string | null;
  currentValue: number | null;
  investedValue: number | null;
  unrealisedGain: number | null;
  unrealisedGainPct: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdown: number | null;
  stdDeviation: number | null;
  expenseRatio: number | null;
  categoryAvgExpense: number | null;
  aum: number | null;
  fundAge: string | null;
  correlationWithPortfolio: number | null;

  scoreSortino: number;
  scoreSharpe: number;
  scoreDrawdown: number;
  scoreReturns: number;
  scoreCost: number;
  scoreStrategicFit: number;
  compositeScore: number;
  decision: "SELL" | "REDUCE" | "HOLD" | "BUY";
  decisionReason: string;
}

export interface MarketRegime {
  regime: "BULL_EARLY" | "BULL_MID" | "LATE_CYCLE" | "RANGE_BOUND" | "CORRECTING" | "BEAR";
  label: string;
  description: string;
  niftyReturn1m: number | null;
  niftyReturn3m: number | null;
  niftyReturn6m: number | null;
  niftyReturn1y: number | null;
  volatilityRegime: string;
}

export interface DecisionEngineResult {
  marketRegime: MarketRegime;
  funds: FundScore[];
  sellFunds: FundScore[];
  reduceFunds: FundScore[];
  holdFunds: FundScore[];
  buyFunds: FundScore[];
  portfolioSummary: {
    totalCurrentValue: number;
    totalInvestedValue: number;
    totalUnrealisedGain: number;
    avgCompositeScore: number;
    avgSharpe: number | null;
    avgSortino: number | null;
    fundCount: number;
  };
  generatedAt: string;
}

const NIFTY_500_TRI_SCHEME = "147625";

async function detectMarketRegime(): Promise<MarketRegime> {
  try {
    const data = await fetchNavHistory(NIFTY_500_TRI_SCHEME);
    if (!data || !data.data || data.data.length < 252) {
      return defaultRegime();
    }

    const entries = data.data;
    const parseNav = (e: any) => parseFloat(e.nav);
    const latestNav = parseNav(entries[0]);

    const getNavDaysAgo = (days: number): number | null => {
      const target = entries[Math.min(days, entries.length - 1)];
      return target ? parseNav(target) : null;
    };

    const nav1m = getNavDaysAgo(22);
    const nav3m = getNavDaysAgo(66);
    const nav6m = getNavDaysAgo(132);
    const nav1y = getNavDaysAgo(252);

    const ret1m = nav1m ? ((latestNav - nav1m) / nav1m) * 100 : null;
    const ret3m = nav3m ? ((latestNav - nav3m) / nav3m) * 100 : null;
    const ret6m = nav6m ? ((latestNav - nav6m) / nav6m) * 100 : null;
    const ret1y = nav1y ? ((latestNav - nav1y) / nav1y) * 100 : null;

    const dailyReturns: number[] = [];
    const recent = entries.slice(0, Math.min(66, entries.length));
    for (let i = 0; i < recent.length - 1; i++) {
      const curr = parseNav(recent[i]);
      const prev = parseNav(recent[i + 1]);
      if (prev > 0) dailyReturns.push((curr - prev) / prev);
    }
    const recentVol = dailyReturns.length > 10
      ? Math.sqrt(dailyReturns.reduce((s, r) => s + r * r, 0) / dailyReturns.length) * Math.sqrt(252) * 100
      : null;

    const sma50 = entries.slice(0, 50).reduce((s: number, e: any) => s + parseNav(e), 0) / 50;
    const sma200 = entries.slice(0, 200).reduce((s: number, e: any) => s + parseNav(e), 0) / 200;
    const trendUp = sma50 > sma200;
    const trendStrength = sma200 > 0 ? ((sma50 - sma200) / sma200) * 100 : 0;

    const volRegime = recentVol !== null
      ? (recentVol > 25 ? "HIGH" : recentVol > 15 ? "MODERATE" : "LOW")
      : "UNKNOWN";

    let regime: MarketRegime["regime"];
    let label: string;
    let description: string;

    if (trendUp && (ret3m ?? 0) > 5 && volRegime !== "HIGH") {
      if ((ret1y ?? 0) > 20 && trendStrength > 8) {
        regime = "LATE_CYCLE";
        label = "Late-Cycle / Overheated";
        description = "Strong rally with extended valuations. Penalise unrewarded beta. Shift to quality risk.";
      } else if ((ret3m ?? 0) > 3) {
        regime = "BULL_MID";
        label = "Bull (Mid-Cycle)";
        description = "Healthy uptrend with moderate momentum. Tolerate volatility where returns justify it.";
      } else {
        regime = "BULL_EARLY";
        label = "Bull (Early Cycle)";
        description = "Emerging uptrend after correction. Good time to add quality risk.";
      }
    } else if (!trendUp && (ret3m ?? 0) < -5) {
      if ((ret6m ?? 0) < -15) {
        regime = "BEAR";
        label = "Bear / Risk-off";
        description = "Extended decline. Cut only structurally inefficient funds. Retain long-term efficiency.";
      } else {
        regime = "CORRECTING";
        label = "Correcting";
        description = "Market pullback in progress. Replace inefficient risk. Favour faster recovery funds.";
      }
    } else {
      regime = "RANGE_BOUND";
      label = "Range-bound";
      description = "Market in consolidation. Focus on risk-adjusted efficiency. Avoid overpaying for beta.";
    }

    return {
      regime,
      label,
      description,
      niftyReturn1m: ret1m ? Math.round(ret1m * 100) / 100 : null,
      niftyReturn3m: ret3m ? Math.round(ret3m * 100) / 100 : null,
      niftyReturn6m: ret6m ? Math.round(ret6m * 100) / 100 : null,
      niftyReturn1y: ret1y ? Math.round(ret1y * 100) / 100 : null,
      volatilityRegime: volRegime,
    };
  } catch (err) {
    console.error("[mf-decision] Error detecting market regime:", err);
    return defaultRegime();
  }
}

function defaultRegime(): MarketRegime {
  return {
    regime: "RANGE_BOUND",
    label: "Range-bound (Default)",
    description: "Unable to determine market regime. Using neutral assumptions.",
    niftyReturn1m: null,
    niftyReturn3m: null,
    niftyReturn6m: null,
    niftyReturn1y: null,
    volatilityRegime: "UNKNOWN",
  };
}

function scoreSortino(sortino: number | null): number {
  if (sortino === null) return 2.5;
  if (sortino >= 3.0) return 5.0;
  if (sortino >= 2.0) return 4.5;
  if (sortino >= 1.5) return 4.0;
  if (sortino >= 1.0) return 3.5;
  if (sortino >= 0.7) return 3.0;
  if (sortino >= 0.4) return 2.5;
  if (sortino >= 0.0) return 2.0;
  return 1.0;
}

function scoreSharpe(sharpe: number | null): number {
  if (sharpe === null) return 2.5;
  if (sharpe >= 2.0) return 5.0;
  if (sharpe >= 1.5) return 4.5;
  if (sharpe >= 1.0) return 4.0;
  if (sharpe >= 0.7) return 3.5;
  if (sharpe >= 0.5) return 3.0;
  if (sharpe >= 0.2) return 2.5;
  if (sharpe >= 0.0) return 2.0;
  return 1.0;
}

function scoreDrawdown(maxDD: number | null): number {
  if (maxDD === null) return 2.5;
  const absDd = Math.abs(maxDD);
  if (absDd <= 5) return 5.0;
  if (absDd <= 10) return 4.5;
  if (absDd <= 15) return 4.0;
  if (absDd <= 20) return 3.5;
  if (absDd <= 25) return 3.0;
  if (absDd <= 30) return 2.5;
  if (absDd <= 40) return 2.0;
  return 1.0;
}

function scoreReturns(return1y: number | null, return3y: number | null): number {
  const r1y = return1y ?? null;
  const r3y = return3y ?? null;
  if (r1y === null && r3y === null) return 2.5;
  const w1y = r3y !== null ? 0.4 : 1.0;
  const w3y = r1y !== null ? 0.6 : 1.0;
  let score = 0;
  let totalWeight = 0;
  if (r1y !== null) {
    let s1y: number;
    if (r1y >= 30) s1y = 5.0;
    else if (r1y >= 20) s1y = 4.5;
    else if (r1y >= 15) s1y = 4.0;
    else if (r1y >= 10) s1y = 3.5;
    else if (r1y >= 5) s1y = 3.0;
    else if (r1y >= 0) s1y = 2.0;
    else if (r1y >= -10) s1y = 1.5;
    else s1y = 1.0;
    score += s1y * w1y;
    totalWeight += w1y;
  }
  if (r3y !== null) {
    let s3y: number;
    if (r3y >= 20) s3y = 5.0;
    else if (r3y >= 15) s3y = 4.5;
    else if (r3y >= 12) s3y = 4.0;
    else if (r3y >= 10) s3y = 3.5;
    else if (r3y >= 7) s3y = 3.0;
    else if (r3y >= 4) s3y = 2.5;
    else if (r3y >= 0) s3y = 2.0;
    else s3y = 1.0;
    score += s3y * w3y;
    totalWeight += w3y;
  }
  return Math.round((score / totalWeight) * 10) / 10;
}

function scoreCost(expenseRatio: number | null): number {
  if (expenseRatio === null) return 3.0;
  if (expenseRatio <= 0.1) return 5.0;
  if (expenseRatio <= 0.3) return 4.5;
  if (expenseRatio <= 0.5) return 4.0;
  if (expenseRatio <= 0.8) return 3.5;
  if (expenseRatio <= 1.0) return 3.0;
  if (expenseRatio <= 1.5) return 2.5;
  if (expenseRatio <= 2.0) return 2.0;
  return 1.0;
}

function scoreStrategicFit(
  category: string | null,
  regime: MarketRegime["regime"],
  sharpe: number | null,
  sortino: number | null,
  maxDD: number | null
): number {
  let base = 3.0;

  const catLower = (category || "").toLowerCase();
  const isAggressive = catLower.includes("small") || catLower.includes("mid") || catLower.includes("sectoral") || catLower.includes("thematic");
  const isDefensive = catLower.includes("large") || catLower.includes("balanced") || catLower.includes("hybrid") || catLower.includes("debt") || catLower.includes("gilt");
  const isIndex = catLower.includes("index") || catLower.includes("etf");

  if (regime === "BULL_EARLY" || regime === "BULL_MID") {
    if (isAggressive) base += 0.5;
    if ((sortino ?? 0) > 1.0) base += 0.3;
  } else if (regime === "LATE_CYCLE") {
    if (isAggressive && (sortino ?? 0) < 1.0) base -= 0.5;
    if (isDefensive) base += 0.3;
    if (isIndex) base += 0.2;
  } else if (regime === "CORRECTING") {
    if (isAggressive && Math.abs(maxDD ?? 0) > 25) base -= 0.5;
    if (isDefensive) base += 0.3;
  } else if (regime === "BEAR") {
    if (isAggressive && (sharpe ?? 0) < 0.5) base -= 0.8;
    if (isDefensive) base += 0.5;
  }

  return Math.max(1, Math.min(5, Math.round(base * 10) / 10));
}

function computeComposite(
  sSortino: number,
  sSharpe: number,
  sDrawdown: number,
  sReturns: number,
  sCorrelation: number,
  sCost: number
): number {
  return Math.round(
    (sSortino * 0.30 + sSharpe * 0.15 + sDrawdown * 0.20 + sReturns * 0.15 + sCorrelation * 0.10 + sCost * 0.10) * 100
  ) / 100;
}

function getDecision(composite: number): "SELL" | "REDUCE" | "HOLD" | "BUY" {
  if (composite < 2.8) return "SELL";
  if (composite < 3.3) return "REDUCE";
  if (composite < 3.8) return "HOLD";
  return "BUY";
}

function getDecisionReason(fund: FundScore): string {
  const parts: string[] = [];
  if (fund.decision === "SELL") {
    if (fund.scoreSortino < 2.5) parts.push(`Poor Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"}) — risk not compensated`);
    if (fund.scoreSharpe < 2.5) parts.push(`Weak Sharpe (${fund.sharpeRatio?.toFixed(2) ?? "N/A"}) — low return efficiency`);
    if (fund.scoreReturns < 2.5) parts.push(`Weak returns (1Y: ${fund.return1y?.toFixed(1) ?? "N/A"}%, 3Y: ${fund.return3y?.toFixed(1) ?? "N/A"}%)`);
    if (fund.scoreDrawdown < 2.5) parts.push(`Deep drawdown (${fund.maxDrawdown?.toFixed(1) ?? "N/A"}%) without recovery`);
    if (fund.scoreCost < 2.5) parts.push(`High expense ratio (${fund.expenseRatio?.toFixed(2) ?? "N/A"}%)`);
  } else if (fund.decision === "REDUCE") {
    if (fund.compositeScore < 3.1) parts.push(`Below-average risk-adjusted efficiency (${fund.compositeScore.toFixed(2)})`);
    if (fund.scoreReturns < 3.0) parts.push(`Underwhelming returns (1Y: ${fund.return1y?.toFixed(1) ?? "N/A"}%, 3Y: ${fund.return3y?.toFixed(1) ?? "N/A"}%)`);
    if ((fund.correlationWithPortfolio ?? 0) > 0.85) parts.push("High correlation limits incremental benefit");
    if (fund.scoreCost < 3.0) parts.push(`Cost drag from expense ratio (${fund.expenseRatio?.toFixed(2) ?? "N/A"}%)`);
  } else if (fund.decision === "HOLD") {
    parts.push(`Acceptable risk-adjusted returns (composite ${fund.compositeScore.toFixed(2)})`);
    if (fund.scoreReturns >= 3.5) parts.push(`Solid returns (1Y: ${fund.return1y?.toFixed(1) ?? "N/A"}%)`);
    if (fund.scoreSortino >= 3.0) parts.push(`Decent downside protection (Sortino ${fund.sortinoRatio?.toFixed(2) ?? "N/A"})`);
  } else {
    if (fund.scoreReturns >= 4.0) parts.push(`Strong returns (1Y: ${fund.return1y?.toFixed(1) ?? "N/A"}%, 3Y: ${fund.return3y?.toFixed(1) ?? "N/A"}%)`);
    if (fund.scoreSortino >= 4.0) parts.push(`Strong Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"}) — excellent risk-adjusted returns`);
    if (fund.scoreSharpe >= 3.5) parts.push(`Good Sharpe (${fund.sharpeRatio?.toFixed(2) ?? "N/A"}) — efficient returns`);
    if (fund.scoreDrawdown >= 4.0) parts.push(`Controlled drawdown (${fund.maxDrawdown?.toFixed(1) ?? "N/A"}%)`);
  }
  return parts.length > 0 ? parts.join(". ") + "." : `Composite score: ${fund.compositeScore.toFixed(2)}`;
}

function computeCorrelationMatrix(
  navSeries: Map<string, Map<string, number>>
): Map<string, Map<string, number>> {
  const codes = [...navSeries.keys()];
  const correlations = new Map<string, Map<string, number>>();

  const commonDates = new Set<string>();
  if (codes.length > 0) {
    const firstSeries = navSeries.get(codes[0])!;
    for (const date of firstSeries.keys()) {
      let allHave = true;
      for (let i = 1; i < codes.length; i++) {
        if (!navSeries.get(codes[i])?.has(date)) {
          allHave = false;
          break;
        }
      }
      if (allHave) commonDates.add(date);
    }
  }

  const sortedDates = [...commonDates].sort();
  const recentDates = sortedDates.slice(-252);

  for (const codeA of codes) {
    const row = new Map<string, number>();
    const seriesA = navSeries.get(codeA)!;
    const returnsA: number[] = [];
    for (let i = 1; i < recentDates.length; i++) {
      const curr = seriesA.get(recentDates[i])!;
      const prev = seriesA.get(recentDates[i - 1])!;
      if (prev > 0) returnsA.push((curr - prev) / prev);
    }

    for (const codeB of codes) {
      if (codeA === codeB) {
        row.set(codeB, 1.0);
        continue;
      }
      const seriesB = navSeries.get(codeB)!;
      const returnsB: number[] = [];
      for (let i = 1; i < recentDates.length; i++) {
        const curr = seriesB.get(recentDates[i])!;
        const prev = seriesB.get(recentDates[i - 1])!;
        if (prev > 0) returnsB.push((curr - prev) / prev);
      }

      const n = Math.min(returnsA.length, returnsB.length);
      if (n < 20) {
        row.set(codeB, 0.5);
        continue;
      }

      const meanA = returnsA.slice(0, n).reduce((s, v) => s + v, 0) / n;
      const meanB = returnsB.slice(0, n).reduce((s, v) => s + v, 0) / n;
      let cov = 0, varA = 0, varB = 0;
      for (let i = 0; i < n; i++) {
        const dA = returnsA[i] - meanA;
        const dB = returnsB[i] - meanB;
        cov += dA * dB;
        varA += dA * dA;
        varB += dB * dB;
      }
      const denom = Math.sqrt(varA * varB);
      row.set(codeB, denom > 0 ? cov / denom : 0.5);
    }
    correlations.set(codeA, row);
  }

  return correlations;
}

function avgCorrelation(code: string, correlations: Map<string, Map<string, number>>): number {
  const row = correlations.get(code);
  if (!row || row.size <= 1) return 0.5;
  let sum = 0;
  let count = 0;
  for (const [k, v] of row) {
    if (k !== code) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : 0.5;
}

function scoreCorrelation(avgCorr: number): number {
  if (avgCorr <= 0.3) return 5.0;
  if (avgCorr <= 0.5) return 4.0;
  if (avgCorr <= 0.65) return 3.5;
  if (avgCorr <= 0.75) return 3.0;
  if (avgCorr <= 0.85) return 2.5;
  if (avgCorr <= 0.95) return 2.0;
  return 1.5;
}

export async function runDecisionEngine(fundInputs: FundInput[]): Promise<DecisionEngineResult> {
  const regime = await detectMarketRegime();

  const navSeries = new Map<string, Map<string, number>>();
  const perfResults = new Map<string, any>();
  const growwResults = new Map<string, any>();

  await Promise.all(
    fundInputs.map(async (fund) => {
      try {
        const [perf, navData, groww] = await Promise.all([
          calculateMfPerformance(fund.schemeCode),
          fetchNavHistory(fund.schemeCode),
          fetchGrowwFundDetails(fund.companyName, fund.schemeCode),
        ]);

        if (perf) perfResults.set(fund.schemeCode, perf);
        if (groww) growwResults.set(fund.schemeCode, groww);

        if (navData?.data) {
          const series = new Map<string, number>();
          for (const entry of navData.data) {
            series.set(entry.date, parseFloat(entry.nav));
          }
          navSeries.set(fund.schemeCode, series);
        }
      } catch (err) {
        console.error(`[mf-decision] Error fetching data for ${fund.companyName}:`, err);
      }
    })
  );

  const correlations = computeCorrelationMatrix(navSeries);

  const funds: FundScore[] = fundInputs.map((fund) => {
    const perf = perfResults.get(fund.schemeCode);
    const groww = growwResults.get(fund.schemeCode);

    const sharpe = perf?.sharpeRatio ?? null;
    const sortino = perf?.sortinoRatio ?? null;
    const maxDD = perf?.maxDrawdown ?? null;
    const stdDev = perf?.stdDeviation ?? null;
    const expense = groww?.expenseRatio ?? null;
    const category = groww?.category || perf?.category || null;
    const benchmark = groww?.benchmark || null;
    const aum = groww?.aum ?? null;
    const fundAge = perf?.fundAge ?? null;

    const avgCorr = avgCorrelation(fund.schemeCode, correlations);
    const corrScore = scoreCorrelation(avgCorr);

    const sSortino = scoreSortino(sortino);
    const sSharpe = scoreSharpe(sharpe);
    const sDrawdown = scoreDrawdown(maxDD);
    const r1y = perf?.return1y ? Math.round(perf.return1y * 100) / 100 : null;
    const r3y = perf?.return3y ? Math.round(perf.return3y * 100) / 100 : null;
    const sReturns = scoreReturns(r1y, r3y);
    const sCost = scoreCost(expense);
    const sStrategic = scoreStrategicFit(category, regime.regime, sharpe, sortino, maxDD);

    const sCorrelation = corrScore;
    const composite = computeComposite(sSortino, sSharpe, sDrawdown, sReturns, sCorrelation, sCost);

    const regimeAdjusted = applyRegimeAdjustment(composite, regime.regime, category, sortino, sharpe, maxDD);

    const unrealisedGain = (fund.currentValue != null && fund.investedValue != null)
      ? fund.currentValue - fund.investedValue : null;
    const unrealisedGainPct = (unrealisedGain != null && fund.investedValue && fund.investedValue > 0)
      ? (unrealisedGain / fund.investedValue) * 100 : null;

    const decision = getDecision(regimeAdjusted);

    const fundScore: FundScore = {
      companyId: fund.companyId,
      fundName: fund.companyName,
      schemeCode: fund.schemeCode,
      portfolioName: fund.portfolioName,
      entityName: fund.entityName,
      category,
      benchmark,
      currentValue: fund.currentValue,
      investedValue: fund.investedValue,
      unrealisedGain,
      unrealisedGainPct: unrealisedGainPct ? Math.round(unrealisedGainPct * 100) / 100 : null,
      return1y: r1y,
      return3y: r3y,
      return5y: perf?.return5y ? Math.round(perf.return5y * 100) / 100 : null,
      sharpeRatio: sharpe ? Math.round(sharpe * 100) / 100 : null,
      sortinoRatio: sortino ? Math.round(sortino * 100) / 100 : null,
      maxDrawdown: maxDD ? Math.round(maxDD * 100) / 100 : null,
      stdDeviation: stdDev ? Math.round(stdDev * 100) / 100 : null,
      expenseRatio: expense ? Math.round(expense * 100) / 100 : null,
      categoryAvgExpense: null,
      aum,
      fundAge,
      correlationWithPortfolio: Math.round(avgCorr * 100) / 100,
      scoreSortino: sSortino,
      scoreSharpe: sSharpe,
      scoreDrawdown: sDrawdown,
      scoreReturns: sReturns,
      scoreCost: sCost,
      scoreStrategicFit: sStrategic,
      compositeScore: regimeAdjusted,
      decision,
      decisionReason: "",
    };

    fundScore.decisionReason = getDecisionReason(fundScore);
    return fundScore;
  });

  funds.sort((a, b) => b.compositeScore - a.compositeScore);

  const sellFunds = funds.filter(f => f.decision === "SELL");
  const reduceFunds = funds.filter(f => f.decision === "REDUCE");
  const holdFunds = funds.filter(f => f.decision === "HOLD");
  const buyFunds = funds.filter(f => f.decision === "BUY");

  const totalCurrent = funds.reduce((s, f) => s + (f.currentValue ?? 0), 0);
  const totalInvested = funds.reduce((s, f) => s + (f.investedValue ?? 0), 0);
  const sharpes = funds.filter(f => f.sharpeRatio != null).map(f => f.sharpeRatio!);
  const sortinos = funds.filter(f => f.sortinoRatio != null).map(f => f.sortinoRatio!);

  return {
    marketRegime: regime,
    funds,
    sellFunds,
    reduceFunds,
    holdFunds,
    buyFunds,
    portfolioSummary: {
      totalCurrentValue: Math.round(totalCurrent),
      totalInvestedValue: Math.round(totalInvested),
      totalUnrealisedGain: Math.round(totalCurrent - totalInvested),
      avgCompositeScore: funds.length > 0
        ? Math.round(funds.reduce((s, f) => s + f.compositeScore, 0) / funds.length * 100) / 100
        : 0,
      avgSharpe: sharpes.length > 0
        ? Math.round(sharpes.reduce((s, v) => s + v, 0) / sharpes.length * 100) / 100
        : null,
      avgSortino: sortinos.length > 0
        ? Math.round(sortinos.reduce((s, v) => s + v, 0) / sortinos.length * 100) / 100
        : null,
      fundCount: funds.length,
    },
    generatedAt: new Date().toISOString(),
  };
}

function applyRegimeAdjustment(
  composite: number,
  regime: MarketRegime["regime"],
  category: string | null,
  sortino: number | null,
  sharpe: number | null,
  maxDD: number | null
): number {
  let adjustment = 0;
  const catLower = (category || "").toLowerCase();
  const isAggressive = catLower.includes("small") || catLower.includes("mid") || catLower.includes("sectoral") || catLower.includes("thematic");

  if (regime === "BULL_EARLY" || regime === "BULL_MID") {
    if (isAggressive && (sortino ?? 0) > 0.8) adjustment += 0.15;
  } else if (regime === "LATE_CYCLE") {
    if (isAggressive && (sortino ?? 0) < 0.7) adjustment -= 0.2;
  } else if (regime === "CORRECTING") {
    if (Math.abs(maxDD ?? 0) > 25 && (sharpe ?? 0) < 0.5) adjustment -= 0.15;
  } else if (regime === "BEAR") {
    if (isAggressive && (sharpe ?? 0) < 0.3) adjustment -= 0.25;
  }

  return Math.round((composite + adjustment) * 100) / 100;
}
