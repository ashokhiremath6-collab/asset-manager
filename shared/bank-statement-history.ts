export type BankHistoryTransaction = {
  sequence: number; date: string; description: string; reference: string;
  debit: string; credit: string; balance: string;
};
export type BankStatementHistory = {
  version: 1; accountNumber: string; accountHolder: string; accountType: string | null; currency: string;
  bankName?: string; coverageBasis?: "LISTED_TRANSACTIONS";
  crn?: string; branch?: string;
  startDate: string; endDate: string; completeThrough: string;
  openingBalance: string; closingBalance: string; transactions: BankHistoryTransaction[];
  reportWarnings?: string[];
  discrepancyReview?: { status: "confirmed_with_warnings"; actorId: string; confirmedAt: string; fingerprint: string };
  /** Server-authored audit metadata; the extracted financial evidence stays intact. */
  pdfRetention?: {
    policyVersion: 1; replacementStatementId: string; removedAt: string; removedBy: string;
    reason: "verified-full-coverage";
  };
};
export const bankCents = (value: string): bigint => {
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Invalid exact cash amount");
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) * (value.startsWith("-") ? -1n : 1n);
};
export const bankDecimal = (value: bigint) =>
  `${value < 0n ? "-" : ""}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, "0")}`;
export function validBankDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}
export function nextBankDate(value: string, days = 1): string {
  return new Date(Date.parse(value) + days * 86400000).toISOString().slice(0, 10);
}
export const bankTransactionKey = (row: BankHistoryTransaction) => [
  row.date, row.reference.replace(/\s/g, "").toUpperCase(),
  row.description.replace(/\s/g, "").toUpperCase(), row.debit, row.credit, row.balance,
].join("|");
const bankTransactionIdentity = (row: BankHistoryTransaction) => [
  row.date, row.reference.replace(/\s/g, "").toUpperCase(),
  row.description.replace(/\s/g, "").toUpperCase(), row.debit, row.credit,
].join("|");

export function statementBalanceAt(statement: BankStatementHistory, date: string): string | null {
  if (date < statement.startDate || date > statement.completeThrough) return null;
  return statement.transactions.filter(row => row.date <= date).at(-1)?.balance ?? statement.openingBalance;
}

