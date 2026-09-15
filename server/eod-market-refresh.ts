import { expectedQuoteDate } from "./daily-quote";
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
  state?: { completedDate: string | null; lastAttemptAt: string | null },
): boolean {
  if (state) {
    const lastAttempt = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : NaN;
    // Shared durable cooldown also covers crashes after claiming an attempt.
    if (Number.isFinite(lastAttempt) && now.getTime() - lastAttempt < 15 * 60_000) return false;
    return resolverUpgradePending || state.completedDate !== expectedQuoteDate("NSE.NS", now);
  }
  return resolverUpgradePending || shouldRunEndOfDayRefresh(now, lastRefreshDate);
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