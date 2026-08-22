import { assetDateToIso } from "./asset-date";

/** Normalize supported statement date formats to YYYY-MM-DD. */
export function snapshotDateToIso(raw: string | null | undefined): string | null {
  return assetDateToIso(raw);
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