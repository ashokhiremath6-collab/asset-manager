import { calculateMfPerformance, calculateBenchmarkReturns, fetchGrowwFundDetails, fetchNavHistory, fetchMfHoldings } from "./mf-data";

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
  fundManager: string | null;
  managerSince: string | null;
  cachedReturn1y: number | null;
  cachedReturn3y: number | null;
  cachedReturn5y: number | null;
  cachedSharpe: number | null;
  cachedSortino: number | null;
  cachedMaxDD: number | null;
  cachedStdDev: number | null;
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
  alpha3y: number | null;
  alpha5y: number | null;
  consistency: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdown: number | null;
  stdDeviation: number | null;
  expenseRatio: number | null;
  categoryAvgExpense: number | null;
  aum: number | null;
  fundAge: string | null;
  correlationWithPortfolio: number | null;

  scoreReturns: number;
  scoreSortino: number;
  scoreSharpe: number;
  scoreDrawdown: number;
  scoreDiversification: number;
  scoreCost: number;
  scoreAUM: number;
  scoreFundAge: number;
  scoreConcentration: number;
  scoreSectorConcentration: number;
  scoreCapConcentration: number;
  compositeScore: number;
  decision: "SELL" | "REDUCE" | "HOLD_WATCH" | "HOLD_ACCUMULATE" | "BUY";
  decisionLabel: string;
  decisionReason: string;
  fundManager: string | null;
  managerSince: string | null;
  managerHistory: { id: string; managerName: string; startDate: string | null; endDate: string | null; isCurrent: boolean; source: string }[];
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

export interface PortfolioAnalytics {
  marketCapDistribution: { category: string; pct: number; value: number; count: number }[];
  sectorAllocation: { sector: string; pct: number }[];
  expenseRatioSummary: {
    weightedAvg: number | null;
    min: number | null;
    max: number | null;
    fundExpenseRatios: { fundName: string; expenseRatio: number | null; weight: number }[];
  };
}

