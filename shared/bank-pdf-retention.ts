import { bankCents, mergeBankHistory, statementBalanceAt, validBankDate, type BankStatementHistory } from "./bank-statement-history";

const identity = (value: string | null | undefined) => (value || "").replace(/\s+/g, "").toUpperCase();

/** Incomplete final days must never qualify for irreversible PDF removal. */
function completeAndReconciled(h: BankStatementHistory): boolean {
  try {
    if (h.reportWarnings?.length) return false;
    if (![h.startDate, h.endDate, h.completeThrough].every(validBankDate)
      || h.startDate > h.endDate || h.completeThrough !== h.endDate
      || !h.accountNumber || !h.currency || !h.accountHolder) return false;
    let balance = bankCents(h.openingBalance), date = h.startDate;
    for (const row of h.transactions) {
      if (!validBankDate(row.date) || row.date < date || row.date > h.endDate) return false;
      const debit = bankCents(row.debit), credit = bankCents(row.credit);
      if (debit < 0n || credit < 0n) return false;
      balance += credit - debit;
      if (balance !== bankCents(row.balance)) return false;
      date = row.date;
    }
    return balance === bankCents(h.closingBalance);
  } catch { return false; }
}

/** One retained original must cover the entire old source; never stitch partial PDFs. */
export function bankPdfFullyCovered(old: BankStatementHistory, replacement: BankStatementHistory): boolean {
  // A transaction-list export has no printed statement period. Its inferred
  // first/last dates must never authorize irreversible PDF removal.
  if (old.coverageBasis === "LISTED_TRANSACTIONS" || replacement.coverageBasis === "LISTED_TRANSACTIONS") return false;
  if (!completeAndReconciled(old) || !completeAndReconciled(replacement)
    || old.accountNumber !== replacement.accountNumber || old.currency !== replacement.currency
    || identity(old.accountHolder) !== identity(replacement.accountHolder)
    || (old.crn && identity(old.crn) !== identity(replacement.crn))
    || (old.accountType && identity(old.accountType) !== identity(replacement.accountType))
    || replacement.startDate > old.startDate || replacement.endDate < old.endDate) return false;
  try {
    const opening = replacement.transactions.filter(row => row.date < old.startDate).at(-1)?.balance ?? replacement.openingBalance;
    if (bankCents(opening) !== bankCents(old.openingBalance)
      || statementBalanceAt(replacement, old.endDate) !== old.closingBalance) return false;
    // Includes reference/narration/amount multiplicity and all overlapping daily
    // closes; differing intraday order is permitted only when economics agree.
    mergeBankHistory([old, replacement]);
    return true;
  } catch { return false; }
}

export type BankPdfSource = {
  id: string; history: BankStatementHistory | null; hasFile: boolean;
};
/** Resolve repeated replacements without rewriting the original removal receipt. */
export function retainedBankPdfReplacement(source: BankPdfSource, sources: BankPdfSource[]): string | null {
  const byId = new Map(sources.map(row => [row.id, row]));
  const seen = new Set([source.id]);
  let id = source.history?.pdfRetention?.replacementStatementId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const next = byId.get(id);
    if (!next) return null;
    if (next.hasFile) return next.id;
    id = next.history?.pdfRetention?.replacementStatementId;
  }
  return null;
}