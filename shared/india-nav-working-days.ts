/**
 * Indian equity-fund NAV working-day calendar.
 * Official sources (checked 2026-09-15):
 * https://nsearchives.nseindia.com/content/circulars/NMF65765.pdf (2025)
 * https://www.nseindia.com/resources/exchange-communication-holidays (2026,
 * including the additional Maharashtra election holiday on January 15).
 * Special exchange-only weekend sessions do not override the NAV weekend rule.
 * Keep the coverage explicit; never guess holidays for an unpublished year.
 */
const holidaysByYear: Record<string, ReadonlySet<string>> = {
  "2025": new Set([
    "2025-02-26", "2025-03-14", "2025-03-31", "2025-04-10",
    "2025-04-14", "2025-04-18", "2025-05-01", "2025-08-15",
    "2025-08-27", "2025-10-02", "2025-10-21", "2025-10-22",
    "2025-11-05", "2025-12-25",
  ]),
  "2026": new Set([
    "2026-01-15", "2026-01-26", "2026-03-03", "2026-03-26",
    "2026-03-31", "2026-04-03", "2026-04-14", "2026-05-01",
    "2026-05-28", "2026-06-26", "2026-09-14", "2026-10-02",
    "2026-10-20", "2026-11-10", "2026-11-24", "2026-12-25",
  ]),
};

/** Working days after the NAV date through today; 2 means outside the limit. */
export function navWorkingDayAge(navDate: string, today: string): number | null {
  let age = 0;
  for (let cursor = Date.parse(`${today}T00:00:00Z`);
    cursor > Date.parse(`${navDate}T00:00:00Z`); cursor -= 86_400_000) {
    const date = new Date(cursor);
    const iso = date.toISOString().slice(0, 10);
    const holidays = holidaysByYear[iso.slice(0, 4)];
    if (!holidays) return null;
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !holidays.has(iso)) age++;
    if (age > 1) return age;
  }
  return age;
}