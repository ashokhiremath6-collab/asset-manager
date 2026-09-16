import { calculateXIRR } from "@shared/xirr";
import type { CompleteHistorySecurity, DirectEquityCompleteHistory } from "../../../server/direct-equity-complete-history";
import { stockGroupHistory } from "./stock-group-view";

type Report = { currencies: Array<{ currency: string; securities: CompleteHistorySecurity[] }> };
function aggregate(rows: CompleteHistorySecurity[], current: boolean) {
  const selected = current ? rows.filter(row => row.quantityReconciliation.currentQuantity > 0) : rows;
  if (!selected.length || new Set(selected.map(row => row.currency)).size !== 1 ||
    selected.some(row => (current ? row.currentHoldingsXirrPct : row.xirrPct) == null)) return null;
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
  }> = {};
  if (!report) return { positions, groups };
  const visible = stockGroupHistory(report as DirectEquityCompleteHistory, holdings);
  for (const currency of visible.currencies) for (const row of currency.securities) {
    positions.set(`${row.entityId || ""}:${row.securityKey}`, row);
  }
  for (const id of new Set(holdings.map(h => listing === "alphabetical" ? "all-holdings" : h.sector || "Other"))) {
    const subset = holdings.filter(h => (listing === "alphabetical" ? "all-holdings" : h.sector || "Other") === id);
    const rows = id === "all-holdings" && includeExited ? report.currencies.flatMap(c => c.securities)
      : stockGroupHistory(report as DirectEquityCompleteHistory, subset).currencies.flatMap(c => c.securities);
    const value = aggregate(rows, false);
    const current = aggregate(rows, true);
    groups[id] = {
      status: value == null ? "unavailable" : "calculated", value,
      reason: value == null ? "Overall XIRR requires reconciled dated cash flows in one currency." : null,
      currentHoldingsXirr: current,
      currentHoldingsXirrReason: current == null ? "Current-cycle XIRR requires reconciled current cycles in one currency." : null,
    };
  }
  return { positions, groups };
}