const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T\s]/;
const NUMERIC_DATE_RE = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/;
const NAMED_DATE_RE = /^(\d{1,2})-([A-Za-z]{3,4})-(\d{4})$/;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function expandTwoDigitYear(year: number): number {
  // Asset dates are historical/current. Use the conventional 1970–2069 window
  // so compact input remains deterministic without changing stored ISO dates.
  return year >= 70 ? 1900 + year : 2000 + year;
}

function realIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Converts supported Asset Manager date forms to the existing canonical ISO
 * value. Accepts legacy statement dates without relying on browser locale.
 */
export function assetDateToIso(raw: string | null | undefined): string | null {
  const value = String(raw || "").trim();
  if (!value) return null;

  const iso = ISO_DATE_RE.exec(value) || ISO_DATE_TIME_RE.exec(value);
  if (iso) return realIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = NUMERIC_DATE_RE.exec(value);
  if (numeric) {
    const rawYear = Number(numeric[3]);
    const year = numeric[3].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
    return realIsoDate(year, Number(numeric[2]), Number(numeric[1]));
  }

  const named = NAMED_DATE_RE.exec(value);
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    return month ? realIsoDate(Number(named[3]), month, Number(named[1])) : null;
  }

  return null;
}

/** Display a known date as DD-MM-YY; preserve non-date labels such as "Live". */
export function formatAssetDate(raw: string | null | undefined, empty = "—"): string {
  const value = String(raw || "").trim();
  if (!value) return empty;
  const iso = assetDateToIso(value);
  if (!iso) return value;
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(2, 4)}`;
}

/**
 * Display an instant using the same local-calendar semantics as Date's former
 * browser-locale formatting. Date-only values should use formatAssetDate
 * instead so they never move across a timezone boundary.
 */
export function formatAssetTimestamp(
  raw: string | null | undefined,
  empty = "—",
  timeZone?: string,
): string {
  const value = String(raw || "").trim();
  if (!value) return empty;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return formatAssetDate(value, empty);

  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value || "";
  return `${part("day")}-${part("month")}-${part("year")}`;
}

/**
 * Value for a DD-MM-YY text input. Existing canonical/legacy dates are
 * formatted, while partial or invalid user input is preserved for correction.
 */
export function assetDateInputValue(raw: string | null | undefined): string {
  return formatAssetDate(raw, "");
}

export function isFutureAssetDate(
  raw: string | null | undefined,
  maxIso: string | null | undefined,
): boolean {
  if (!raw?.trim() || !maxIso) return false;
  const iso = assetDateToIso(raw);
  return !!iso && iso > maxIso;
}
