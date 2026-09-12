export type AssetPerformanceComparison = {
  reportedXirr?: number | null;
  reportedAsOfDate?: string | null;
  calculatedXirr?: number | null;
  calculatedPostTaxXirr?: number | null;
  variancePercentagePoints?: number | null;
  includedFlowCount?: number | null;
  afterValuationFlowCount?: number | null;
  asOfDate?: string | null;
  calculationStatus?: "ok" | "incomplete" | "unavailable" | "not-applicable";
  unavailableReason?: string | null;
  reportedSource?: string | null;
  calculationBasis?: string | null;
  rateUnit?: "fraction" | "percentage-points";
};

export function performanceRateToPercentagePoints(
  value: number | null | undefined,
  rateUnit: AssetPerformanceComparison["rateUnit"],
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return rateUnit === "fraction" ? value * 100 : value;
}