/** Refuse conflicting overlapping evidence; never choose one statement silently. */
export function mergeBankHistory(statements: BankStatementHistory[]) {
  for (const statement of statements) {
    const ownKeys = new Set<string>();
    for (const row of statement.transactions) {
      const key = bankTransactionKey(row);
      if (ownKeys.has(key)) throw new Error("Repeated indistinguishable transaction in a statement. Manual review is required.");
      ownKeys.add(key);
    }
    for (const other of statements) {
      if (other === statement) continue;
      if (other.accountNumber !== statement.accountNumber || other.currency !== statement.currency) {
        throw new Error("Statements have different account identities");
      }
      // A later export may extend an incomplete final day. Its rows must
      // contain the earlier evidence, not silently replace different trades.
      if (statement.completeThrough < statement.endDate
        && statement.endDate >= other.startDate && statement.endDate <= other.endDate) {
        const partial = statement.transactions.filter(row => row.date === statement.endDate);
        const candidate = other.transactions.filter(row => row.date === statement.endDate);
        const contains = (large: BankHistoryTransaction[], small: BankHistoryTransaction[]) => {
          const counts = new Map<string, number>();
          for (const row of large) { const key = bankTransactionIdentity(row); counts.set(key, (counts.get(key) || 0) + 1); }
          for (const row of small) {
            const key = bankTransactionIdentity(row), count = counts.get(key) || 0;
            if (!count) return false;
            counts.set(key, count - 1);
          }
          return true;
        };
        if (!contains(candidate, partial)
          && (other.completeThrough >= statement.endDate || !contains(partial, candidate))) {
          throw new Error("Incomplete-day statement records disagree with later evidence. Review the source statements.");
        }
        if (partial.length && candidate.length) {
          const opening = (row: BankHistoryTransaction) => bankCents(row.balance) + bankCents(row.debit) - bankCents(row.credit);
          if (opening(partial[0]) !== opening(candidate[0])) throw new Error("Incomplete-day opening balances disagree.");
        }
      }
      const priorClose = statementBalanceAt(statement, statement.completeThrough);
      if (other.startDate === nextBankDate(statement.completeThrough) && priorClose !== null
        && bankCents(priorClose) !== bankCents(other.openingBalance)) {
        throw new Error("Consecutive statements disagree on the closing and next opening balance. Review the source statements.");
      }
      const start = [statement.startDate, other.startDate].sort().at(-1)!;
      const end = [statement.completeThrough, other.completeThrough].sort()[0];
      if (start > end) continue;
      const keys = (s: BankStatementHistory) => s.transactions
        .filter(row => row.date >= start && row.date <= end).map(bankTransactionIdentity).sort();
      const dates = new Set([start, end, ...statement.transactions.filter(row => row.date >= start && row.date <= end).map(row => row.date)]);
      if (JSON.stringify(keys(statement)) !== JSON.stringify(keys(other))
        || [...dates].some(date => statementBalanceAt(statement, date) !== statementBalanceAt(other, date))) {
        throw new Error("Overlapping statements disagree. Nothing was saved; review the source statements.");
      }
    }
  }
  // Kotak's formats can reorder same-day entries and their intermediate balances.
  // Match the full economic row multisets (including multiplicity) and each day's
  // closing balance above. Then choose ONE original statement's complete day:
  // never combine the order/running balances of two different source statements.
  const selectedDays = new Map<string, { rows: BankHistoryTransaction[]; complete: boolean }>();
  for (const statement of [...statements].sort((a, b) => b.completeThrough.localeCompare(a.completeThrough)
    || b.endDate.localeCompare(a.endDate) || b.startDate.localeCompare(a.startDate))) {
    const days = new Map<string, BankHistoryTransaction[]>();
    for (const row of statement.transactions) {
      days.set(row.date, [...(days.get(row.date) || []), row]);
    }
    for (const [date, rows] of days) {
      const previous = selectedDays.get(date), complete = date <= statement.completeThrough;
      if (!previous || (!previous.complete && (complete || rows.length > previous.rows.length))) {
        selectedDays.set(date, { rows, complete });
      }
    }
  }
  const result = [...selectedDays.values()].flatMap(day => day.rows);
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export function compareBankHistory(statements: BankStatementHistory[], from: string, to: string) {
  if (!validBankDate(from) || !validBankDate(to) || from > to) throw new Error("Choose valid dates in chronological order.");
  const rows = mergeBankHistory(statements);
  if (statements.some(s => s.reportWarnings?.length && s.startDate <= to && s.endDate >= from)) {
    return { available: false as const, reason: "Reviewed statement discrepancies remain in the source evidence; a reconciled movement calculation is unavailable." };
  }
  let coveredUntil = nextBankDate(from, -1);
  for (const s of [...statements].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    if (s.completeThrough < from) continue;
    if (s.startDate > nextBankDate(coveredUntil)) break;
    if (s.completeThrough > coveredUntil) coveredUntil = s.completeThrough;
  }
  const opening = statements.map(s => statementBalanceAt(s, from)).find(v => v !== null);
  const closing = statements.map(s => statementBalanceAt(s, to)).find(v => v !== null);
  if (coveredUntil < to || opening == null || closing == null) {
    return { available: false as const, reason: "Complete statement coverage is missing for these dates. No balances or flows have been guessed." };
  }
  const period = rows.filter(row => row.date > from && row.date <= to);
  const debits = period.reduce((sum, row) => sum + bankCents(row.debit), 0n);
  const credits = period.reduce((sum, row) => sum + bankCents(row.credit), 0n);
  if (bankCents(opening) + credits - debits !== bankCents(closing)) {
    return { available: false as const, reason: "The statements do not reconcile across the selected dates." };
  }
  return { available: true as const, opening, closing, credits: bankDecimal(credits),
    debits: bankDecimal(debits), change: bankDecimal(bankCents(closing) - bankCents(opening)),
    transactionCount: period.length };
}