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