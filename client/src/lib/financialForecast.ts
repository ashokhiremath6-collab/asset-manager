import type { FinancialSectorType } from "./sectorClassification";

export interface EPSForecastResult {
  futureEPS: number;
  peValue: number;
}

export interface BookValueForecastResult {
  retentionRatio: number;
  bvpsGrowthRate: number;
  futureBVPS: number;
  pbValue: number;
}

export interface CombinedValuationResult {
  finalTargetPrice: number | null;
  peWeight: number;
  pbWeight: number;
}

export function forecastEPSValue(
  currentEPS: number,
  epsGrowth: number,
  years: number,
  exitPE: number,
): EPSForecastResult {
  const futureEPS = currentEPS * Math.pow(1 + epsGrowth, years);
  const peValue = futureEPS * exitPE;
  return { futureEPS, peValue };
}

export function forecastBookValue(
  currentBVPS: number,
  roe: number,
  dividendPayoutRatio: number,
  years: number,
  exitPB: number,
): BookValueForecastResult {
  const retentionRatio = 1 - dividendPayoutRatio;
  const bvpsGrowthRate = roe * retentionRatio;
  const futureBVPS = currentBVPS * Math.pow(1 + bvpsGrowthRate, years);
  const pbValue = futureBVPS * exitPB;
  return { retentionRatio, bvpsGrowthRate, futureBVPS, pbValue };
}

export interface ScenarioDefaults {
  epsGrowth: number;
  roe: number;
  exitPE: number | null;
  exitPB: number | null;
  dividendPayoutRatio: number;
  label: string;
}

export interface NBFCScenarios {
  bear: ScenarioDefaults;
  base: ScenarioDefaults;
  bull: ScenarioDefaults;
}

export function getNBFCScenarioDefaults(
  currentPE: number | null | undefined,
  currentPB: number | null | undefined,
): NBFCScenarios {
  const pe = currentPE != null && isFinite(currentPE) ? currentPE : null;
  const pb = currentPB != null && isFinite(currentPB) ? currentPB : null;

  return {
    bear: {
      epsGrowth: 0.08,
      roe: 0.15,
      exitPE: pe != null ? pe * 0.70 : null,
      exitPB: pb != null ? pb * 0.75 : null,
      dividendPayoutRatio: 0.20,
      label: "Credit cost rises, growth slows, valuation de-rates",
    },
    base: {
      epsGrowth: 0.15,
      roe: 0.18,
      exitPE: pe,
      exitPB: pb,
      dividendPayoutRatio: 0.20,
      label: "Stable AUM growth, normal credit cost, current valuation sustained",
    },
    bull: {
      epsGrowth: 0.20,
      roe: 0.21,
      exitPE: pe != null ? pe * 1.15 : null,
      exitPB: pb != null ? pb * 1.15 : null,
      dividendPayoutRatio: 0.20,
      label: "Strong AUM growth, stable asset quality, premium valuation",
    },
  };
}

export interface BankScenarios {
  bear: ScenarioDefaults;
  base: ScenarioDefaults;
  bull: ScenarioDefaults;
}

export function getBankScenarioDefaults(
  currentPE: number | null | undefined,
  currentPB: number | null | undefined,
): BankScenarios {
  const pe = currentPE != null && isFinite(currentPE) ? currentPE : null;
  const pb = currentPB != null && isFinite(currentPB) ? currentPB : null;

  return {
    bear: {
      epsGrowth: 0.06,
      roe: 0.12,
      exitPE: pe != null ? pe * 0.75 : null,
      exitPB: pb != null ? pb * 0.75 : null,
      dividendPayoutRatio: 0.25,
      label: "Loan growth slows, credit cost rises, valuation de-rates",
    },
    base: {
      epsGrowth: 0.11,
      roe: 0.15,
      exitPE: pe,
      exitPB: pb,
      dividendPayoutRatio: 0.25,
      label: "Stable loan growth, controlled credit cost, normal valuation",
    },
    bull: {
      epsGrowth: 0.15,
      roe: 0.18,
      exitPE: pe != null ? pe * 1.15 : null,
      exitPB: pb != null ? pb * 1.20 : null,
      dividendPayoutRatio: 0.25,
      label: "Strong loan growth, high CASA, strong ROE, premium valuation",
    },
  };
}

export interface JustifiedPBRange {
  low: number;
  high: number;
}

export interface NBFCRiskInput {
  creditCost?: number | null;
  gnpa?: number | null;
  nnpa?: number | null;
  roe?: number | null;
  aumGrowth?: number | null;
  debtToEquity?: number | null;
}

export type RiskLevel = "high" | "medium";

export interface RiskFlag {
  level: RiskLevel;
  message: string;
}

