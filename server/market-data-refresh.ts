/**
 * Durable, provider-independent state used by the market-data worker.
 *
 * The quote cache is deliberately a single global feed.  These helpers do not
 * know anything about tenants or holdings; callers provide the approved feed
 * symbols and the provider's actual observation dates.
 */

export const MARKET_REFRESH_COOLDOWN_MS = 15 * 60_000;
/** The lease is intentionally shorter than the overall worker budget. */
export const MARKET_REFRESH_LEASE_MS = 30_000;
export const MARKET_REFRESH_OVERALL_BUDGET_MS = 90_000;

export type RefreshWorkerStatus = "idle" | "in_progress" | "abandoned";

export interface RefreshWorkerMetadata {
  status?: RefreshWorkerStatus;
  runId?: string | null;
  startedAt?: string | null;
  heartbeatAt?: string | null;
  completedAt?: string | null;
  abandonedAt?: string | null;
}

export interface RefreshLeaseMetadata {
  ownerToken: string;
  expiresAt: string;
  generation?: number;
}

export function leaseIsActive(
  lease: RefreshLeaseMetadata | null | undefined,
  now = new Date(),
): boolean {
  if (!lease?.ownerToken || !lease.expiresAt) return false;
  const expiresAt = Date.parse(lease.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now.getTime();
}

export function leaseCanWrite(
  lease: RefreshLeaseMetadata | null | undefined,
  ownerToken: string,
  now = new Date(),
): boolean {
  return leaseIsActive(lease, now) && lease?.ownerToken === ownerToken;
}

export function nextLeaseExpiry(
  now: Date,
  deadline: Date,
  leaseMs = MARKET_REFRESH_LEASE_MS,
): string {
  return new Date(Math.min(now.getTime() + leaseMs, deadline.getTime())).toISOString();
}

/**
 * Yahoo labels London pence as GBp (lower-case p) or GBX. Preserve that raw
 * spelling before upper-casing: GBP is pounds while GBp/GBX are pence.
 */
export function normalizeYahooCurrency(
  price: number,
  rawCurrency: unknown,
): { price: number; currency: string | null } {
  if (typeof rawCurrency !== "string" || !rawCurrency.trim()) {
    return { price, currency: null };
  }
  const raw = rawCurrency.trim();
  const upper = raw.toUpperCase();
  const pence = raw === "GBp" || upper === "GBX";
  return {
    price: pence ? price / 100 : price,
    currency: pence ? "GBP" : upper,
  };
}

export function isUnverifiedLegacyLondonGbp(
  symbol: string,
  currency: unknown,
  resolverVersion: number,
  fixedRevision: number,
): boolean {
  return /\.L$/i.test(symbol)
    && String(currency || "").toUpperCase() === "GBP"
    && (!Number.isFinite(resolverVersion) || resolverVersion < fixedRevision);
}

export function refreshWorkerStatus(
  worker: RefreshWorkerMetadata | null | undefined,
  now = new Date(),
): RefreshWorkerStatus {
  if (!worker || worker.status === "idle" || !worker.status) return "idle";
  if (worker.status === "abandoned") return "abandoned";
  const heartbeat = worker.heartbeatAt ? Date.parse(worker.heartbeatAt) : NaN;
  if (Number.isFinite(heartbeat) && now.getTime() - heartbeat <= MARKET_REFRESH_LEASE_MS) {
    return "in_progress";
  }
  // A process can disappear without writing a final state.  Treat a stale
  // heartbeat as abandoned, rather than letting a stale "in progress" marker
  // suppress all future work forever.
  return "abandoned";
}

export function refreshCooldownRemaining(
  lastAttemptAt: string | null | undefined,
  now = new Date(),
): number {
  const attempted = lastAttemptAt ? Date.parse(lastAttemptAt) : NaN;
  if (!Number.isFinite(attempted)) return 0;
  return Math.max(0, MARKET_REFRESH_COOLDOWN_MS - (now.getTime() - attempted));
}

/**
 * Order a provider refinement fairly.  Missing/unattempted symbols are first;
 * among equally-aged symbols the persisted cursor rotates the tie-breaker.
 * This prevents a fixed prefix of the approved feed from consuming a bounded
 * provider budget on every cold start.
 */
export function orderRefreshSymbols(
  symbols: string[],
  attemptedAtBySymbol: Record<string, string | null | undefined> = {},
  cursor = 0,
): string[] {
  const unique = Array.from(new Set(symbols.filter(Boolean)));
  if (unique.length < 2) return unique;
  const offset = ((Math.trunc(cursor) % unique.length) + unique.length) % unique.length;
  const originalIndex = new Map(unique.map((symbol, index) => [symbol, index]));
  const attemptedTime = (symbol: string): number => {
    const value = attemptedAtBySymbol[symbol];
    const parsed = value ? Date.parse(value) : NaN;
    // No attempt is older than an actual attempt.  This is what lets a
    // previously skipped position (for example position 40) get its turn.
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
  };
  const rotatedIndex = (symbol: string): number => {
    const index = originalIndex.get(symbol) || 0;
    return (index - offset + unique.length) % unique.length;
  };
  return unique.sort((left, right) => {
    const leftTime = attemptedTime(left);
    const rightTime = attemptedTime(right);
    if (leftTime !== rightTime) {
      if (leftTime === Number.NEGATIVE_INFINITY) return -1;
      if (rightTime === Number.NEGATIVE_INFINITY) return 1;
      return leftTime - rightTime;
    }
    return rotatedIndex(left) - rotatedIndex(right);
  });
}

export function advanceRefreshCursor(
  cursor: number,
  attemptedSymbols: number,
  totalSymbols: number,
): number {
  if (!totalSymbols) return 0;
  const next = Math.trunc(cursor) + Math.max(0, Math.trunc(attemptedSymbols));
  return ((next % totalSymbols) + totalSymbols) % totalSymbols;
}

export interface DatedFeedProgress {
  expected: number;
  observed: number;
  current: number;
  missing: number;
  stale: number;
  latestDate: string | null;
  expectedDate: string | null;
}

/**
 * Build truthful progress from observation dates.  Count fields must never be
 * treated as completion: a provider can return a full-sized feed with stale
 * dates, or a partial feed containing today's date.
 */
export function datedFeedProgress<T>(
  values: Record<string, T | undefined>,
  expectedSymbols: string[],
  dateOf: (value: T | undefined, symbol: string) => string | null,
  expectedDateOf: (symbol: string) => string,
  currentOf?: (value: T | undefined, symbol: string, expectedDate: string) => boolean,
): DatedFeedProgress {
  const symbols = Array.from(new Set(expectedSymbols.filter(Boolean)));
  const dates = symbols.map((symbol) => dateOf(values[symbol], symbol));
  const expectedDates = symbols.map(expectedDateOf);
  const current = dates.reduce((count, date, index) =>
    count + (date && (currentOf
      ? currentOf(values[symbols[index]], symbols[index], expectedDates[index])
      : date >= expectedDates[index]) ? 1 : 0), 0);
  const observed = dates.filter((date): date is string => !!date).length;
  const missing = dates.filter((date) => !date).length;
  const latestDate = dates.filter((date): date is string => !!date)
    .sort()
    .at(-1) || null;
  return {
    expected: symbols.length,
    observed,
    current,
    missing,
    stale: Math.max(0, symbols.length - current - missing),
    latestDate,
    expectedDate: expectedDates.sort().at(-1) || null,
  };
}