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
 * Dashboard-side twin of makeResolveGroupForName: decide whether a free-text
 * entityName (equity_line_holdings) matches an entity-filter selection.
 *
 * Same resolution/fallback rule as the Family Summary bucketing:
 *  - name matches a selected entity name → include;
 *  - name matches some OTHER known entity name → exclude (belongs elsewhere);
 *  - name is empty or matches NO known entity name (misspelled free text,
 *    e.g. "Astec Crop Care" vs entity "Astec Crop Care Pvt Ltd") → treat as
 *    UNASSIGNED, included only when the selection owns the unassigned bucket
 *    (includeUnassigned=1 — the primary family group), exactly like the
 *    summary's fallback-to-primary-group rule. Rows must never silently
 *    vanish from both surfaces' filtered totals.
 *
 * All names are compared case-insensitively after trimming; `selectedNames`
 * and `knownNames` must be normalized with `normalizeEntityName`.
 */
export const normalizeEntityName = (s: string | null | undefined): string =>
  (s ?? "").trim().toUpperCase();

/**
 * Identity used when suppressing duplicate portfolio slices in one family
 * branch. Entity ownership is part of the identity: a shared register and an
 * entity-owned portfolio may legitimately have the same display name and must
 * both survive.
 */
export function familyPortfolioSliceKey(
  groupId: string,
  portfolio: { id?: string | null; type: string; name: string; entityId?: string | null; provenance?: string | null },
): string {
  const entityPart = portfolio.type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
  const identityName = portfolio.type === "FOREIGN_STOCKS" &&
    portfolio.provenance === "LRS_MANUAL_PRICING" && portfolio.id
    ? `position:${portfolio.id}`
    : portfolio.name.trim().toLowerCase();
  // Keep slice markers separate from the route's whole-portfolio cross-path
  // marker. A distributed shared register must not collide with its own
  // fallback-group slice.
  return `slice:${groupId}:${portfolio.type}:${identityName}:${entityPart}`;
}

export function makeFreeTextNameMatcher(
  selectedNames: Set<string> | null,
  knownNames: Set<string>,
  includeUnassigned: boolean,
) {
  return (rawName: string | null | undefined): boolean => {
    if (!selectedNames) return true;
    const n = normalizeEntityName(rawName);
    if (!n) return includeUnassigned;
    if (selectedNames.has(n)) return true;
    // Known entity outside the selection → excluded; unknown free text →
    // unassigned bucket (falls back like the Family Summary's primary group).
    return knownNames.has(n) ? false : includeUnassigned;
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
