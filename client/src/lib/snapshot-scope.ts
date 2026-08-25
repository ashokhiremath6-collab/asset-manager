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
  return snapshots.filter((snapshot) =>
    Array.isArray(snapshot.entityNames) &&
    snapshot.entityNames.some((entityName) => matchesEntityName(entityName))
  );
}