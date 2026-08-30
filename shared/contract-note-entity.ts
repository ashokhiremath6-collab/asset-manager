export type NamedEntity = {
  id?: string;
  name: string;
};

export function normalizeContractNoteEntityName(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-IN");
}

export function findUniqueContractNoteEntityName(
  clientName: unknown,
  entities: NamedEntity[],
): string | null {
  const normalizedClientName = normalizeContractNoteEntityName(clientName);
  if (!normalizedClientName) return null;
  const matches = entities.filter(
    (entity) => normalizeContractNoteEntityName(entity.name) === normalizedClientName,
  );
  return matches.length === 1 ? matches[0].name : null;
}