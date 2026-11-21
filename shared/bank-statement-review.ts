const compact = (value?: string | null) => (value ?? "").replace(/[\s-]+/g, "").toUpperCase();

/** Only explicit masking characters followed by a visible suffix qualify. */
export function maskedBankIdentifierSuffix(value?: string | null): string | null {
  return /^[X*•●…]+(\d{3,})$/u.exec(compact(value))?.[1] ?? null;
}

export function reviewedBankIdentifierMatches(reviewed?: string | null, saved?: string | null): boolean {
  const actual = compact(reviewed);
  const expected = compact(saved);
  if (!actual || !expected || actual === expected) return true;
  const suffix = maskedBankIdentifierSuffix(actual);
  // This is only a consistency check after explicit destination selection.
  // A suffix must never auto-select an account or substitute for a full number.
  return !!suffix && !maskedBankIdentifierSuffix(expected) && expected.endsWith(suffix);
}

export function reviewedBankLabelMatches(reviewed: string | null, saved: string): boolean {
  const actual = compact(reviewed).replace(/\./g, "");
  const expected = compact(saved).replace(/\./g, "");
  if (!actual || actual === expected) return true;
  const kotakAliases = ["KOTAKBANK", "KOTAKMAHINDRABANK", "KOTAKMAHINDRABANKLTD", "KOTAKMAHINDRABANKLIMITED"];
  return kotakAliases.includes(actual) && kotakAliases.includes(expected);
}
