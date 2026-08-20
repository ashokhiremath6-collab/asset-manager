const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DISPLAY_DATE_RE = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/;
const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function isRealIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime())
    && date.getUTCFullYear() === year
    && date.getUTCMonth() + 1 === month
    && date.getUTCDate() === day;
}

/** Normalize supported statement date formats to YYYY-MM-DD. */
export function snapshotDateToIso(raw: string | null | undefined): string | null {
  const value = String(raw || "").trim();
  if (!value) return null;
  if (ISO_DATE_RE.test(value)) return isRealIsoDate(value) ? value : null;
  const match = DISPLAY_DATE_RE.exec(value);
  if (!match) return null;
  const month = MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  const iso = `${match[3]}-${month}-${match[1].padStart(2, "0")}`;
  return isRealIsoDate(iso) ? iso : null;
}

function createdAtMs(value: string | Date | null | undefined): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Newest statement date first; upload time only breaks same-date ties. */
export function sortSnapshotsByStatementDate<T extends {
  id: string;
  asOfDate?: string | null;
  createdAt?: string | Date | null;
}>(snapshots: T[]): T[] {
  return snapshots.slice().sort((left, right) => {
    const leftDate = snapshotDateToIso(left.asOfDate) || "";
    const rightDate = snapshotDateToIso(right.asOfDate) || "";
    if (leftDate !== rightDate) return rightDate.localeCompare(leftDate);
    const createdDifference = createdAtMs(right.createdAt) - createdAtMs(left.createdAt);
    if (createdDifference !== 0) return createdDifference;
    return right.id.localeCompare(left.id);
  });
}