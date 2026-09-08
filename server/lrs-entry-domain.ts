export function isStrictIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export type LrsEntryMetadataProjection = {
  holdingId: string;
  deletedAt?: Date | string | null;
  isManualEntry?: boolean | null;
};

/**
 * Removes tombstoned holdings from a current snapshot and makes retained
 * holdings authoritative over its old statement headline. Stored input is
 * never mutated, so the statement and deletionSnapshot remain audit evidence.
 */
export function projectLrsCurrentSnapshot<T extends {
  latest: { id: string; totalValue?: number | null };
  holdings: Array<{ id: string; currentValue?: number | null }>;
}>(
  entry: T,
  metadataByHolding: ReadonlyMap<string, LrsEntryMetadataProjection>,
  preserveOwnerClaims = false,
): T {
  const removed = entry.holdings.filter((holding) => !!metadataByHolding.get(holding.id)?.deletedAt);
  if (removed.length === 0) return entry;
  const retained = entry.holdings.filter((holding) => !metadataByHolding.get(holding.id)?.deletedAt);
  // Dashboard owner merging must see a zero-value owner claim, otherwise it can
  // walk backward and resurrect that owner's older statement row.
  const holdings = preserveOwnerClaims
    ? [...retained, ...removed.map((holding) => ({
        ...holding,
        currentValue: 0,
        quantity: 0,
        __lrsRemovalTombstone: true,
      }))]
    : retained;
  return {
    ...entry,
    latest: {
      ...entry.latest,
      totalValue: retained.reduce((sum, holding) => sum + (holding.currentValue || 0), 0),
    },
    holdings,
  };
}

export function advisorRemovalAction(activeReferences: number, historicalReferences: number) {
  if (activeReferences > 0) return "reject" as const;
  return historicalReferences > 0 ? "archive" as const : "delete" as const;
}