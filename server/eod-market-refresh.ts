import { expectedQuoteDate } from "./daily-quote";
import {
  MARKET_REFRESH_COOLDOWN_MS,
  MARKET_REFRESH_OVERALL_BUDGET_MS,
  MARKET_REFRESH_LEASE_MS,
  refreshCooldownRemaining,
  refreshWorkerStatus,
  type RefreshWorkerMetadata,
} from "./market-data-refresh";
const MARKET_TIME_ZONE = "Asia/Kolkata";
const REFRESH_HOUR = 16;
const REFRESH_MINUTE = 15;

export interface MarketClock {
  dateKey: string;
  weekday: string;
  minutesAfterMidnight: number;
}

export function getMarketClock(now: Date): MarketClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: MARKET_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value || "";
  const hour = Number(value("hour"));
  const minute = Number(value("minute"));
  return {
    dateKey: `${value("year")}-${value("month")}-${value("day")}`,
    weekday: value("weekday"),
    minutesAfterMidnight: hour * 60 + minute,
  };
}

export function shouldRunEndOfDayRefresh(now: Date, lastRefreshDate: string | null): boolean {
  const clock = getMarketClock(now);
  if (clock.weekday === "Sat" || clock.weekday === "Sun") return false;
  if (clock.minutesAfterMidnight < REFRESH_HOUR * 60 + REFRESH_MINUTE) return false;
  return lastRefreshDate !== clock.dateKey;
}

export function shouldRunQuoteRefresh(
  now: Date,
  lastRefreshDate: string | null,
  resolverUpgradePending: boolean,
  state?: {
    completedDate: string | null;
    lastAttemptAt: string | null;
    worker?: RefreshWorkerMetadata | null;
    quotesCurrent?: boolean;
  },
): boolean {
  if (state) {
    // A live worker heartbeat is an active lease, not an abandoned attempt.
    // Once its heartbeat expires, the cooldown still bounds recovery retries.
    if (refreshWorkerStatus(state.worker, now) === "in_progress") return false;
    const attemptAt = state.lastAttemptAt || state.worker?.startedAt || null;
    if (refreshCooldownRemaining(attemptAt, now) > 0) return false;
    return resolverUpgradePending || state.quotesCurrent === false
      || state.completedDate !== expectedQuoteDate("NSE.NS", now);
  }
  return resolverUpgradePending || shouldRunEndOfDayRefresh(now, lastRefreshDate);
}

export { MARKET_REFRESH_COOLDOWN_MS, MARKET_REFRESH_LEASE_MS, MARKET_REFRESH_OVERALL_BUDGET_MS };

/**
 * AMFI publishes progressively, including late-evening/overnight updates.
 * A successful download (or one scheme dated today) must not stop polling.
 * Reuse the durable worker lease and cooldown, but not quote completion.
 */
export function shouldRunNavRefresh(
  now: Date,
  state: { lastAttemptAt: string | null; worker?: RefreshWorkerMetadata | null },
): boolean {
  return shouldRunQuoteRefresh(now, null, true, { ...state, completedDate: null });
}

export function startEndOfDayScheduler(
  tick: () => Promise<void>,
  intervalMs = 60_000,
): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (error: any) {
      console.error("[eod-market-data] Scheduled refresh failed:", error?.message || error);
    } finally {
      running = false;
    }
  };

  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}