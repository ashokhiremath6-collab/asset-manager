/** Calendar date in the app's India business timezone, independent of browser/server locale. */
export function currentIstIsoDate(now = new Date(), offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: "year" | "month" | "day") =>
    Number(parts.find((part) => part.type === type)?.value);
  const shifted = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + offsetDays));
  return shifted.toISOString().slice(0, 10);
}