type SnapshotWithEntityNames = {
  id: string;
  entityNames?: Array<string | null>;
};

export function filterSnapshotsForEntityScope<T extends SnapshotWithEntityNames>(
  snapshots: T[],
  isEntityScopeActive: boolean,
  matchesEntityName: (entityName: string | null | undefined) => boolean,
): T[] {
  if (!isEntityScopeActive) return snapshots;
  return snapshots.filter((snapshot) => {
    if (!Array.isArray(snapshot.entityNames)) return false;
    const explicitEntityNames = snapshot.entityNames.filter(
      (entityName): entityName is string => !!entityName && entityName !== "—",
    );
    if (explicitEntityNames.some((entityName) => matchesEntityName(entityName))) return true;
    return explicitEntityNames.length === 0 &&
      snapshot.entityNames.some((entityName) => !entityName && matchesEntityName(entityName));
  });
}