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
  const entriesBySnapshotId = new Map(entries.map((entry) => [entry.latest.id, entry]));
  const orderedSnapshots = sortSnapshotsByStatementDate(entries.map((entry) => entry.latest));

  for (const snapshot of orderedSnapshots) {
    const entry = entriesBySnapshotId.get(snapshot.id);
    if (!entry) continue;
    if (!entityIds) return entry;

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
      return rowEntityId ? entityIds.has(rowEntityId) : includeUnassigned;
    });
    if (holdings.length === 0) continue;
    return holdings.length === entry.holdings.length
      ? entry
      : { ...entry, holdings, partial: true };
  }

  return null;
}