export function getNBFCRiskFlags(metrics: NBFCRiskInput): RiskFlag[] {
  const flags: RiskFlag[] = [];

  if (metrics.creditCost != null && metrics.creditCost > 3.5) {
    flags.push({ level: "high", message: "Credit cost is above 3.5%. Profit growth may be at risk." });
  }
  if (metrics.gnpa != null && metrics.gnpa > 4) {
    flags.push({ level: "high", message: "GNPA above 4%. Asset quality risk is elevated." });
  }
  if (metrics.nnpa != null && metrics.nnpa > 2) {
    flags.push({ level: "medium", message: "NNPA above 2%. Watch provisioning needs." });
  }
  if (metrics.roe != null && metrics.roe < 15) {
    flags.push({ level: "medium", message: "ROE below 15%. Premium P/B may not be justified." });
  }
  if (metrics.aumGrowth != null && metrics.aumGrowth > 25) {
    flags.push({ level: "medium", message: "Very high AUM growth. Check whether credit quality is being sacrificed." });
  }
  if (metrics.debtToEquity != null && metrics.debtToEquity > 7) {
    flags.push({ level: "medium", message: "High leverage. Funding and credit cycle risk should be monitored." });
  }

  return flags;
}

export interface BankRiskInput {
  casaRatio?: number | null;
  creditDepositRatio?: number | null;
  creditCost?: number | null;
  gnpa?: number | null;
  nnpa?: number | null;
  provisionCoverage?: number | null;
  roe?: number | null;
  capitalAdequacy?: number | null;
}

export function getBankRiskFlags(metrics: BankRiskInput): RiskFlag[] {
  const flags: RiskFlag[] = [];

  if (metrics.casaRatio != null && metrics.casaRatio < 30) {
    flags.push({ level: "medium", message: "CASA ratio below 30%. Cost of funds may be less competitive." });
  }
  if (metrics.creditDepositRatio != null && metrics.creditDepositRatio > 90) {
    flags.push({ level: "medium", message: "Credit-deposit ratio above 90%. Loan growth may be constrained by deposit growth." });
  }
  if (metrics.creditCost != null && metrics.creditCost > 2) {
    flags.push({ level: "high", message: "Credit cost above 2%. Earnings quality may be under pressure." });
  }
  if (metrics.gnpa != null && metrics.gnpa > 4) {
    flags.push({ level: "high", message: "GNPA above 4%. Asset quality risk is elevated." });
  }
  if (metrics.nnpa != null && metrics.nnpa > 1.5) {
    flags.push({ level: "medium", message: "NNPA above 1.5%. Watch provisioning risk." });
  }
  if (metrics.provisionCoverage != null && metrics.provisionCoverage < 65) {
    flags.push({ level: "medium", message: "Provision coverage below 65%. Buffer against bad loans may be weak." });
  }
  if (metrics.roe != null && metrics.roe < 12) {
    flags.push({ level: "medium", message: "ROE below 12%. High P/B valuation may not be justified." });
  }
  if (metrics.capitalAdequacy != null && metrics.capitalAdequacy < 13) {
    flags.push({ level: "high", message: "Capital adequacy below 13%. Growth or dividend capacity may be constrained." });
  }

  return flags;
}

export function getJustifiedPBRange(
  roe: number,
  sectorType: FinancialSectorType,
): JustifiedPBRange | null {
  if (sectorType === "NBFC") {
    if (roe < 12) return { low: 1.0, high: 2.0 };
    if (roe < 15) return { low: 1.5, high: 2.5 };
    if (roe < 18) return { low: 2.5, high: 3.8 };
    if (roe < 21) return { low: 3.5, high: 5.5 };
    return { low: 5.0, high: 7.0 };
  }
  if (sectorType === "BANK") {
    if (roe < 10) return { low: 0.7, high: 1.2 };
    if (roe < 13) return { low: 1.0, high: 1.8 };
    if (roe < 16) return { low: 1.5, high: 2.5 };
    if (roe < 19) return { low: 2.2, high: 3.5 };
    return { low: 3.0, high: 4.5 };
  }
  return null;
}

export function combineFinancialValuation(
  peValue: number | null | undefined,
  pbValue: number | null | undefined,
  sectorType: FinancialSectorType,
): CombinedValuationResult {
  const hasPE = peValue != null && isFinite(peValue);
  const hasPB = pbValue != null && isFinite(pbValue);

  if (!hasPE && !hasPB) {
    return { finalTargetPrice: null, peWeight: 0, pbWeight: 0 };
  }

  if (hasPE && !hasPB) {
    return { finalTargetPrice: peValue!, peWeight: 1, pbWeight: 0 };
  }

  if (!hasPE && hasPB) {
    return { finalTargetPrice: pbValue!, peWeight: 0, pbWeight: 1 };
  }

  const peWeight = sectorType === "BANK" ? 0.4 : 0.6;
  const pbWeight = sectorType === "BANK" ? 0.6 : 0.4;

  return {
    finalTargetPrice: peValue! * peWeight + pbValue! * pbWeight,
    peWeight,
    pbWeight,
  };
}
