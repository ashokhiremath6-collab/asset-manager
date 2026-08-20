export interface EntityIdentity {
  id: string;
  name: string;
}

export interface EntityScopedRow {
  entityId?: string | null;
  entityName?: string | null;
}

export interface IdentitySafeEntityScope {
  entityIds: Set<string> | null;
  uniqueEntityNames: Set<string> | null;
  includeUnassigned: boolean;
}

export function normalizeScopedEntityName(value: string | null | undefined): string {
  return (value || "").trim().toUpperCase();
}

export function uniqueNamesForSelectedEntities(
  entities: EntityIdentity[],
  selectedEntityIds: Set<string> | null,
): Set<string> | null {
  if (!selectedEntityIds) return null;
  const counts = new Map<string, number>();
  entities.forEach((entity) => {
    const name = normalizeScopedEntityName(entity.name);
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  const uniqueNames = new Set<string>();
  entities.forEach((entity) => {
    const name = normalizeScopedEntityName(entity.name);
    if (selectedEntityIds.has(entity.id) && counts.get(name) === 1) {
      uniqueNames.add(name);
    }
  });
  return uniqueNames;
}

export function matchesIdentitySafeEntityScope(
  row: EntityScopedRow,
  scope: IdentitySafeEntityScope,
): boolean {
  if (!scope.entityIds) return true;
  if (row.entityId) return scope.entityIds.has(row.entityId);
  const name = normalizeScopedEntityName(row.entityName);
  if (name) return scope.uniqueEntityNames?.has(name) === true;
  return scope.includeUnassigned;
}