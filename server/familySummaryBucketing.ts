// Pure helpers for the Family Summary (/api/family-groups/summary) bucketing.
//
// Invariant these helpers must uphold: bucketing a set of asset rows into
// family groups can NEVER silently drop value. Entity tags (entityId FKs or
// free-text entityNames on equity line holdings) may point at family-group
// member rows whose group has since been deleted, or at groups excluded from
// the per-group breakdown (e.g. the consolidated group). In every such case
// the row must fall back to the primary/fallback group rather than vanish
// from the family totals.

/** Minimal shape of the per-group accumulator map — we only need membership. */
export type GroupDataLike = { has(id: string): boolean };

/**
 * Resolve the target group for a row that carries an entityId FK.
 * Falls back to `fallbackGroupId` when the entity is unknown, unmapped, or
 * mapped to a group id that is not present in `groupData` (stale/deleted or
 * consolidated group).
 */
export function makeResolveGroupForEntity(
  entityNameMap: Map<string, string>,
  memberMap: Map<string, string>,
  groupData: GroupDataLike,
) {
  return (entityId: string | null | undefined, fallbackGroupId: string): string => {
    if (entityId) {
      const eName = entityNameMap.get(entityId)?.toLowerCase().trim() ?? "";
      if (eName) {
        const mapped = memberMap.get(eName);
        if (mapped && groupData.has(mapped)) return mapped;
      }
    }
    return fallbackGroupId;
  };
}

/**
 * Resolve the target group for a row that carries a free-text entityName
 * (equity_line_holdings). Only honors mapped ids that exist in groupData —
 * stale member rows pointing at deleted groups would otherwise silently drop
 * value.
 */
export function makeResolveGroupForName(
  memberMap: Map<string, string>,
  groupData: GroupDataLike,
  fallbackGroupId: string,
) {
  return (name: string | null | undefined): string => {
    const key = (name ?? "").toLowerCase().trim();
    const mapped = key ? memberMap.get(key) : null;
    return (mapped && groupData.has(mapped)) ? mapped : fallbackGroupId;
  };
}

/**
 * Bucket rows by resolved group id. Rows with zero/absent value are skipped
 * intentionally (they contribute nothing to totals). Rows whose resolved gid
 * is empty or absent from groupData are counted in `droppedValue` so callers
 * can assert the no-silent-drop invariant (with correct resolvers this must
 * always be 0).
 */
export function bucketRowsByGroup<T>(
  rows: T[],
  getGid: (row: T) => string,
  getValue: (row: T) => number,
  groupData: GroupDataLike,
): { byGroup: Map<string, T[]>; droppedValue: number } {
  const byGroup = new Map<string, T[]>();
  let droppedValue = 0;
  for (const row of rows) {
    const val = getValue(row);
    if (!val) continue;
    const gid = getGid(row);
    if (!gid || !groupData.has(gid)) {
      droppedValue += val;
      continue;
    }
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid)!.push(row);
  }
  return { byGroup, droppedValue };
}

/** Sum of values across all buckets — for invariant checks against raw totals. */
export function sumBucketedValues<T>(
  byGroup: Map<string, T[]>,
  getValue: (row: T) => number,
): number {
  let total = 0;
  byGroup.forEach((rows) => { for (const r of rows) total += getValue(r); });
  return total;
}
