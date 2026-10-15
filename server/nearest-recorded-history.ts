import { nearestStatementDate } from "@shared/statement-date";
import { aggregatePeriodRows, aggregateStatementPeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";

/**
 * Read-time adapter only. The existing engine still validates identity, money,
 * reversals, and cash flows. Never use current register values as dated marks.
 */
export function nearestRecordedHistory<T extends {
  from: string; to: string; investments: PeriodInvestmentRow[];
  totals: ReturnType<typeof aggregatePeriodRows>[]; basis: string;
}>(input: {
  from: string; to: string; today: string;
  valuations: any[];
  build: (from: string, to: string) => T;
}): T {
  const initial = input.build(input.from, input.to);
  const cache = new Map<string, T>();
  const investments = initial.investments.map(row => {
    const { active } = selectLatestActiveManualValuation(
      input.valuations.filter(mark => mark.assetId === row.key));
    const dates = active.map(mark => mark.valuationDate).filter(date => date <= input.today);
    const from = nearestStatementDate(dates, input.from);
    const to = nearestStatementDate(dates, input.to);
    if (!from || !to || (input.from < input.to && from >= to)) {
      return { ...row, status: "unavailable" as const, irrPct: null, gain: null,
        reasons: [...row.reasons, !from || !to ? "No dated statement valuations are saved for this investment."
          : `Both selected dates resolve to ${from}. Select a wider interval or save another statement valuation.`] };
    }
    const key = `${from}|${to}`;
    if (!cache.has(key)) cache.set(key, input.build(from, to));
    // The resolved engine sees all original evidence, including malformed,
    // wrong-owner and conflicting entries: none are silently discarded.
    return cache.get(key)!.investments.find(result => result.key === row.key)!;
  });
  return { ...initial, investments,
    totals: [...new Set(investments.map(row => `${row.assetClass}|${row.currency}`))].map(key => {
      const [assetClass, currency] = key.split("|");
      return aggregateStatementPeriodRows(investments.filter(row => row.assetClass === assetClass && row.currency === currency),
        assetClass, currency, input.from, input.to);
    }),
    basis: "Statement-based evidence: nearest saved valuation per investment (earlier on a tie). Actual valuation dates, not selected dates, anchor XIRR; cash flows are after the actual opening through the actual closing. Missing or conflicting evidence stays unavailable.",
  } as T;
}
