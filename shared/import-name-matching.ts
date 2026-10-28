/** Formatting equivalence is safe to recognise. Similarity is only a suggestion;
 * it must never override PAN, account/folio, ISIN, owner, currency or class. */
export function normalizeImportName(value: unknown): string {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("en-IN")
    .replace(/\bprivate\b/g, "pvt").replace(/\blimited\b/g, "ltd")
    .replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "");
}

export function importNamesEqual(a: unknown, b: unknown): boolean {
  const key = normalizeImportName(a);
  return !!key && key === normalizeImportName(b);
}

export function uniqueImportNameMatch<T>(
  input: unknown, rows: readonly T[], name: (row: T) => unknown,
): T | null {
  const matches = rows.filter(row => importNamesEqual(input, name(row)));
  return matches.length === 1 ? matches[0] : null;
}

/** Preserve an established spelling when importing another snapshot of the
 * same scoped position. Repeated snapshots are not competing target records. */
export function canonicalImportName(input: string, savedNames: readonly string[]): string {
  const names = [...new Set(savedNames.filter(name => importNamesEqual(input, name)))];
  return names.length === 1 ? names[0] : input.trim();
}

function words(value: unknown): string[] {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
}

function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + Number(i < a.length || j < b.length) <= 1;
}

export function importNameSimilarity(a: unknown, b: unknown): number {
  if (importNamesEqual(a, b)) return 1;
  const aa = normalizeImportName(a), bb = normalizeImportName(b);
  if (!aa || !bb) return 0;
  if (oneEditApart(aa, bb)) return 0.85;
  const aw = words(a), bw = words(b);
  // Expanded personal names and formal scheme headings are candidates, not matches.
  if (aw.length >= 2 && bw.length >= 2 && aw[0] === bw[0] &&
      aw[aw.length - 1] === bw[bw.length - 1]) return 0.8;
  const short = aa.length <= bb.length ? aa : bb;
  const long = aa.length > bb.length ? aa : bb;
  return short.length >= 7 && long.startsWith(short) ? 0.7 : 0;
}

export function suggestImportNames<T>(
  input: unknown, rows: readonly T[], name: (row: T) => unknown,
): Array<{ record: T; score: number }> {
  return rows.map(record => ({ record, score: importNameSimilarity(input, name(record)) }))
    .filter(match => match.score > 0).sort((a, b) => b.score - a.score);
}

export type ImportOwner = { id: string; name: string };
export type ImportAlias = { entityId: string; alias: string };

/** Titles are presentation, not a different investor. Keep this owner-only:
 * the general security/fund-name normalizer must not remove company words. */
export function importOwnerDisplayName(input: unknown): string {
  return String(input ?? "").trim().replace(/^(?:(?:mr|mrs|ms|dr|shri|smt)[.\s]+)+/i, "");
}

export function normalizeImportOwnerName(input: unknown): string {
  return normalizeImportName(importOwnerDisplayName(input));
}

export function matchImportOwner<T extends ImportOwner>(
  input: unknown, owners: readonly T[], aliases: readonly ImportAlias[] = [],
): { entity: T | null; candidates: T[]; needsReview: boolean } {
  const inputKey = normalizeImportOwnerName(input);
  const ids = new Set(owners.filter(owner => !!inputKey && inputKey === normalizeImportOwnerName(owner.name)).map(owner => owner.id));
  const allowed = new Set(owners.map(owner => owner.id));
  for (const alias of aliases) {
    if (allowed.has(alias.entityId) && !!inputKey && inputKey === normalizeImportOwnerName(alias.alias)) ids.add(alias.entityId);
  }
  if (ids.size === 1) {
    const entity = owners.find(owner => ids.has(owner.id))!;
    return { entity, candidates: [entity], needsReview: false };
  }
  const candidates = ids.size
    ? owners.filter(owner => ids.has(owner.id))
    : suggestImportNames(importOwnerDisplayName(input), owners, owner => importOwnerDisplayName(owner.name)).map(match => match.record);
  return { entity: null, candidates, needsReview: true };
}
