import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";

export type DirectEquitySnapshotCandidate<THolding = any> = {
  snapshotId: string;
  snapshotDate?: string | null;
  snapshotCreatedAt?: string | Date | null;
  portfolioId: string;
  portfolioName: string;
  holdings: THolding[];
};

function holdingOwnerKey(holding: any): string {
  if (holding.entityId) return `id:${holding.entityId}`;
  const name = String(holding.entityName || "").trim().toUpperCase();
  return name && name !== "—" ? `name:${name}` : "__unassigned__";
}

function holdingSecurityKey(holding: any): string | null {
  if (holding.securityId) return `security:${holding.securityId}`;
  const isin = String(holding.isin || "").trim().toUpperCase();
  if (isin) return `isin:${isin}`;
  const ticker = String(holding.ticker || "").trim().toUpperCase();
  return ticker ? `ticker:${ticker}` : null;
}

/**
 * Older category assignments were security-wide and therefore appear on every
 * owner of the same stock. Keep those rows only when ownership is unambiguous.
 * Once any owner-specific allocation exists, it is authoritative.
 */
export function suppressAmbiguousLegacyStockCategoryAllocations<
  THolding extends {
    securityId?: string | null;
    isin?: string | null;
    ticker?: string | null;
    entityId?: string | null;
    entityName?: string | null;
    stockCategoryAllocations?: Array<{ id: string; name: string; quantity: number; legacy?: boolean }>;
  },
>(
  holdings: THolding[],
  referenceHoldings: THolding[] = holdings,
): Array<THolding & { stockCategoryAllocationNeedsReview?: boolean }> {
  const categoryOwners = new Map<string, { owners: Set<string>; hasOwnerSpecific: boolean }>();
  for (const holding of referenceHoldings) {
    const securityKey = holdingSecurityKey(holding);
    if (!securityKey) continue;
    for (const allocation of holding.stockCategoryAllocations || []) {
      const key = `${securityKey}|${allocation.id}`;
      const state = categoryOwners.get(key) || { owners: new Set<string>(), hasOwnerSpecific: false };
      state.owners.add(holdingOwnerKey(holding));
      if (!allocation.legacy) state.hasOwnerSpecific = true;
      categoryOwners.set(key, state);
    }
  }

  return holdings.map((holding) => {
    const securityKey = holdingSecurityKey(holding);
    let needsReview = false;
    const allocations = (holding.stockCategoryAllocations || []).filter((allocation) => {
      if (!allocation.legacy || !securityKey) return true;
      const state = categoryOwners.get(`${securityKey}|${allocation.id}`);
      const ambiguous = !!state && (state.hasOwnerSpecific || state.owners.size > 1);
      if (ambiguous) needsReview = true;
      return !ambiguous;
    });
    return {
      ...holding,
      stockCategoryAllocations: allocations,
      stockCategory: allocations.length === 1
        ? { id: allocations[0].id, name: allocations[0].name }
        : null,
      stockCategoryAllocationNeedsReview: needsReview || undefined,
    };
  });
}

/**
 * Consolidate duplicate Direct Equity registers by selecting one newest
 * complete holding set independently for each owner.
 */
export function selectNewestDirectEquityHoldings<THolding extends {
  entityId?: string | null;
  entityName?: string | null;
}>(
  candidates: DirectEquitySnapshotCandidate<THolding>[],
  matchesHolding: (holding: THolding) => boolean,
): Array<THolding & {
  portfolioId: string;
  portfolioName: string;
  snapshotId: string;
  snapshotDate?: string | null;
  scopeLabel: string;
}> {
  const ordered = sortSnapshotsByStatementDate(
    candidates.map((candidate) => ({
      ...candidate,
      id: candidate.snapshotId,
      asOfDate: candidate.snapshotDate,
      createdAt: candidate.snapshotCreatedAt,
    })),
  );
  const seenOwners = new Set<string>();
  const selected: Array<any> = [];

  for (const candidate of ordered) {
    const explicitHoldings = candidate.holdings.filter(
      (holding) => holdingOwnerKey(holding) !== "__unassigned__",
    );
    const hasSelectedExplicitOwner = explicitHoldings.some(matchesHolding);
    const holdingsByOwner = new Map<string, THolding[]>();

    for (const holding of candidate.holdings) {
      if (!matchesHolding(holding)) continue;
      const owner = holdingOwnerKey(holding);
      // An unassigned row inside another branch's mixed snapshot cannot make
      // that snapshot eligible for the primary family branch.
      if (
        owner === "__unassigned__" &&
        explicitHoldings.length > 0 &&
        !hasSelectedExplicitOwner
      ) {
        continue;
      }
      if (!holdingsByOwner.has(owner)) holdingsByOwner.set(owner, []);
      holdingsByOwner.get(owner)!.push(holding);
    }

    for (const [owner, holdings] of holdingsByOwner) {
      if (seenOwners.has(owner)) continue;
      seenOwners.add(owner);
      for (const holding of holdings) {
        if (isRemovedStockHolding(holding as any)) continue;
        selected.push({
          ...holding,
          portfolioId: candidate.portfolioId,
          portfolioName: candidate.portfolioName,
          snapshotId: candidate.snapshotId,
          snapshotDate: candidate.snapshotDate,
          scopeLabel: holding.entityName || "Unassigned",
        });
      }
    }
  }

  return selected;
}