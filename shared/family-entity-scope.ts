type Entity = { id: string; name: string };
type Group = { id: string; name: string; isConsolidated?: boolean };
type Member = { groupId: string; entityName: string };
const normalize = (value: string) => value.trim().toLowerCase();

/** Same primary-branch fallback as Family Summary; never infer entity aliases. */
export function primaryFamilyGroup(groups: readonly Group[]) {
  const branches = groups.filter(group => !group.isConsolidated);
  return branches.find(group =>
    !["supriya", "varun"].some(name => group.name.toLowerCase().includes(name))) ?? branches[0];
}

export function familyBranchEntityIds(
  groupId: string,
  entities: readonly Entity[],
  groups: readonly Group[],
  members: readonly Member[],
): string[] {
  const group = groups.find(group => group.id === groupId);
  if (!group) return [];
  if (group.isConsolidated) return entities.map(entity => entity.id);
  const branchIds = new Set(groups.filter(branch => !branch.isConsolidated).map(branch => branch.id));
  const assignedNames = new Set(members.filter(member => branchIds.has(member.groupId))
    .map(member => normalize(member.entityName)));
  const memberNames = new Set(members.filter(member => member.groupId === groupId)
    .map(member => normalize(member.entityName)));
  const ownsFallback = primaryFamilyGroup(groups)?.id === groupId;
  return entities.filter(entity => memberNames.has(normalize(entity.name))
    || (ownsFallback && !assignedNames.has(normalize(entity.name)))).map(entity => entity.id);
}

/** Expand old primary-branch requests too; an individual selection stays exact. */
export function withPrimaryFamilyFallback(
  selectedIds: readonly string[],
  entities: readonly Entity[],
  groups: readonly Group[],
  members: readonly Member[],
): string[] {
  const primary = primaryFamilyGroup(groups);
  if (!primary) return [...selectedIds];
  const memberNames = new Set(members.filter(member => member.groupId === primary.id)
    .map(member => normalize(member.entityName)));
  const explicitIds = entities.filter(entity => memberNames.has(normalize(entity.name))).map(entity => entity.id);
  const selected = new Set(selectedIds);
  if (!explicitIds.length || !explicitIds.every(id => selected.has(id))) return [...selectedIds];
  return [...new Set([...selectedIds, ...familyBranchEntityIds(primary.id, entities, groups, members)])];
}
