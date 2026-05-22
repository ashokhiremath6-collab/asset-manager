// Shared utilities for the "Returns by fund age" rule (replit.md User Preference).
// Any fund / PMS / MF / ETF / SIF / PE scheme younger than the period being shown
// must display "—" / "N/A" for that period, never a number. Composite scores
// must renormalize remaining weights so young funds aren't penalized.

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/**
 * Compute fund age in years from an inception/launch/vintage date string.
 * Returns null if the date is missing or unparseable.
 * Accepts ISO-like date strings ("2021-02-01"), full ISO timestamps, or just a year string.
 */
export function getFundAgeYears(inceptionDate: string | number | null | undefined): number | null {
  if (inceptionDate == null || inceptionDate === "") return null;
  let inc: number;
  if (typeof inceptionDate === "number") {
    // Treat bare numbers as vintage years (e.g. 2018)
    inc = new Date(inceptionDate, 0, 1).getTime();
  } else {
    // YYYY-MM-DD => append time so it parses in local TZ; otherwise let Date parse it
    const raw = /^\d{4}-\d{2}-\d{2}$/.test(inceptionDate)
      ? inceptionDate + "T00:00:00"
      : inceptionDate;
    inc = new Date(raw).getTime();
    if (isNaN(inc) && /^\d{4}$/.test(inceptionDate)) {
      // Bare year string fallback
      inc = new Date(parseInt(inceptionDate, 10), 0, 1).getTime();
    }
  }
  if (isNaN(inc)) return null;
  return (Date.now() - inc) / MS_PER_YEAR;
}

/**
 * Returns true if the fund is old enough to have a meaningful `years`-period return.
 * If inception is unknown, returns true (trust the upstream data source).
 */
export function isOldEnoughFor(
  inceptionDate: string | number | null | undefined,
  years: number,
): boolean {
  const age = getFundAgeYears(inceptionDate);
  return age == null ? true : age >= years;
}

/** True when fund is younger than 3 years (used for the "<3yr" badge). */
export function isYoungFund(inceptionDate: string | number | null | undefined): boolean {
  const age = getFundAgeYears(inceptionDate);
  return age != null && age < 3;
}

/**
 * Format a percentage value, but render "—" if the fund is too young for the period.
 * Use everywhere a column like 1Y / 3Y / 5Y / 10Y return is displayed.
 */
export function fmtPctForPeriod(
  value: number | null | undefined,
  inceptionDate: string | number | null | undefined,
  periodYears: number,
  decimals = 1,
): string {
  if (!isOldEnoughFor(inceptionDate, periodYears)) return "—";
  if (value == null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(decimals)}%`;
}

/**
 * Parse a fund-age string in "Xy Ym" / "Xy" / "Ym" format (server-side mf-data
 * output) into years (decimal). Returns null if unparseable.
 */
export function parseFundAgeString(fundAge: string | null | undefined): number | null {
  if (!fundAge) return null;
  const yMatch = fundAge.match(/(\d+(?:\.\d+)?)\s*y/i);
  const mMatch = fundAge.match(/(\d+(?:\.\d+)?)\s*m/i);
  if (!yMatch && !mMatch) {
    // bare decimal like "3.5"
    const f = parseFloat(fundAge);
    return isNaN(f) ? null : f;
  }
  const y = yMatch ? parseFloat(yMatch[1]) : 0;
  const m = mMatch ? parseFloat(mMatch[1]) : 0;
  return y + m / 12;
}

/** Age-aware check using a numeric age in years (skips date parsing). */
export function ageYearsOldEnoughFor(ageYears: number | null, periodYears: number): boolean {
  return ageYears == null ? true : ageYears >= periodYears;
}

/** True when a numeric age is < 3 years. */
export function isYoungFundAge(ageYears: number | null): boolean {
  return ageYears != null && ageYears < 3;
}

/** Like fmtPctForPeriod but using a numeric age (already parsed). */
export function fmtPctForAge(
  value: number | null | undefined,
  ageYears: number | null,
  periodYears: number,
  decimals = 1,
): string {
  if (!ageYearsOldEnoughFor(ageYears, periodYears)) return "—";
  if (value == null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(decimals)}%`;
}

/**
 * Same as fmtPctForPeriod but for non-percentage numeric metrics (Sharpe, SD, etc.).
 */
export function fmtNumForPeriod(
  value: number | null | undefined,
  inceptionDate: string | number | null | undefined,
  periodYears: number,
  decimals = 2,
): string {
  if (!isOldEnoughFor(inceptionDate, periodYears)) return "—";
  if (value == null) return "—";
  return value.toFixed(decimals);
}
