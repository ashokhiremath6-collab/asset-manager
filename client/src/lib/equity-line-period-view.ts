import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";

export type EquityLinePeriodClass = "PROMOTER" | "IIFL";

/** Never mix legacy shared-storage buckets in a period return. */
export function equityLinePeriodSummary(rows: PeriodInvestmentRow[], assetClass: EquityLinePeriodClass,
  from: string, to: string) {
  const scoped = rows.filter(row => row.assetClass === assetClass);
  return [...new Set(scoped.map(row => row.currency))].map(currency => {
    const total = aggregatePeriodRows(scoped.filter(row => row.currency === currency),
      assetClass, currency, from, to);
    return { ...total, irrPct: total.complete ? total.irrPct : null };
  });
}
