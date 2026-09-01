/**
 * Period performance report row shapes and the aggregate calculator, shared
 * between the server report builder and the client drill-down UI so filtered
 * totals recompute from exactly the visible rows with identical math.
 */
import { calculateXIRR } from "./xirr";
import type { CoverageIssue } from "./coverage-issues";

export interface PeriodCashFlow { date: string; amount: number }

export interface PeriodBoundaryEvidence {
  requestedDate: string;
  sourceDate: string | null;
  sourceName: string;
  sourceId?: string | null;
  method: "EXACT_STATEMENT" | "REPRICED_STATEMENT" | "CARRIED_STATEMENT" | "DATED_OBSERVATION" | "UNAVAILABLE";
}

export interface PeriodInvestmentRow {
  key: string;
  name: string;
  assetClass: string;
  currency: string;
  /** Owning entity, when the statement or portfolio attributes one. */
  entityId: string | null;
  entityName: string | null;
  /** Account (broker portfolio) or PMS fund this row belongs to. */
  accountId: string | null;
  accountName: string | null;
  status: "ok" | "unavailable";
  reasons: string[];
  /** Machine-readable coverage failures. Detailed prose remains for audit drill-down. */
  issues?: CoverageIssue[];
  startValue: number | null;
  endValue: number | null;
  /** Latest stored value when its valuation date is unknown; never a period boundary. */
  knownCurrentValue?: number | null;
  /** Actual dates the boundary values are as of (statement or price date). */
  startValuationDate: string | null;
  endValuationDate: string | null;
  /** Auditable record of what source was actually read at each boundary. */
  openingEvidence?: PeriodBoundaryEvidence;
  closingEvidence?: PeriodBoundaryEvidence;
  invested: number;   // money put in during the period
  withdrawn: number;  // money taken out during the period
  gain: number | null;
  irrPct: number | null;
  flows: PeriodCashFlow[];
}

export interface PeriodAggregateRow {
  assetClass: string; // "ALL" for the combined row
  currency: string;
  startValue: number;
  endValue: number;
  invested: number;
  withdrawn: number;
  gain: number;
  irrPct: number | null;
  investmentCount: number;
  excludedCount: number;
  complete: boolean;
  /** All returned source records, including rows with incomplete boundaries. */
  recordCount?: number;
  /** Auditable boundary subtotals even when the class is incomplete. */
  knownOpening?: number | null;
  knownClosing?: number | null;
  knownCurrentValue?: number | null;
}

/**
 * Aggregate a set of investment rows into one summary row. Unavailable rows
 * are excluded from the figures but counted in excludedCount, so partial
 * aggregates are always disclosed as such. The same-rows rule: callers must
 * pass exactly the rows they display, never a superset.
 */
export function aggregatePeriodRows(
  rows: PeriodInvestmentRow[],
  assetClass: string,
  currency: string,
  openingDate: string,
  endDate: string,
): PeriodAggregateRow {
  const ok = rows.filter((r) => r.status === "ok");
  const startValue = ok.reduce((sum, r) => sum + (r.startValue || 0), 0);
  const endValue = ok.reduce((sum, r) => sum + (r.endValue || 0), 0);
  const invested = ok.reduce((sum, r) => sum + r.invested, 0);
  const withdrawn = ok.reduce((sum, r) => sum + r.withdrawn, 0);
  const gain = ok.reduce((sum, r) => sum + (r.gain || 0), 0);
  const cashFlows: { date: Date; amount: number }[] = [];
  for (const row of ok) {
    if ((row.startValue || 0) > 0) {
      cashFlows.push({ date: new Date(`${row.startValuationDate || openingDate}T00:00:00Z`), amount: -(row.startValue || 0) });
    }
    for (const flow of row.flows) {
      if (flow.amount !== 0) cashFlows.push({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount });
    }
    if ((row.endValue || 0) > 0) {
      cashFlows.push({ date: new Date(`${row.endValuationDate || endDate}T00:00:00Z`), amount: row.endValue || 0 });
    }
  }
  let irrPct: number | null = null;
  if (cashFlows.length >= 2) {
    const first = Math.min(...cashFlows.map((f) => f.date.getTime()));
    const last = Math.max(...cashFlows.map((f) => f.date.getTime()));
    if (last - first >= 24 * 3600 * 1000) {
      const rate = calculateXIRR(cashFlows);
      irrPct = rate == null || !isFinite(rate) ? null : rate * 100;
    }
  }
  return {
    assetClass,
    currency,
    startValue,
    endValue,
    invested,
    withdrawn,
    gain,
    irrPct,
    investmentCount: ok.length,
    excludedCount: rows.length - ok.length,
    complete: rows.length > 0 && ok.length === rows.length,
  };
}
