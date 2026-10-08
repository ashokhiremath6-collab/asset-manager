import { calculateXIRR } from "@shared/xirr";
import type { CompleteHistorySecurity, DirectEquityCompleteHistory } from "../../../server/direct-equity-complete-history";

export const COMBINED_STOCK_GROUP = "stocks-1-2-3";
export const VARUN_STOCK_GROUP = "varun-stocks";
type Allocation = { id: string; name: string; quantity?: number | null };
type GroupHolding = {
  id: string; companyName?: string; entityId?: string | null; entityName?: string | null;
  currency?: string | null; quantity?: number | null; totalQuantity?: number;
  purchaseValue?: number | null; currentValue?: number | null;
  gainValue?: number | null; allocationPct?: number | null;
  stockCategory?: Allocation | null; stockCategoryAllocations?: Allocation[];
};
const normalized = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "");
export const COMBINED_STOCK_GROUPS = [
  { id: COMBINED_STOCK_GROUP, name: "Stocks 1 + 2 + 3",
    matches: (name: string) => /^stocks(?:india)?[123]$/.test(normalized(name)) },
  { id: VARUN_STOCK_GROUP, name: "Varun stocks",
    matches: (name: string) => ["sajag", "vhhdfc"].includes(normalized(name)) },
];

export function sliceStockGroup<T extends GroupHolding>(holding: T, selection: string): T | null {
  if (selection === "all") return holding;
  const combinedGroup = COMBINED_STOCK_GROUPS.find(group => group.id === selection);
  const allocations = holding.stockCategoryAllocations ??
    (holding.stockCategory ? [{ ...holding.stockCategory, quantity: holding.quantity }] : []);
  const selected = allocations.filter(a => combinedGroup
    ? combinedGroup.matches(a.name)
    : a.id === selection);
  const totalQuantity = Number(holding.quantity);
  const quantity = Math.min(totalQuantity, selected.reduce((sum, a) => sum + Math.max(0, Number(a.quantity) || 0), 0));
  if (!(quantity > 0) || !(totalQuantity > 0)) return null;
  const ratio = quantity / totalQuantity;
  const scaled = (value: number | null | undefined) => typeof value === "number" ? value * ratio : value;
  return {
    ...holding, quantity, totalQuantity,
    purchaseValue: scaled(holding.purchaseValue), currentValue: scaled(holding.currentValue),
    gainValue: scaled(holding.gainValue), allocationPct: scaled(holding.allocationPct),
    stockCategory: { id: selection, name: combinedGroup?.name || selected[0].name },
  };
}

/**
 * A current-holdings group return, not a lifetime strategy return.
 * Only exact owner + holding links qualify; a partial present-day allocation
 * does not establish which historical buys/sells belong to that strategy.
 */
export function stockGroupHistory(report: DirectEquityCompleteHistory, holdings: GroupHolding[]) {
  const seen = new Set<string>();
  const securities = holdings.flatMap(h => {
    const currency = h.currency || "INR";
    const key = `${currency}:${h.entityId || ""}:${h.id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const candidates = report.currencies.find(c => c.currency === currency)?.securities.filter(s =>
      s.securityKey === `holding:${h.id}` && (s.entityId || null) === (h.entityId || null)) || [];
    const source = candidates.length === 1 ? candidates[0] : undefined;
    const partial = h.totalQuantity != null && Math.abs(Number(h.quantity) - h.totalQuantity) > 1e-6;
    const differs = source && (
      Math.abs(source.quantityReconciliation.currentQuantity - Number(h.quantity)) > 1e-6 ||
      Math.abs(source.terminalValue - Number(h.currentValue)) > 0.02
    );
    const warning = partial
      ? "This group contains part of a holding. Allocation-specific dated transactions are required for its XIRR; whole-position returns are not substituted."
      : !source ? "No uniquely linked cash-flow history is available for this selected holding."
      : differs ? "The history and displayed holding use different quantities or valuations. Refresh before using this group XIRR."
      : null;
    if (source && !warning) return [source];
    const unavailable: CompleteHistorySecurity = {
      entityId: h.entityId || null, entityName: h.entityName || "Unassigned",
      securityKey: `holding:${h.id}`, name: h.companyName || source?.name || "Holding", currency,
      xirrPct: null, realizedGain: null, unrealizedGain: null,
      terminalValue: Number(h.currentValue) || 0, flowCount: 0, flows: [],
      quantityReconciliation: { ledgerQuantity: source?.quantityReconciliation.ledgerQuantity || 0,
        currentQuantity: Number(h.quantity) || 0, difference: 0, status: "UNAVAILABLE" },
      reconciliation: { manualRows: 0, contractRows: 0, matchedContractRows: 0, excludedRows: 0,
        status: "DISCREPANCY", warnings: [warning!] },
    };
    return [unavailable];
  });
  return { currencies: [...new Set(securities.map(s => s.currency))].map(currency => {
    const rows = securities.filter(s => s.currency === currency);
    const included = rows.filter(s => s.xirrPct != null && Number.isFinite(s.xirrPct));
    const flows = included.flatMap(s => s.flows.map(f => ({ date: new Date(`${f.date}T00:00:00Z`), amount: f.amount })));
    const rate = calculateXIRR(flows);
    return { currency, securities: rows, consolidated: {
      xirrPct: rate == null ? null : rate * 100,
      xirrCoverage: { includedPositionCount: included.length, excludedPositionCount: rows.length - included.length,
        totalPositionCount: rows.length },
    } };
  }) };
}