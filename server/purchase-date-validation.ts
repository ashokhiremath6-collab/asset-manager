const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

function parsePurchaseDate(value: string): number | null {
  const raw = value.trim();
  let year: number;
  let month: number;
  let day: number;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const numeric = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  const named = raw.match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  if (iso) {
    year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]);
  } else if (numeric) {
    day = Number(numeric[1]); month = Number(numeric[2]); year = Number(numeric[3]);
  } else if (named) {
    day = Number(named[1]); month = MONTHS[named[2].toUpperCase()] ?? 0; year = Number(named[3]);
  } else {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime()
    : null;
}

export function todayIsoInIst(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function purchaseDateValidationError(
  value: unknown,
  todayIso = todayIsoInIst(),
): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return "Purchase date must be a string or null";
  const parsed = parsePurchaseDate(value);
  if (parsed === null) return "Purchase date must be a valid YYYY-MM-DD, DD-MM-YYYY, or DD-MMM-YYYY date";
  const today = parsePurchaseDate(todayIso);
  if (today === null) throw new Error("Invalid comparison date");
  return parsed > today ? "Purchase date cannot be in the future" : null;
}