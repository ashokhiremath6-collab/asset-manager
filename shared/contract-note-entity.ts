import { uniqueImportNameMatch } from "./import-name-matching";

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
  entities: NamedEntity[],
): string | null {
  return uniqueImportNameMatch(clientName, entities, entity => entity.name)?.name ?? null;
}