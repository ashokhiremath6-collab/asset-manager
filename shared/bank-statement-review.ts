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
  // Older saved Kotak labels can include both the legal suffix and the
  // account type, e.g. "Kotak Bank Ltd.-Savings". Match only known Kotak
  // forms; an account number can occur at another bank too.
  const kotakLabel = /^(?:KOTAKBANK|KOTAKMAHINDRABANK)(?:LTD|LIMITED)?(?:(?:SAVINGS|CURRENT)(?:ACCOUNT)?)?$/;
  return kotakLabel.test(actual) && kotakLabel.test(expected);
}

/** A changed bank heading is reviewable, not an automatic bank/account merge. */
export function bankLabelHasSupportingIdentity(input: {
  reviewedBankName?: string | null; savedBankName?: string | null;
  reviewedAccountNumber?: string | null; savedAccountNumber?: string | null;
  reviewedOwnerId?: string | null; savedOwnerId?: string | null;
  reviewedCurrency?: string | null; savedCurrency?: string | null;
}): boolean {
  const account = compact(input.reviewedAccountNumber);
  const bankWords = (value?: string | null) => (value || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ")
    .split(" ").filter(word => word && !["BANK", "LTD", "LIMITED", "INDIA", "PRIVATE", "PVT",
      "SAVINGS", "CURRENT", "ACCOUNT", "THE", "OF"].includes(word));
  const savedWords = new Set(bankWords(input.savedBankName));
  const relatedHeading = bankWords(input.reviewedBankName).some(word => savedWords.has(word));
  return relatedHeading && !!account && !maskedBankIdentifierSuffix(account) &&
    account === compact(input.savedAccountNumber) &&
    !!input.reviewedOwnerId && input.reviewedOwnerId === input.savedOwnerId &&
    !!compact(input.reviewedCurrency) && compact(input.reviewedCurrency) === compact(input.savedCurrency);
}
