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
    const months: Record<string, number> = {
      JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
      JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
    };
    day = Number(named[1]); month = months[named[2].toUpperCase()] ?? 0; year = Number(named[3]);
  } else {
    return null;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? parsed.getTime()
    : null;
}

export function todayIsoInIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function isFuturePurchaseDate(value: string | null | undefined): boolean {
  if (!value?.trim()) return false;
  const entered = parsePurchaseDate(value);
  const today = parsePurchaseDate(todayIsoInIst());
  return entered !== null && today !== null && entered > today;
}