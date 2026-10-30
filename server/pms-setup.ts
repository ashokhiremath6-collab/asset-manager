import { buildPmsFundGroupKey } from "./pms-cash-flow-xirr";

type SetupPortfolio = {
  id: string; name: string; entityId?: string | null;
  manager?: string | null; description?: string | null;
  currency?: string | null; market?: string | null; purchaseDate?: string | null;
};

/**
 * Registration is not a valuation. Include empty registrations in the PMS
 * directory, but never invent a snapshot, cost, value, or performance return.
 * Group with the same identity as statement history so an older duplicate
 * registration cannot reappear as a second fund beside its valued successor.
 */
export function pmsSetupRows(
  portfolios: SetupPortfolio[],
  entriesByPortfolio: ReadonlyMap<string, readonly unknown[]>,
  entityNames: Record<string, string>,
) {
  const groups = new Map<string, SetupPortfolio[]>();
  for (const portfolio of portfolios) {
    const key = buildPmsFundGroupKey(portfolio);
    groups.set(key, [...(groups.get(key) || []), portfolio]);
  }
  return [...groups.values()]
    .filter(group => group.every(p => (entriesByPortfolio.get(p.id)?.length ?? 0) === 0))
    .map(([portfolio]) => ({
      id: portfolio.id, name: portfolio.name,
      entityId: portfolio.entityId || null,
      entityName: portfolio.entityId ? entityNames[portfolio.entityId] || null : null,
      manager: portfolio.manager || null, description: portfolio.description || null,
      currency: portfolio.currency || "INR", market: portfolio.market || "India",
      purchaseDate: portfolio.purchaseDate || null,
      setupRequired: true,
      latestValue: null, investedValue: null, gainValue: null, gainPct: null,
      asOfDate: null, holdingsCount: 0, irr: null, calculatedXirrPct: null,
      calculationStatus: "incomplete", latestReported: null,
      unavailableReason: "Setup required: add the first statement or reconstruct the opening investment history. No valuation has been recorded.",
      xirrCashFlows: [], xirrReview: [],
    }));
}
