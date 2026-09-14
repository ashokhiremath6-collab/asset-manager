export type AssetPerformanceComparison = {
  presentation?: "calculated-only";
  reportedReturnLabel?: string;
  reportedReturnComparable?: boolean;
  historyReviewNote?: string;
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
  reportedSourceDetail?: string | null;
  calculationBasis?: string | null;
  /** Percentage points, calculated from official TRI using identical investor cash flows. */
  benchmark?: {
    name: string;
    xirr: number | null;
    asOfDate: string | null;
    matchedCashFlows: boolean;
    unavailableReason?: string | null;
  };
  rateUnit?: "fraction" | "percentage-points";
};

export function comparableBenchmarkXirr(performance?: AssetPerformanceComparison): number | null {
  const benchmark = performance?.benchmark;
  if (!benchmark?.matchedCashFlows || !benchmark.asOfDate ||
    benchmark.asOfDate !== performance?.asOfDate ||
    benchmark.xirr == null || !Number.isFinite(benchmark.xirr)) return null;
  return benchmark.xirr;
}

export function benchmarkXirrColour(fund: number | null | undefined, benchmark: number | null): string {
  if (fund == null || !Number.isFinite(fund) || benchmark == null) return "text-foreground";
  if (fund < benchmark) return "text-red-600";
  if (fund > benchmark) return "text-emerald-600";
  return "text-foreground";
}

export function performanceRateToPercentagePoints(
  value: number | null | undefined,
  rateUnit: AssetPerformanceComparison["rateUnit"],
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return rateUnit === "fraction" ? value * 100 : value;
}