export interface DecisionEngineResult {
  marketRegime: MarketRegime;
  funds: FundScore[];
  sellFunds: FundScore[];
  reduceFunds: FundScore[];
  holdWatchFunds: FundScore[];
  holdAccumulateFunds: FundScore[];
  buyFunds: FundScore[];
  portfolioSummary: {
    totalCurrentValue: number;
    totalInvestedValue: number;
    totalUnrealisedGain: number;
    avgCompositeScore: number;
    avgSharpe: number | null;
    avgSortino: number | null;
    fundCount: number;
    weightedReturn1y: number | null;
    weightedReturn3y: number | null;
    weightedReturn5y: number | null;
  };
  portfolioAnalytics?: PortfolioAnalytics;
  benchmarkReturns: { return1y: number | null; return3y: number | null; return5y: number | null; label: string };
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

function scoreAlpha(alpha: number | null): number {
  if (alpha === null) return 2.5;
  if (alpha >= 3.0) return 5;
  if (alpha >= 1.5) return 4;
  if (alpha >= -0.5) return 3;
  if (alpha >= -2.0) return 2;
  return 1;
}

function scoreAbsoluteCAGR(cagr: number | null): number {
  if (cagr === null) return 2.5;
  if (cagr >= 20) return 5.0;
  if (cagr >= 15) return 4.5;
  if (cagr >= 12) return 4.0;
  if (cagr >= 8) return 3.0;
  if (cagr >= 4) return 2.0;
  if (cagr >= 0) return 1.5;
  return 1.0;
}

function scoreConsistency(hitRate: number | null): number {
  if (hitRate === null) return 2.5;
  if (hitRate >= 0.75) return 5.0;
  if (hitRate >= 0.65) return 4.0;
  if (hitRate >= 0.55) return 3.0;
  if (hitRate >= 0.45) return 2.0;
  return 1.0;
}

function computeScoreReturns(
  alpha5y: number | null,
  alpha3y: number | null,
  consistency: number | null,
  absoluteCAGR: number | null
): number {
  const sAlpha5y = scoreAlpha(alpha5y);
  const sAlpha3y = scoreAlpha(alpha3y);
  const sCons = scoreConsistency(consistency);
  const sCAGR = scoreAbsoluteCAGR(absoluteCAGR);

  const hasAlpha5y = alpha5y !== null;
  const hasAlpha3y = alpha3y !== null;

  let w5y = 0.40, w3y = 0.30, wCons = 0.20, wCAGR = 0.10;
  if (!hasAlpha5y && hasAlpha3y) {
    w3y += w5y;
    w5y = 0;
  } else if (hasAlpha5y && !hasAlpha3y) {
    w5y += w3y;
    w3y = 0;
  } else if (!hasAlpha5y && !hasAlpha3y) {
    wCons += 0.35;
    wCAGR += 0.35;
    w5y = 0;
    w3y = 0;
  }

  return Math.round(
    (sAlpha5y * w5y + sAlpha3y * w3y + sCons * wCons + sCAGR * wCAGR) * 100
  ) / 100;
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

function scoreCorrelation(avgCorr: number): number {
  if (avgCorr <= 0.3) return 5.0;
  if (avgCorr <= 0.5) return 4.0;
  if (avgCorr <= 0.65) return 3.5;
  if (avgCorr <= 0.75) return 3.0;
  if (avgCorr <= 0.85) return 2.5;
  if (avgCorr <= 0.95) return 2.0;
  return 1.5;
}

function scoreAUM(aum: number | null): number {
  if (aum === null) return 3.0;
  if (aum >= 50000) return 5.0;
  if (aum >= 20000) return 4.5;
  if (aum >= 10000) return 4.0;
  if (aum >= 5000) return 3.5;
  if (aum >= 2000) return 3.0;
  if (aum >= 500) return 2.5;
  return 2.0;
}

function scoreFundAge(fundAge: string | null): number {
  if (!fundAge) return 3.0;
  const years = parseFloat(fundAge);
  if (isNaN(years)) return 3.0;
  if (years >= 10) return 5.0;
  if (years >= 7) return 4.5;
  if (years >= 5) return 4.0;
  if (years >= 3) return 3.0;
  if (years >= 1) return 2.0;
  return 1.5;
}

function scoreConcentration(
  fundValue: number | null,
  totalPortfolioValue: number,
  fundCount: number
): number {
  if (fundValue == null || totalPortfolioValue <= 0 || fundCount <= 1) return 3.5;
  const weightPct = (fundValue / totalPortfolioValue) * 100;
  const idealWeight = 100 / fundCount;
  const overweightRatio = weightPct / idealWeight;
  if (overweightRatio <= 1.2) return 5.0;
  if (overweightRatio <= 1.5) return 4.0;
  if (overweightRatio <= 2.0) return 3.0;
  if (overweightRatio <= 3.0) return 2.0;
  return 1.0;
}

function scoreSectorConcentration(
  fundSchemeCode: string,
  fundValue: number | null,
  totalPortfolioValue: number,
  holdingsResults: Map<string, { sectors: { sector: string; pct: number }[] }>,
  portfolioSectorWeights: Map<string, number>
): number {
  if (fundValue == null || totalPortfolioValue <= 0) return 3.5;
  const holdings = holdingsResults.get(fundSchemeCode);
  if (!holdings || holdings.sectors.length === 0) return 3.5;

  const fundWeight = fundValue / totalPortfolioValue;

  let worstPenalty = 0;
  for (const s of holdings.sectors) {
    const portfolioSectorPct = portfolioSectorWeights.get(s.sector) || 0;
    const fundContribution = (s.pct / 100) * fundWeight * 100;

    if (portfolioSectorPct > 20 && fundContribution > 0) {
      const fundShareOfSector = fundContribution / portfolioSectorPct;
      const overexposure = portfolioSectorPct - 20;
      const penalty = overexposure * fundShareOfSector;
      worstPenalty = Math.max(worstPenalty, penalty);
    }
  }

  const fundTopSectorPct = holdings.sectors[0]?.pct || 0;

  if (worstPenalty > 8 || fundTopSectorPct > 55) return 1.5;
  if (worstPenalty > 5 || fundTopSectorPct > 45) return 2.0;
  if (worstPenalty > 3 || fundTopSectorPct > 40) return 2.5;
  if (worstPenalty > 1.5 || fundTopSectorPct > 35) return 3.0;
  if (worstPenalty > 0.5 || fundTopSectorPct > 30) return 3.5;
  if (fundTopSectorPct > 25) return 4.0;
  return 5.0;
}

function scoreCapConcentration(
  category: string | null,
  totalPortfolioValue: number,
  capDistribution: Map<string, number>
): number {
  if (totalPortfolioValue <= 0 || capDistribution.size === 0) return 3.5;

  const cap = classifyMarketCap(category);
  const capPct = capDistribution.get(cap) || 0;

  if (cap === "Flexi Cap" || cap === "Multi Cap" || cap === "Hybrid / Multi Asset") {
    return 5.0;
  }

  if (capPct <= 25) return 5.0;
  if (capPct <= 35) return 4.0;
  if (capPct <= 45) return 3.5;
  if (capPct <= 55) return 3.0;
  if (capPct <= 70) return 2.0;
  return 1.5;
}

function computeComposite(
  sReturns: number,
  sSortino: number,
  sSharpe: number,
  sDrawdown: number,
  sDiversification: number,
  sCost: number,
  sAUM: number,
  sFundAge: number,
  sConcentration: number,
  sSectorConc: number,
  sCapConc: number
): number {
  return Math.round(
    (sReturns * 0.50 +
     sSortino * 0.10 +
     sSharpe * 0.05 +
     sDrawdown * 0.07 +
     sDiversification * 0.04 +
     sCost * 0.05 +
     sAUM * 0.03 +
     sFundAge * 0.03 +
     sConcentration * 0.04 +
     sSectorConc * 0.04 +
     sCapConc * 0.05) * 100
  ) / 100;
}

function applyGuardrails(
  finalScore: number,
  sReturns: number,
  sortino: number | null,
  expenseRatio: number | null,
  sConcentration: number
): number {
  let capped = finalScore;
  if (sReturns <= 2.0) {
    capped = Math.min(capped, 3.0);
  }
  if ((sortino ?? 0) < 0.7 && sReturns < 3.0) {
    capped = Math.min(capped, 2.8);
  }
  if (expenseRatio != null && expenseRatio > 2.0) {
    capped = Math.min(capped, 3.2);
  }
  if (sConcentration <= 1.5) {
    capped = Math.min(capped, 3.4);
  }
  return Math.round(capped * 100) / 100;
}

function getDecision(score: number): FundScore["decision"] {
  if (score >= 4.0) return "BUY";
  if (score >= 3.4) return "HOLD_ACCUMULATE";
  if (score >= 3.0) return "HOLD_WATCH";
  if (score >= 2.6) return "REDUCE";
  return "SELL";
}

function getDecisionLabel(decision: FundScore["decision"]): string {
  switch (decision) {
    case "BUY": return "Buy / Add";
    case "HOLD_ACCUMULATE": return "Hold / Accumulate";
    case "HOLD_WATCH": return "Hold / Watch";
    case "REDUCE": return "Reduce";
    case "SELL": return "Sell / Replace";
  }
}

function getDecisionReason(fund: FundScore): string {
  const parts: string[] = [];
  const fmtAlpha = (v: number | null) => v !== null ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "N/A";

  if (fund.decision === "SELL") {
    if (fund.scoreReturns < 2.5) parts.push(`Weak alpha vs benchmark (3Y: ${fmtAlpha(fund.alpha3y)}, 5Y: ${fmtAlpha(fund.alpha5y)})`);
    if (fund.scoreSortino < 2.5) parts.push(`Poor Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"}) — risk not compensated`);
    if (fund.scoreSharpe < 2.5) parts.push(`Weak Sharpe (${fund.sharpeRatio?.toFixed(2) ?? "N/A"}) — low return efficiency`);
    if (fund.scoreDrawdown < 2.5) parts.push(`Deep drawdown (${fund.maxDrawdown?.toFixed(1) ?? "N/A"}%)`);
    if (fund.scoreCost < 2.5) parts.push(`High cost drag (ER: ${fund.expenseRatio?.toFixed(2) ?? "N/A"}%)`);
    if (fund.scoreAUM < 2.5) parts.push(`Small AUM (₹${fund.aum?.toLocaleString("en-IN") ?? "N/A"} Cr) — liquidity risk`);
  } else if (fund.decision === "REDUCE") {
    if (fund.scoreReturns < 3.0) parts.push(`Below-par alpha (3Y: ${fmtAlpha(fund.alpha3y)}, 5Y: ${fmtAlpha(fund.alpha5y)})`);
    if (fund.scoreSortino < 3.0 && fund.scoreReturns < 3.0) parts.push(`Weak Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"}) with poor returns — guardrail triggered`);
    if ((fund.correlationWithPortfolio ?? 0) > 0.85) parts.push("High correlation limits incremental benefit");
    if (fund.scoreCost < 3.0) parts.push(`Cost drag (ER: ${fund.expenseRatio?.toFixed(2) ?? "N/A"}%)`);
    if (fund.scoreConcentration <= 2.0) parts.push("Overweight position — consider trimming");
    if (fund.scoreFundAge < 2.5) parts.push(`Young fund (${fund.fundAge ?? "N/A"} yrs) — limited track record`);
    if (fund.scoreSectorConcentration <= 2.5) parts.push("Adds to sector overconcentration");
    if (fund.scoreCapConcentration <= 2.5) parts.push("Adds to cap-size overexposure");
  } else if (fund.decision === "HOLD_WATCH") {
    parts.push(`Acceptable but not compelling (composite ${fund.compositeScore.toFixed(2)})`);
    if (fund.scoreReturns >= 3.0) parts.push(`Moderate alpha (3Y: ${fmtAlpha(fund.alpha3y)})`);
    if (fund.consistency != null && fund.consistency >= 0.55) parts.push(`${Math.round(fund.consistency * 100)}% rolling 12M hit-rate`);
    if (fund.scoreConcentration <= 2.5) parts.push("Concentrated position — monitor weight");
    if (fund.scoreCost < 3.0) parts.push(`Expense ratio (${fund.expenseRatio?.toFixed(2) ?? "N/A"}%) above avg`);
    if (fund.scoreSectorConcentration <= 3.0) parts.push("Sector concentration risk — consider diversifying");
    if (fund.scoreCapConcentration <= 3.0) parts.push("Cap-size tilt — consider rebalancing");
  } else if (fund.decision === "HOLD_ACCUMULATE") {
    parts.push(`Strong risk-adjusted profile (composite ${fund.compositeScore.toFixed(2)})`);
    if (fund.scoreReturns >= 3.5) parts.push(`Good alpha (3Y: ${fmtAlpha(fund.alpha3y)}, 5Y: ${fmtAlpha(fund.alpha5y)})`);
    if (fund.scoreSortino >= 3.5) parts.push(`Strong Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"})`);
    if (fund.scoreAUM >= 4.0) parts.push(`Well-managed AUM (₹${fund.aum?.toLocaleString("en-IN") ?? "N/A"} Cr)`);
    if (fund.scoreFundAge >= 4.0) parts.push(`Seasoned fund (${fund.fundAge ?? "N/A"} yrs)`);
  } else {
    if (fund.scoreReturns >= 4.0) parts.push(`Excellent alpha (3Y: ${fmtAlpha(fund.alpha3y)}, 5Y: ${fmtAlpha(fund.alpha5y)})`);
    if (fund.consistency != null && fund.consistency >= 0.65) parts.push(`Consistent: ${Math.round(fund.consistency * 100)}% rolling 12M hit-rate`);
    if (fund.scoreSortino >= 4.0) parts.push(`Strong Sortino (${fund.sortinoRatio?.toFixed(2) ?? "N/A"})`);
    if (fund.scoreSharpe >= 3.5) parts.push(`Good Sharpe (${fund.sharpeRatio?.toFixed(2) ?? "N/A"})`);
    if (fund.scoreDrawdown >= 4.0) parts.push(`Controlled drawdown (${fund.maxDrawdown?.toFixed(1) ?? "N/A"}%)`);
    if (fund.scoreCost >= 4.0) parts.push(`Cost-efficient (ER: ${fund.expenseRatio?.toFixed(2) ?? "N/A"}%)`);
    if (fund.scoreAUM >= 4.0 && fund.scoreFundAge >= 4.0) parts.push(`Established fund (${fund.fundAge ?? "N/A"} yrs, ₹${fund.aum?.toLocaleString("en-IN") ?? "N/A"} Cr AUM)`);
    if (fund.scoreSectorConcentration >= 4.0) parts.push("Good sector diversification");
    if (fund.scoreCapConcentration >= 4.0) parts.push("Balanced cap-size exposure");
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

function computeRollingConsistency(
  fundSeries: Map<string, number>,
  benchmarkSeries: Map<string, number>
): number | null {
  const commonDates = [...fundSeries.keys()].filter(d => benchmarkSeries.has(d)).sort();
  if (commonDates.length < 252 + 22) return null;

  let wins = 0;
  let periods = 0;
  const step = 22;

  for (let end = commonDates.length - 1; end >= 252; end -= step) {
    const start = end - 252;
    if (start < 0) break;

    const fundEnd = fundSeries.get(commonDates[end])!;
    const fundStart = fundSeries.get(commonDates[start])!;
    const bmEnd = benchmarkSeries.get(commonDates[end])!;
    const bmStart = benchmarkSeries.get(commonDates[start])!;

    if (fundStart > 0 && bmStart > 0) {
      const fundReturn = (fundEnd - fundStart) / fundStart;
      const bmReturn = (bmEnd - bmStart) / bmStart;
      if (fundReturn > bmReturn) wins++;
      periods++;
    }
  }

  return periods >= 3 ? wins / periods : null;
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

function classifyMarketCap(category: string | null): string {
  if (!category) return "Other";
  const c = category.toLowerCase();
  if (c.includes("large") && c.includes("mid")) return "Large & Mid Cap";
  if (c.includes("large")) return "Large Cap";
  if (c.includes("small")) return "Small Cap";
  if (c.includes("mid")) return "Mid Cap";
  if (c.includes("flexi") || c.includes("flexible")) return "Flexi Cap";
  if (c.includes("multi")) return "Multi Cap";
  if (c.includes("elss") || c.includes("tax")) return "ELSS";
  if (c.includes("value") || c.includes("contra") || c.includes("focused") || c.includes("dividend")) return "Value / Contra";
  if (c.includes("sector") || c.includes("thematic") || c.includes("banking") || c.includes("pharma") || c.includes("tech") || c.includes("infrastructure")) return "Sectoral / Thematic";
  if (c.includes("balanced") || c.includes("hybrid") || c.includes("multi asset") || c.includes("dynamic")) return "Hybrid / Multi Asset";
  return "Other";
}

function computePortfolioAnalytics(
  funds: FundScore[],
  holdingsResults: Map<string, { sectors: { sector: string; pct: number }[] }>,
  totalValue: number
): PortfolioAnalytics {
  const portfolioFunds = funds.filter(f => f.currentValue != null && f.currentValue > 0);

  const capMap = new Map<string, { value: number; count: number }>();
  for (const f of portfolioFunds) {
    const cap = classifyMarketCap(f.category);
    const existing = capMap.get(cap) || { value: 0, count: 0 };
    existing.value += f.currentValue!;
    existing.count += 1;
    capMap.set(cap, existing);
  }
  const marketCapDistribution = Array.from(capMap.entries())
    .map(([category, { value, count }]) => ({
      category,
      pct: totalValue > 0 ? Math.round((value / totalValue) * 10000) / 100 : 0,
      value: Math.round(value),
      count,
    }))
    .sort((a, b) => b.pct - a.pct);

  const sectorMap = new Map<string, number>();
  let coveredValue = 0;
  for (const f of portfolioFunds) {
    const holdings = holdingsResults.get(f.schemeCode);
    if (!holdings) continue;
    coveredValue += f.currentValue!;
    const fundWeight = totalValue > 0 ? (f.currentValue! / totalValue) : 0;
    for (const s of holdings.sectors) {
      sectorMap.set(s.sector, (sectorMap.get(s.sector) || 0) + s.pct * fundWeight);
    }
  }
  const coveragePct = totalValue > 0 ? Math.round((coveredValue / totalValue) * 10000) / 100 : 0;
  const sectorNormFactor = coveredValue > 0 && totalValue > 0 ? (totalValue / coveredValue) : 1;
  const sectorAllocation = Array.from(sectorMap.entries())
    .map(([sector, rawPct]) => ({
      sector,
      pct: Math.round(rawPct * sectorNormFactor * 100) / 100,
    }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 15);

  const expenseRatios = portfolioFunds.map(f => f.expenseRatio).filter((e): e is number => e != null);
  let weightedAvgExpense: number | null = null;
  if (portfolioFunds.some(f => f.expenseRatio != null) && totalValue > 0) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (const f of portfolioFunds) {
      if (f.expenseRatio != null && f.currentValue) {
        weightedSum += f.expenseRatio * f.currentValue;
        weightTotal += f.currentValue;
      }
    }
    if (weightTotal > 0) weightedAvgExpense = Math.round((weightedSum / weightTotal) * 100) / 100;
  }

  return {
    marketCapDistribution,
    sectorAllocation,
    expenseRatioSummary: {
      weightedAvg: weightedAvgExpense,
      min: expenseRatios.length > 0 ? Math.min(...expenseRatios) : null,
      max: expenseRatios.length > 0 ? Math.max(...expenseRatios) : null,
      fundExpenseRatios: portfolioFunds.map(f => ({
        fundName: f.fundName,
        expenseRatio: f.expenseRatio,
        weight: totalValue > 0 ? Math.round((f.currentValue! / totalValue) * 10000) / 100 : 0,
      })).sort((a, b) => (b.expenseRatio ?? 0) - (a.expenseRatio ?? 0)),
    },
  };
}

export async function runDecisionEngine(fundInputs: FundInput[]): Promise<DecisionEngineResult> {
  const [regime, benchmarkData] = await Promise.all([
    detectMarketRegime(),
    calculateBenchmarkReturns(),
  ]);

  const bmReturn3y = benchmarkData.return3y;
  const bmReturn5y = benchmarkData.return5y;
  const bmReturn1y = benchmarkData.return1y;

  const navSeries = new Map<string, Map<string, number>>();
  const perfResults = new Map<string, any>();
  const growwResults = new Map<string, any>();
  const holdingsResults = new Map<string, { sectors: { sector: string; pct: number }[] }>();

  const benchmarkNavData = await fetchNavHistory(NIFTY_500_TRI_SCHEME);
  const benchmarkSeries = new Map<string, number>();
  if (benchmarkNavData?.data) {
    for (const entry of benchmarkNavData.data) {
      benchmarkSeries.set(entry.date, parseFloat(entry.nav));
    }
  }

  const BATCH_SIZE = 5;
  for (let i = 0; i < fundInputs.length; i += BATCH_SIZE) {
    const batch = fundInputs.slice(i, i + BATCH_SIZE);
    console.log(`[mf-decision] Processing batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(fundInputs.length / BATCH_SIZE)} (${batch.length} funds)...`);
    await Promise.all(
      batch.map(async (fund) => {
        try {
          const [perf, groww] = await Promise.all([
            calculateMfPerformance(fund.schemeCode),
            fetchGrowwFundDetails(fund.companyName, fund.schemeCode),
          ]);

          if (perf) perfResults.set(fund.schemeCode, perf);
          if (groww) growwResults.set(fund.schemeCode, groww);

          const navData = await fetchNavHistory(fund.schemeCode, 0);
          if (navData?.data) {
            const series = new Map<string, number>();
            for (const entry of navData.data) {
              series.set(entry.date, parseFloat(entry.nav));
            }
            navSeries.set(fund.schemeCode, series);
          }

          if (groww?.searchId && fund.currentValue != null) {
            try {
              const holdings = await fetchMfHoldings(groww.searchId);
              if (holdings?.topSectors) {
                holdingsResults.set(fund.schemeCode, { sectors: holdings.topSectors });
              }
            } catch {}
          }
        } catch (err) {
          console.error(`[mf-decision] Error fetching data for ${fund.companyName}:`, err);
        }
      })
    );
  }

  const correlations = computeCorrelationMatrix(navSeries);
  const precomputedTotalValue = fundInputs.reduce((s, f) => s + (f.currentValue ?? 0), 0);

  const portfolioSectorWeights = new Map<string, number>();
  const portfolioCapWeights = new Map<string, number>();
  for (const f of fundInputs) {
    if (f.currentValue == null || f.currentValue <= 0 || precomputedTotalValue <= 0) continue;
    const fundWeight = f.currentValue / precomputedTotalValue;
    const holdings = holdingsResults.get(f.schemeCode);
    if (holdings) {
      for (const s of holdings.sectors) {
        portfolioSectorWeights.set(s.sector, (portfolioSectorWeights.get(s.sector) || 0) + (s.pct / 100) * fundWeight * 100);
      }
    }
    const groww = growwResults.get(f.schemeCode);
    const perf = perfResults.get(f.schemeCode);
    const cat = groww?.category || perf?.category || null;
    const cap = classifyMarketCap(cat);
    const capPct = precomputedTotalValue > 0 ? (f.currentValue / precomputedTotalValue) * 100 : 0;
    portfolioCapWeights.set(cap, (portfolioCapWeights.get(cap) || 0) + capPct);
  }

  const funds: FundScore[] = fundInputs.map((fund) => {
    const perf = perfResults.get(fund.schemeCode);
    const groww = growwResults.get(fund.schemeCode);

    const sharpe = perf?.sharpeRatio ?? fund.cachedSharpe ?? null;
    const sortino = perf?.sortinoRatio ?? fund.cachedSortino ?? null;
    const maxDD = perf?.maxDrawdown ?? fund.cachedMaxDD ?? null;
    const stdDev = perf?.stdDeviation ?? fund.cachedStdDev ?? null;
    const expense = groww?.expenseRatio ?? null;
    const category = groww?.category || perf?.category || null;
    const benchmark = groww?.benchmark || null;
    const aum = groww?.aum ?? null;

    let fundAge = perf?.fundAge ?? null;
    if (!fundAge && groww?.launchDate) {
      try {
        const launch = new Date(groww.launchDate);
        if (!isNaN(launch.getTime())) {
          const ageMs = Date.now() - launch.getTime();
          const ageYears = Math.floor(ageMs / (365.25 * 24 * 60 * 60 * 1000));
          const ageMonths = Math.floor((ageMs % (365.25 * 24 * 60 * 60 * 1000)) / (30.44 * 24 * 60 * 60 * 1000));
          fundAge = `${ageYears}y ${ageMonths}m`;
        }
      } catch {}
    }

    const perfR1y = perf?.return1y != null ? Math.round(perf.return1y * 100) / 100 : null;
    const perfR3y = perf?.return3y != null ? Math.round(perf.return3y * 100) / 100 : null;
    const perfR5y = perf?.return5y != null ? Math.round(perf.return5y * 100) / 100 : null;
    const growwR1y = groww?.fundReturn1y != null ? Math.round(groww.fundReturn1y * 100) / 100 : null;
    const growwR3y = groww?.fundReturn3y != null ? Math.round(groww.fundReturn3y * 100) / 100 : null;
    const growwR5y = groww?.fundReturn5y != null ? Math.round(groww.fundReturn5y * 100) / 100 : null;

    const r1y = perfR1y ?? growwR1y ?? fund.cachedReturn1y ?? null;
    const r3y = perfR3y ?? growwR3y ?? fund.cachedReturn3y ?? null;
    const r5y = perfR5y ?? growwR5y ?? fund.cachedReturn5y ?? null;

    if (!perf && groww) {
      console.log(`[mf-decision] Using Groww fallback for ${fund.companyName}: r1y=${growwR1y}, r3y=${growwR3y}, r5y=${growwR5y}`);
    }

    const alpha3y = (r3y !== null && bmReturn3y !== null) ? Math.round((r3y - bmReturn3y) * 100) / 100 : null;
    const alpha5y = (r5y !== null && bmReturn5y !== null) ? Math.round((r5y - bmReturn5y) * 100) / 100 : null;

    const fundNav = navSeries.get(fund.schemeCode);
    const consistency = fundNav ? computeRollingConsistency(fundNav, benchmarkSeries) : null;

    const absoluteCAGR = r5y ?? r3y ?? r1y;

    const sReturns = computeScoreReturns(alpha5y, alpha3y, consistency, absoluteCAGR);
    const sSortino = scoreSortino(sortino);
    const sSharpe = scoreSharpe(sharpe);
    const sDrawdown = scoreDrawdown(maxDD);
    const avgCorr = avgCorrelation(fund.schemeCode, correlations);
    const sDiversification = scoreCorrelation(avgCorr);
    const sCost = scoreCost(expense);
    const sAUM = scoreAUM(aum);
    const sFundAge = scoreFundAge(fundAge);
    const sConcentration = scoreConcentration(fund.currentValue, precomputedTotalValue, fundInputs.length);
    const sSectorConc = scoreSectorConcentration(fund.schemeCode, fund.currentValue, precomputedTotalValue, holdingsResults, portfolioSectorWeights);
    const sCapConc = scoreCapConcentration(category, precomputedTotalValue, portfolioCapWeights);

    let composite = computeComposite(sReturns, sSortino, sSharpe, sDrawdown, sDiversification, sCost, sAUM, sFundAge, sConcentration, sSectorConc, sCapConc);
    composite = applyRegimeAdjustment(composite, regime.regime, category, sortino, sharpe, maxDD);
    composite = applyGuardrails(composite, sReturns, sortino, expense, sConcentration);

    const unrealisedGain = (fund.currentValue != null && fund.investedValue != null)
      ? fund.currentValue - fund.investedValue : null;
    const unrealisedGainPct = (unrealisedGain != null && fund.investedValue && fund.investedValue > 0)
      ? (unrealisedGain / fund.investedValue) * 100 : null;

    const decision = getDecision(composite);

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
      unrealisedGainPct: unrealisedGainPct != null ? Math.round(unrealisedGainPct * 100) / 100 : null,
      return1y: r1y,
      return3y: r3y,
      return5y: r5y,
      alpha3y,
      alpha5y,
      consistency: consistency != null ? Math.round(consistency * 100) / 100 : null,
      sharpeRatio: sharpe != null ? Math.round(sharpe * 100) / 100 : null,
      sortinoRatio: sortino != null ? Math.round(sortino * 100) / 100 : null,
      maxDrawdown: maxDD != null ? Math.round(maxDD * 100) / 100 : null,
      stdDeviation: stdDev != null ? Math.round(stdDev * 100) / 100 : null,
      expenseRatio: expense != null ? Math.round(expense * 100) / 100 : null,
      categoryAvgExpense: null,
      aum,
      fundAge,
      correlationWithPortfolio: Math.round(avgCorr * 100) / 100,
      scoreReturns: sReturns,
      scoreSortino: sSortino,
      scoreSharpe: sSharpe,
      scoreDrawdown: sDrawdown,
      scoreDiversification: sDiversification,
      scoreCost: sCost,
      scoreAUM: sAUM,
      scoreFundAge: sFundAge,
      scoreConcentration: sConcentration,
      scoreSectorConcentration: sSectorConc,
      scoreCapConcentration: sCapConc,
      compositeScore: composite,
      decision,
      decisionLabel: getDecisionLabel(decision),
      decisionReason: "",
      fundManager: groww?.fundManager || fund.fundManager || null,
      managerSince: groww?.managerSince || fund.managerSince || null,
      managerHistory: [],
    };

    fundScore.decisionReason = getDecisionReason(fundScore);
    return fundScore;
  });

  funds.sort((a, b) => b.compositeScore - a.compositeScore);

  const sellFunds = funds.filter(f => f.decision === "SELL");
  const reduceFunds = funds.filter(f => f.decision === "REDUCE");
  const holdWatchFunds = funds.filter(f => f.decision === "HOLD_WATCH");
  const holdAccumulateFunds = funds.filter(f => f.decision === "HOLD_ACCUMULATE");
  const buyFunds = funds.filter(f => f.decision === "BUY");

  const totalCurrent = funds.reduce((s, f) => s + (f.currentValue ?? 0), 0);
  const totalInvested = funds.reduce((s, f) => s + (f.investedValue ?? 0), 0);
  const sharpes = funds.filter(f => f.sharpeRatio != null).map(f => f.sharpeRatio!);
  const sortinos = funds.filter(f => f.sortinoRatio != null).map(f => f.sortinoRatio!);

  function calcWeightedReturn(returnKey: 'return1y' | 'return3y' | 'return5y'): number | null {
    let weightedSum = 0;
    let totalWeight = 0;
    for (const f of funds) {
      const ret = f[returnKey];
      const val = f.currentValue ?? 0;
      if (ret != null && val > 0) {
        weightedSum += ret * val;
        totalWeight += val;
      }
    }
    return totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) / 100 : null;
  }

  const portfolioAnalytics = computePortfolioAnalytics(funds, holdingsResults, totalCurrent);

  return {
    marketRegime: regime,
    funds,
    sellFunds,
    reduceFunds,
    holdWatchFunds,
    holdAccumulateFunds,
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
      weightedReturn1y: calcWeightedReturn('return1y'),
      weightedReturn3y: calcWeightedReturn('return3y'),
      weightedReturn5y: calcWeightedReturn('return5y'),
    },
    portfolioAnalytics,
    benchmarkReturns: {
      return1y: bmReturn1y != null ? Math.round(bmReturn1y * 100) / 100 : null,
      return3y: bmReturn3y != null ? Math.round(bmReturn3y * 100) / 100 : null,
      return5y: bmReturn5y != null ? Math.round(bmReturn5y * 100) / 100 : null,
      label: "Nifty 500 TRI",
    },
    generatedAt: new Date().toISOString(),
  };
}
