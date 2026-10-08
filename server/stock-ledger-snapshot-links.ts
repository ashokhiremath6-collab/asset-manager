import {
  projectInvestmentPositionLinks, resolveInvestmentPositionLinks,
  type InvestmentPosition, type LinkedTrade,
} from "./investment-position-links";
import { projectReviewedStockHistoryLinks } from "./reviewed-stock-history-links";
import { projectReviewedStockContinuity } from "./reviewed-stock-continuity";
import { loadStockHistoryLocks, projectLockedStockLedger, type StockHistoryLock } from "./stock-history-locks";

// Stock lifetime returns also include fully exited investments. Preserve their
// corrected source identity even when there is no current holding to target.
export function projectStockLedgerSnapshotLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: T[], locks: StockHistoryLock[] = [],
) {
  const reviewed = projectReviewedStockContinuity(current, sources, trades);
  return projectLockedStockLedger(current, projectReviewedStockHistoryLinks(current,
    projectInvestmentPositionLinks(current, reviewed.sources, reviewed.trades, true, true)), locks);
}

export async function resolveStockLedgerSnapshotLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: T[],
) {
  const [linked, locks] = await Promise.all([
    resolveInvestmentPositionLinks(tx, tenantId, current, trades, true, true,
      (sources, rows) => projectReviewedStockContinuity(current, sources, rows)),
    loadStockHistoryLocks(tx, tenantId),
  ]);
  return projectLockedStockLedger(current, projectReviewedStockHistoryLinks(current, linked), locks);
}