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

export type BankBoundaryEvidence<T extends BankBalanceRecord> = {
  balance: T | null;
  ageDays: number | null;
  status: "fresh" | "stale" | "missing";
};

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) ? time : null;
}

export type BankParseSessionBinding = {
  tenantId: string;
  userId: string;
  expiresAt: number;
};

function normalizedIdentifier(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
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

/** Selects the newest append-only balance that existed on or before a boundary. */
export function bankBalancesOnOrBefore<T extends BankBalanceRecord>(
  balances: T[],
  boundary: string,
): Map<string, T> {
  return latestBankBalancesByAccount(
    balances.filter((balance) => balance.balanceDate <= boundary),
  );
}

/**
 * Evaluates explicit dated evidence at a reconciliation boundary. Current
 * account values and account insertion/update timestamps are intentionally not
 * inputs: an old balance remains old even if its row was inserted recently.
 */
export function bankBoundaryEvidence<T extends BankBalanceRecord>(
  balances: T[],
  accountId: string,
  boundary: string,
  freshnessDays = 7,
): BankBoundaryEvidence<T> {
  const boundaryDay = isoDay(boundary);
  if (boundaryDay == null || !Number.isInteger(freshnessDays) || freshnessDays < 0) {
    throw new Error("Bank evidence requires a valid boundary and freshness window");
  }
  const balance = bankBalancesOnOrBefore(
    balances.filter((row) => row.accountId === accountId),
    boundary,
  ).get(accountId) || null;
  if (!balance) return { balance: null, ageDays: null, status: "missing" };
  const balanceDay = isoDay(balance.balanceDate);
  if (balanceDay == null) return { balance: null, ageDays: null, status: "missing" };
  const ageDays = Math.floor((boundaryDay - balanceDay) / DAY_MS);
  return {
    balance,
    ageDays,
    status: ageDays <= freshnessDays ? "fresh" : "stale",
  };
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