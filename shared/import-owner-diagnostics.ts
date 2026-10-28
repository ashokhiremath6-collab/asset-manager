import { importNameSimilarity, importOwnerDisplayName, normalizeImportOwnerName, type ImportAlias } from "./import-name-matching";

export type OwnerUsage = {
  id: string; name: string; savedStockRows: number; tradeRows: number; ownedPortfolios: number;
};
export type OwnerDiagnostic = {
  kind: "name_variant" | "shared_identifier" | "alias_conflict";
  reason: string; owners: OwnerUsage[]; brokerNames: string[];
};
type DiagnosticOwner = OwnerUsage & { panNumber?: string | null };
const legalKind = (name: string) => {
  const kind = name.toLowerCase().match(/\b(huf|trust|foundation|llp|ltd|limited|pvt|private|company)\b/)?.[1];
  return kind && ["ltd", "limited", "pvt", "private", "company"].includes(kind) ? "company" : kind || "person";
};
const taxIdentifier = (value: unknown) => {
  const normalized = String(value || "").trim().toUpperCase();
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(normalized) ? normalized : "";
};

/** Suggestions only. Never return PANs or a merge decision to the browser. */
export function diagnoseImportOwners(owners: DiagnosticOwner[], aliases: ImportAlias[]): OwnerDiagnostic[] {
  const result: OwnerDiagnostic[] = [];
  for (let a = 0; a < owners.length; a++) for (let b = a + 1; b < owners.length; b++) {
    const left = owners[a], right = owners[b];
    const lpan = taxIdentifier(left.panNumber), rpan = taxIdentifier(right.panNumber);
    if (lpan && rpan && lpan !== rpan) continue;
    const sameIdentifier = !!lpan && lpan === rpan;
    if (!sameIdentifier && (legalKind(left.name) !== legalKind(right.name) ||
        importNameSimilarity(importOwnerDisplayName(left.name), importOwnerDisplayName(right.name)) < 0.8)) continue;
    const safe = ({ panNumber: _pan, ...owner }: DiagnosticOwner): OwnerUsage => owner;
    result.push({
      kind: sameIdentifier ? "shared_identifier" : "name_variant",
      reason: sameIdentifier ? "The profiles have the same saved tax identifier. Review their ownership before any merge."
        : "These names may be short and expanded forms of one investor. Names alone do not establish identity.",
      owners: [safe(left), safe(right)], brokerNames: [],
    });
  }
  const names = new Map<string, { display: string; ids: Set<string> }>();
  for (const entry of [...owners.map(owner => ({ entityId: owner.id, alias: owner.name })), ...aliases]) {
    if (!owners.some(owner => owner.id === entry.entityId)) continue;
    const key = normalizeImportOwnerName(entry.alias);
    if (!key) continue;
    const group = names.get(key) || { display: entry.alias, ids: new Set<string>() };
    group.ids.add(entry.entityId); names.set(key, group);
  }
  for (const group of names.values()) {
    if (group.ids.size < 2) continue;
    result.push({ kind: "alias_conflict",
      reason: "This name points to more than one profile. Imports will request review rather than choose one.",
      owners: owners.filter(owner => group.ids.has(owner.id)).map(({ panNumber: _pan, ...owner }) => owner),
      brokerNames: [group.display] });
  }
  return result;
}
