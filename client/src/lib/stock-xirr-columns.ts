import { calculateXIRR } from "@shared/xirr";
import type { CompleteHistorySecurity, DirectEquityCompleteHistory } from "../../../server/direct-equity-complete-history";
import { stockGroupHistory } from "./stock-group-view";

type Report = { currencies: Array<{
  currency: string;
  securities: CompleteHistorySecurity[];
  consolidated?: {
    xirrPct: number | null;
    xirrCoverage?: { includedPositionCount: number; excludedPositionCount: number; totalPositionCount: number };
  };
}> };
function aggregate(rows: CompleteHistorySecurity[], current: boolean, covered = false) {
  const candidates = current ? rows.filter(row => row.quantityReconciliation.currentQuantity > 0) : rows;
  if (new Set(candidates.map(row => row.currency)).size !== 1) return null;
  const eligible = (row: CompleteHistorySecurity) => {
    const rate = current ? row.currentHoldingsXirrPct : row.xirrPct;
    return rate != null && Number.isFinite(rate);
  };
  const selected = covered ? candidates.filter(eligible) : candidates;
  if (!selected.length || selected.some(row => !eligible(row))) return null;
  const rate = calculateXIRR(selected.flatMap(row => (current ? row.currentCycleFlows || [] : row.flows)
    .map(flow => ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount }))));
  return rate == null ? null : rate * 100;
}

/** Strict source/owner/quantity/valuation parity, including partial-allocation safeguards. */
export function stockXirrColumns(report: Report | undefined, holdings: any[], listing: string, includeExited: boolean) {
  const positions = new Map<string, CompleteHistorySecurity>();
  const groups: Record<string, {
    status: "calculated" | "unavailable"; value: number | null; reason: string | null;
    currentHoldingsXirr: number | null; currentHoldingsXirrReason: string | null;
    label?: string; description?: string; partial?: boolean; positionCount?: number; totalPositionCount?: number;
    currentHoldingsXirrCoverage?: string;
  }> = {};
  if (!report) return { positions, groups };
  const visible = stockGroupHistory(report as DirectEquityCompleteHistory, holdings);
  for (const currency of visible.currencies) for (const row of currency.securities) {
    positions.set(`${row.entityId || ""}:${row.securityKey}`, row);
  }
  for (const id of new Set(holdings.map(h => listing === "alphabetical" ? "all-holdings" : h.sector || "Other"))) {
    const subset = holdings.filter(h => (listing === "alphabetical" ? "all-holdings" : h.sector || "Other") === id);
    const fullPortfolio = id === "all-holdings" && includeExited;
    const rows = fullPortfolio ? report.currencies.flatMap(c => c.securities)
      : stockGroupHistory(report as DirectEquityCompleteHistory, subset).currencies.flatMap(c => c.securities);
    // The unfiltered total must use the same covered-history result as the
    // portfolio card, not reintroduce the old all-or-nothing history veto.
    // Filtered allocations and mixed currencies retain their existing guards.
    const consolidated = fullPortfolio && report.currencies.length === 1
      ? report.currencies[0].consolidated : undefined;
    const includedCount = rows.filter(row => row.xirrPct != null && Number.isFinite(row.xirrPct)).length;
    const coverage = consolidated?.xirrCoverage ?? (!fullPortfolio ? {
      includedPositionCount: includedCount, excludedPositionCount: rows.length - includedCount,
      totalPositionCount: rows.length,
    } : undefined);
    const value = consolidated?.xirrCoverage && consolidated.xirrCoverage.excludedPositionCount > 0
      ? consolidated.xirrPct : aggregate(rows, false, !fullPortfolio);
    const current = aggregate(rows, true, !fullPortfolio);
    const currentRows = rows.filter(row => row.quantityReconciliation.currentQuantity > 0);
    const currentIncludedCount = currentRows.filter(row => row.currentHoldingsXirrPct != null
      && Number.isFinite(row.currentHoldingsXirrPct)).length;
    groups[id] = {
      status: value == null ? "unavailable" : "calculated", value,
      reason: value == null ? "Overall XIRR requires reconciled dated cash flows in one currency." : null,
      currentHoldingsXirr: current,
      currentHoldingsXirrReason: current == null ? "Current-cycle XIRR requires reconciled current cycles in one currency." : null,
      ...(!fullPortfolio && currentIncludedCount < currentRows.length ? {
        currentHoldingsXirrCoverage: `Partial · ${currentIncludedCount}/${currentRows.length}`,
      } : {}),
      ...(coverage && coverage.excludedPositionCount > 0 ? {
        label: "Covered-history XIRR",
        description: `Covered-history XIRR: ${coverage.includedPositionCount} history groups included; ${coverage.excludedPositionCount} excluded. Not a complete lifetime return.`,
        partial: true,
        positionCount: coverage.includedPositionCount,
        totalPositionCount: coverage.totalPositionCount,
      } : {}),
    };
  }
  return { positions, groups };
}