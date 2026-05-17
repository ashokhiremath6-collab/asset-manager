export interface NBFCMetrics {
  currentPrice: number;
  marketCap?: number;
  eps: number;
  bookValuePerShare?: number;
  pe: number;
  pb?: number;
  roe?: number;
  roa?: number;
  aum?: number;
  aumGrowth?: number;
  revenueGrowth?: number;
  profitGrowth?: number;
  epsGrowthHistorical?: number;
  netInterestMargin?: number;
  costOfFunds?: number;
  creditCost?: number;
  gnpa?: number;
  nnpa?: number;
  provisionCoverageRatio?: number;
  capitalAdequacyRatio?: number;
  debtToEquity?: number;
  dividendPayoutRatio?: number;
}

export interface BankMetrics {
  currentPrice: number;
  marketCap?: number;
  eps: number;
  bookValuePerShare?: number;
  pe: number;
  pb?: number;
  roe?: number;
  roa?: number;
  loanBook?: number;
  loanGrowth?: number;
  depositGrowth?: number;
  casaRatio?: number;
  creditDepositRatio?: number;
  netInterestMargin?: number;
  costOfFunds?: number;
  creditCost?: number;
  gnpa?: number;
  nnpa?: number;
  slippageRatio?: number;
  provisionCoverageRatio?: number;
  capitalAdequacyRatio?: number;
  tier1Ratio?: number;
  dividendPayoutRatio?: number;
}

export function estimateROE(
  eps: number | null | undefined,
  bookValuePerShare: number | null | undefined,
): number | null {
  if (eps == null || bookValuePerShare == null || bookValuePerShare === 0) return null;
  return eps / bookValuePerShare;
}

export function estimatePB(
  currentPrice: number | null | undefined,
  bookValuePerShare: number | null | undefined,
): number | null {
  if (currentPrice == null || bookValuePerShare == null || bookValuePerShare === 0) return null;
  return currentPrice / bookValuePerShare;
}

export function estimateBVPS(
  currentPrice: number | null | undefined,
  pb: number | null | undefined,
): number | null {
  if (currentPrice == null || pb == null || pb === 0) return null;
  return currentPrice / pb;
}

export function safePercent(value: number | null | undefined): number | null {
  if (value == null || !isFinite(value)) return null;
  return value < 1 && value > -1 ? value * 100 : value;
}
