import { importOwnerDisplayName, matchImportOwner, uniqueImportNameMatch, type ImportAlias } from "./import-name-matching";

export type NamedEntity = {
  name: string;
};

export function normalizeContractNoteEntityName(value: unknown): string {
  // Preserve this public display-normalizer contract; identity comparisons use
  // the shared, punctuation-tolerant matcher below.
  return String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN");
}

export function findUniqueContractNoteEntityName(
  clientName: unknown,
  entities: Array<NamedEntity & { id?: string }>,
  aliases: ImportAlias[] = [],
): string | null {
  if (entities.every(entity => !!entity.id)) {
    return matchImportOwner(clientName, entities as Array<NamedEntity & { id: string }>, aliases).entity?.name ?? null;
  }
  return uniqueImportNameMatch(importOwnerDisplayName(clientName), entities, entity => importOwnerDisplayName(entity.name))?.name ?? null;
}