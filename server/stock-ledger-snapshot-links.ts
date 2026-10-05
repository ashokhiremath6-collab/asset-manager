import {
  projectInvestmentPositionLinks, resolveInvestmentPositionLinks,
  type InvestmentPosition, type LinkedTrade,
} from "./investment-position-links";
import { projectReviewedStockHistoryLinks } from "./reviewed-stock-history-links";
import { projectReviewedStockContinuity } from "./reviewed-stock-continuity";

// Stock lifetime returns also include fully exited investments. Preserve their
// corrected source identity even when there is no current holding to target.
export function projectStockLedgerSnapshotLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: T[],
) {
  const reviewed = projectReviewedStockContinuity(current, sources, trades);
  return projectReviewedStockHistoryLinks(current,
    projectInvestmentPositionLinks(current, reviewed.sources, reviewed.trades, true, true));
}

export async function resolveStockLedgerSnapshotLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: T[],
) {
  return projectReviewedStockHistoryLinks(current,
    await resolveInvestmentPositionLinks(tx, tenantId, current, trades, true, true,
      (sources, rows) => projectReviewedStockContinuity(current, sources, rows)));
}