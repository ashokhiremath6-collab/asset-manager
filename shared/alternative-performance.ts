import { calculateXIRR } from "./xirr";
import { assetDateToIso } from "./asset-date";

export type AlternativePerformanceInput = {
  currency: string;
  performance: {
    calculationStatus?: string;
    calculatedPostTaxXirr?: number | null;
    asOfDate?: string | null;
    xirrCashFlows?: { date: string; amount: number }[];
    calculationBasis?: string | null;
  };
};

/** Combine dated net cash flows, never average rates or convert currencies implicitly. */
export function combineAlternativePerformance(rows: AlternativePerformanceInput[]) {
  const covered = rows.filter(row => row.performance?.calculationStatus === "ok"
    && row.performance.calculatedPostTaxXirr != null
    && Number.isFinite(row.performance.calculatedPostTaxXirr)
    && !!row.performance.xirrCashFlows?.length).length;
  const unavailable = (reason: string) => ({
    status: "unavailable" as const, value: null, reason, covered,
    description: "Calculated from recorded net cash flows and dated remaining values.",
  });
  if (!rows.length) return unavailable("No investments in this view.");
  if (covered !== rows.length) return unavailable(`${covered} of ${rows.length} investments have usable dated history. No partial-coverage average is shown.`);
  if (rows.some(row => !/^[A-Z]{3}$/.test(row.currency))
    || new Set(rows.map(row => row.currency)).size !== 1) {
    return unavailable("A combined XIRR requires one currency; currency values are not mixed.");
  }
  const dates = rows.map(row => assetDateToIso(row.performance.asOfDate));
  if (dates.some(date => !date) || new Set(dates).size !== 1) {
    return unavailable("A combined XIRR requires a common valuation date for every investment.");
  }
  const dated = rows.flatMap(row => row.performance.xirrCashFlows!);
  if (dated.some(flow => !assetDateToIso(flow.date) || flow.date > dates[0]! || !Number.isFinite(flow.amount))) {
    return unavailable("Invalid dated cash flows prevent a combined XIRR.");
  }
  const value = calculateXIRR(dated.map(flow => ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount })));
  if (value == null || !Number.isFinite(value)) return unavailable("The combined cash flows do not produce a valid XIRR.");
  return {
    status: "calculated" as const, value: value * 100, reason: null, covered,
    description: `Net payouts plus remaining values as of ${dates[0]}; ${rows.some(row => row.performance.calculationBasis) ? "includes saved purchase evidence where disclosed" : "based on recorded history"}, not averaged percentages.`,
  };
}