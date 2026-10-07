export type IiflStatementPosition = {
  id: string; name: string; entityName?: string | null; source?: string | null;
  quantity?: number | null; currentValue?: number | null; purchaseValue?: number | null;
  updatedAt?: unknown; correction?: unknown;
};

export const IIFL_BROKER_CASH_TARGET = "__IIFL_BROKER_CASH__";
export const IIFL_NEW_CASH_REVIEW_KEY = "NEW_IIFL_BROKER_CASH";
export function isIiflBrokerCash(name: string): boolean {
  return name.trim().replace(/\s+/g, " ").toLowerCase() === "broker cash";
}

/** Formatting equivalence is a review suggestion, not proof of security identity. */
export function iiflStatementNameKey(name: string): string {
  return name.replace(/\(AIF\s+CATEGORY[^)]*\)/gi, "")
    .replace(/-\s*\d{1,2}-[A-Z]{3}-\d{4}\s*$/i, "")
    .replace(/[^a-z0-9]/gi, "").toUpperCase();
}

export function iiflStatementReviewKey(row: IiflStatementPosition): string {
  const time = row.updatedAt == null ? null : row.updatedAt instanceof Date
    ? row.updatedAt.toISOString() : new Date(String(row.updatedAt)).toISOString();
  return JSON.stringify([row.id, row.name, row.entityName ?? null, time, row.correction ?? null]);
}

export function iiflStatementOwnerKey(owner: string | null | undefined): string {
  return (owner ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function suggestIiflStatementTarget(
  rows: IiflStatementPosition[], name: string, owner: string | null,
): string {
  if (isIiflBrokerCash(name)) {
    const cash = rows.filter(row => isIiflBrokerCash(row.name) &&
      iiflStatementOwnerKey(row.entityName) === iiflStatementOwnerKey(owner));
    return cash.length === 1 ? cash[0].id : cash.length === 0 ? IIFL_BROKER_CASH_TARGET : "";
  }
  const originals = rows.filter(row => row.source !== "IIFL Statement" &&
    iiflStatementOwnerKey(row.entityName) === iiflStatementOwnerKey(owner));
  const exact = originals.filter(row => iiflStatementNameKey(row.name) === iiflStatementNameKey(name));
  if (exact.length === 1) return exact[0].id;
  // A bank label is only a suggestion; the confirmation explicitly reviews this link.
  const banks = originals.filter(row => /\bbank\b/i.test(row.name));
  return /\bbank\b/i.test(name) && banks.length === 1 ? banks[0].id : "";
}
