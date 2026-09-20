import {
  projectInvestmentPositionLinks, resolveInvestmentPositionLinks,
  type InvestmentPosition, type LinkedTrade,
} from "./investment-position-links";

// Stock lifetime returns also include fully exited investments. Preserve their
// corrected source identity even when there is no current holding to target.
export function projectStockLedgerSnapshotLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: T[],
) {
  return projectInvestmentPositionLinks(current, sources, trades, true, true);
}

export function resolveStockLedgerSnapshotLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: T[],
) {
  return resolveInvestmentPositionLinks(tx, tenantId, current, trades, true, true);
}