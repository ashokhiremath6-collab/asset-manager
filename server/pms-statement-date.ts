import { assetDateToIso } from "@shared/asset-date";

/**
 * User-approved PMS reporting convention, applied at read time only.
 * Month-end dates already identify the period; mid-month report dates identify
 * the preceding month-end. Never apply this to cash flows or interim top-ups.
 */
export function pmsStatementValuationDate(
  snapshot: { asOfDate?: string | null; sourceName?: string | null },
  fundName?: string,
) {
  const sourceDate = assetDateToIso(snapshot.asOfDate);
  const unchanged = { date: sourceDate, sourceDate, assumption: null as string | null };
  if (!sourceDate || fundName === undefined ||
      !["PMS Statement", "Wealth Register Report"].includes(snapshot.sourceName || "")) return unchanged;
  const name = fundName.trim().toLowerCase().replace(/\s+/g, " ");
  // Explicitly approved one-report exception; do not extend to future uploads.
  if (name === "clearview capital pms" && sourceDate === "2026-08-26") {
    return { date: "2026-08-31", sourceDate,
      assumption: "Clearview's 26 August reported value is assumed unchanged at 31 August 2026, as instructed." };
  }
  const [year, month, day] = sourceDate.split("-").map(Number);
  if (day === new Date(Date.UTC(year, month, 0)).getUTCDate()) return unchanged;
  const date = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  return { date, sourceDate,
    assumption: `Report dated ${sourceDate} is treated as a ${date} month-end valuation, as instructed. Cash-flow dates are unchanged.` };
}