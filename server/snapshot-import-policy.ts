import { snapshotDateToIso } from "@shared/snapshot-date";

export class SnapshotImportPolicyError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
    public readonly code = "INVALID_SNAPSHOT_DATE",
  ) {
    super(message);
  }
}

export function resolveSnapshotImportDate(options: {
  rawDate: unknown;
  historical: boolean;
  todayIso: string;
}): string {
  const { rawDate, historical, todayIso } = options;
  const raw = typeof rawDate === "string" ? rawDate.trim() : "";
  if (!raw) {
    if (historical) {
      throw new SnapshotImportPolicyError(
        "Choose the historical statement date before importing.",
      );
    }
    return todayIso;
  }

  const canonical = snapshotDateToIso(raw);
  if (!canonical) {
    throw new SnapshotImportPolicyError(
      "Enter a real statement date in YYYY-MM-DD format.",
    );
  }
  if (canonical > todayIso) {
    throw new SnapshotImportPolicyError(
      "The statement date cannot be in the future.",
    );
  }
  return canonical;
}

export function sameDatedSnapshotExists(
  snapshots: Array<{ asOfDate?: string | null }>,
  dateIso: string,
): boolean {
  return snapshots.some((snapshot) => snapshotDateToIso(snapshot.asOfDate) === dateIso);
}

function normalizedPart(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Remove only exact repeated holding rows (for example, overlapping screenshots).
 * Durable instrument/account identity and statement values keep distinct rows intact.
 */
export function snapshotHoldingDedupKey(holding: Record<string, unknown>): string {
  const isin = normalizedPart(holding.isin);
  const ticker = normalizedPart(holding.ticker);
  const exchange = normalizedPart(holding.exchange);
  const instrument = isin
    ? `isin:${isin}`
    : ticker
      ? `ticker:${ticker}:${exchange}`
      : `name:${normalizedPart(holding.companyName)}`;
  return [
    instrument,
    normalizedPart(holding.entityId || holding.entityName),
    normalizedPart(holding.accountId),
    normalizedPart(holding.quantity),
    normalizedPart(holding.avgCost),
    normalizedPart(holding.purchaseValue),
    normalizedPart(holding.marketPrice),
    normalizedPart(holding.currentValue),
  ].join("|");
}