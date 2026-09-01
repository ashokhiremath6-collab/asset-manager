import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";

type PortfolioScope = {
  entityId?: string | null;
};

type SnapshotLike = {
  id: string;
  asOfDate?: string | null;
  createdAt?: string | Date | null;
};

type HoldingScope = {
  entityId?: string | null;
};

/** Internal reconstruction provenance; dashboard routes remove it before API output. */
export const DASHBOARD_HOLDING_SNAPSHOT_ID = "__dashboardSnapshotId";

export type SnapshotEntry<
  TSnapshot extends SnapshotLike = SnapshotLike,
  THolding extends HoldingScope = HoldingScope,
> = {
  latest: TSnapshot;
  holdings: THolding[];
};

export function selectDashboardSnapshotForScope<
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope,
>(
  portfolio: PortfolioScope,
  entries: SnapshotEntry<TSnapshot, THolding>[],
  entityIds: Set<string> | null,
  includeUnassigned: boolean,
): (SnapshotEntry<TSnapshot, THolding> & { partial?: boolean }) | null {
  const withOrigin = (snapshot: TSnapshot, holdings: THolding[]) =>
    holdings.map((holding) => ({ ...holding, [DASHBOARD_HOLDING_SNAPSHOT_ID]: snapshot.id } as THolding));
  const entriesBySnapshotId = new Map(entries.map((entry) => [entry.latest.id, entry]));
  const orderedSnapshots = sortSnapshotsByStatementDate(entries.map((entry) => entry.latest));

  if (!entityIds) {
    const mergedHoldings: THolding[] = [];
    const seenOwners = new Set<string>();
    let newestContributingSnapshot: TSnapshot | null = null;
    let contributingSnapshots = 0;

    for (const snapshot of orderedSnapshots) {
      const entry = entriesBySnapshotId.get(snapshot.id);
      if (!entry) continue;
      const holdingsByOwner = new Map<string, THolding[]>();
      for (const holding of entry.holdings) {
        const owner = holding.entityId || portfolio.entityId || "__unassigned__";
        if (!holdingsByOwner.has(owner)) holdingsByOwner.set(owner, []);
        holdingsByOwner.get(owner)!.push(holding);
      }

      let contributed = false;
      for (const [owner, holdings] of holdingsByOwner) {
        if (seenOwners.has(owner)) continue;
        seenOwners.add(owner);
        mergedHoldings.push(...withOrigin(snapshot, holdings));
        contributed = true;
      }
      if (contributed) {
        newestContributingSnapshot ??= snapshot;
        contributingSnapshots++;
      }
    }

    if (mergedHoldings.length > 0 && newestContributingSnapshot) {
      return {
        latest: newestContributingSnapshot,
        holdings: mergedHoldings,
        partial: contributingSnapshots > 1,
      };
    }
    const newest = orderedSnapshots[0];
    const newestEntry = newest ? entriesBySnapshotId.get(newest.id) ?? null : null;
    return newestEntry ? { ...newestEntry, holdings: withOrigin(newestEntry.latest, newestEntry.holdings) } : null;
  }

  const mergedHoldings: THolding[] = [];
  const seenOwners = new Set<string>();
  let newestContributingSnapshot: TSnapshot | null = null;
  let contributingSnapshots = 0;
  for (const snapshot of orderedSnapshots) {
    const entry = entriesBySnapshotId.get(snapshot.id);
    if (!entry) continue;

    const portfolioMatches = !!portfolio.entityId && entityIds.has(portfolio.entityId);
    const hasExplicitEntity = entry.holdings.some((holding) => !!holding.entityId);
    const hasSelectedExplicitEntity = entry.holdings.some(
      (holding) => !!holding.entityId && entityIds.has(holding.entityId),
    );
    // A mixed snapshot owned by another branch must not become the primary
    // family's active snapshot merely because one row is still unassigned.
    // Fully unassigned snapshots remain in the branch that owns that bucket.
    if (
      !portfolioMatches &&
      !hasSelectedExplicitEntity &&
      !(includeUnassigned && !hasExplicitEntity)
    ) {
      continue;
    }

    const holdings = entry.holdings.filter((holding) => {
      const rowEntityId = holding.entityId || portfolio.entityId || "";
      if (rowEntityId) return entityIds.has(rowEntityId);
      // Do not let an unassigned row in another branch's mixed statement
      // claim the primary family's unassigned bucket.
      return includeUnassigned && !hasExplicitEntity;
    });
    if (holdings.length === 0) continue;
    const byOwner = new Map<string, THolding[]>();
    for (const holding of holdings) {
      const owner = holding.entityId || portfolio.entityId || "__unassigned__";
      if (!byOwner.has(owner)) byOwner.set(owner, []);
      byOwner.get(owner)!.push(holding);
    }
    let contributed = false;
    for (const [owner, ownerHoldings] of byOwner) {
      if (seenOwners.has(owner)) continue;
      seenOwners.add(owner);
      mergedHoldings.push(...withOrigin(snapshot, ownerHoldings));
      contributed = true;
    }
    if (contributed) {
      newestContributingSnapshot ??= snapshot;
      contributingSnapshots++;
    }
  }

  if (!newestContributingSnapshot || mergedHoldings.length === 0) return null;
  return {
    latest: newestContributingSnapshot,
    holdings: mergedHoldings,
    partial: contributingSnapshots > 1
      || mergedHoldings.length !== (entriesBySnapshotId.get(newestContributingSnapshot.id)?.holdings.length || 0),
  };
}