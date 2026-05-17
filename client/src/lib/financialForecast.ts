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
