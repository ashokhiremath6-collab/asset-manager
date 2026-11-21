import { maskedBankIdentifierSuffix } from "@shared/bank-statement-review";

export type BankAccountIdentity = {
  id: string;
  accountNumber: string | null;
  crn: string | null;
};

export type BankBalanceRecord = {
  accountId: string;
  balanceDate: string;
  createdAt?: Date | string | null;
  latestBalance?: number | string;
  source?: string;
};

export type BankParseSessionBinding = {
  tenantId: string;
  userId: string;
  expiresAt: number;
};

export type BankCashValueRow = {
  currency?: string | null;
  latestBalance?: number | string | null;
};

export function convertBankCashRowsToInr<T extends BankCashValueRow>(
  rows: T[],
  ratesToInr: ReadonlyMap<string, number>,
): {
  rows: Array<T & { currentValue: number }>;
  excludedCurrencies: string[];
} {
  const converted: Array<T & { currentValue: number }> = [];
  const excluded = new Set<string>();
  for (const row of rows) {
    if (row.latestBalance === null || row.latestBalance === undefined) continue;
    const balance = Number(row.latestBalance);
    if (!Number.isFinite(balance)) continue;
    const currency = String(row.currency || "INR").trim().toUpperCase();
    const rate = currency === "INR" ? 1 : ratesToInr.get(currency);
    if (!rate || !Number.isFinite(rate) || rate <= 0) {
      excluded.add(currency);
      continue;
    }
    converted.push({ ...row, currentValue: balance * rate });
  }
  return { rows: converted, excludedCurrencies: Array.from(excluded).sort() };
}

function normalizedIdentifier(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized && !maskedBankIdentifierSuffix(normalized) ? normalized : null;
}

/**
 * Returns an account only when the reviewed account number or CRN has one
 * unambiguous exact match. Display names are intentionally not considered.
 */
export function findExactBankAccountCandidate<T extends BankAccountIdentity>(
  accounts: T[],
  accountNumber: string | null | undefined,
  crn: string | null | undefined,
): T | null {
  const reviewedAccountNumber = normalizedIdentifier(accountNumber);
  const reviewedCrn = normalizedIdentifier(crn);
  if (!reviewedAccountNumber && !reviewedCrn) return null;

  const matches = accounts.filter((account) => {
    const storedAccountNumber = normalizedIdentifier(account.accountNumber);
    const storedCrn = normalizedIdentifier(account.crn);
    return Boolean(
      (reviewedAccountNumber && storedAccountNumber === reviewedAccountNumber)
      || (reviewedCrn && storedCrn === reviewedCrn),
    );
  });

  return matches.length === 1 ? matches[0] : null;
}

function createdAtTime(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

/**
 * Picks the newest dated balance for each account. A later insertion wins when
 * two snapshots share a balance date, so manual corrections remain append-only.
 */
export function latestBankBalancesByAccount<T extends BankBalanceRecord>(
  balances: T[],
): Map<string, T> {
  const latest = new Map<string, T>();
  for (const balance of balances) {
    const current = latest.get(balance.accountId);
    if (
      !current
      || balance.balanceDate > current.balanceDate
      || (
        balance.balanceDate === current.balanceDate
        && createdAtTime(balance.createdAt) > createdAtTime(current.createdAt)
      )
    ) {
      latest.set(balance.accountId, balance);
    }
  }
  return latest;
}

export function bankParseSessionBelongsTo<T extends BankParseSessionBinding>(
  session: T | null | undefined,
  tenantId: string,
  userId: string,
  now = Date.now(),
): session is T {
  return Boolean(
    session
    && session.expiresAt > now
    && session.tenantId === tenantId
    && session.userId === userId,
  );
}