/**
 * Period performance report row shapes and the aggregate calculator, shared
 * between the server report builder and the client drill-down UI so filtered
 * totals recompute from exactly the visible rows with identical math.
 */
import { calculateXIRR } from "./xirr";

export interface PeriodCashFlow { date: string; amount: number }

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
  startValue: number | null;
  endValue: number | null;
  /** Actual dates the boundary values are as of (statement or price date). */
  startValuationDate: string | null;
  endValuationDate: string | null;
  /** For carried native marks, FX is requested at the selected boundary,
   * while the valuation dates above retain the older source-price dates. */
  startFxDate?: string | null;
  endFxDate?: string | null;
  /** Dated balance-sheet evidence may establish either boundary even when
   * the other boundary is unavailable. It does not establish period gain. */
  boundaryValuesIndependent?: boolean;
  /** Independently supported positions/marks; a gap at one boundary must not erase the other. */
  startValueIndependent?: boolean;
  endValueIndependent?: boolean;
  /** Approved black-box scenario only; never historical valuation evidence. */
  registerEstimate?: {
    amount: number;
    sourceDate: string;
    acquisitionDate: string | null;
  };
  registerEstimateApplied?: boolean;
  /** Position statement dates when quantities came from an earlier checkpoint. */
  startPositionDate?: string | null;
  endPositionDate?: string | null;
  /** Older stock closes carried forward to the requested boundaries by explicit policy. */
  valuationEstimated?: boolean;
  /** Individually approved acquisition assumptions, not verified transactions. */
  historyEstimated?: boolean;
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
  estimatedCount?: number;
  statementWindowEstimated?: boolean;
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
      cashFlows.push({ date: new Date(`${row.valuationEstimated ? openingDate : row.startValuationDate || openingDate}T00:00:00Z`), amount: -(row.startValue || 0) });
    }
    for (const flow of row.flows) {
      if (flow.amount !== 0) cashFlows.push({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount });
    }
    if ((row.endValue || 0) > 0) {
      cashFlows.push({ date: new Date(`${row.valuationEstimated ? endDate : row.endValuationDate || endDate}T00:00:00Z`), amount: row.endValue || 0 });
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
    estimatedCount: ok.filter(r => r.valuationEstimated || r.historyEstimated).length,
  };
}

/** Estimates disclose pooled actual windows; strict consumers can explicitly opt out. */
export function aggregateStatementPeriodRows(
  rows: PeriodInvestmentRow[], assetClass: string, currency: string, from: string, to: string,
  allowApproximation = true,
): PeriodAggregateRow {
  const total = aggregatePeriodRows(rows, assetClass, currency, from, to);
  const windows = new Set(rows.filter(row => row.status === "ok")
    .map(row => `${row.startValuationDate}|${row.endValuationDate}`));
  if (allowApproximation) {
    // Pool dated capital and receipts, never average individual percentages.
    // Retain actual statement dates; differing windows are an explicit estimate.
    return { ...total, statementWindowEstimated: windows.size > 1 || !total.complete };
  }
  return { ...total, irrPct: total.complete && windows.size === 1 ? total.irrPct : null };
}
