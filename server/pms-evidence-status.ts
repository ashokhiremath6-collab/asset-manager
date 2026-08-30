import { snapshotDateToIso } from "@shared/snapshot-date";

export const PMS_REPORTING_LAG_DAYS = 60;

export type PmsEvidenceStatus = {
  status: "RECONCILED" | "DISCREPANCIES" | "EVIDENCE_NEEDED";
  boundaryDate: string;
  evidenceDate: string | null;
  ageDays: number | null;
  reason: string;
};

type ExplicitStatement = {
  asOfDate: string | null | undefined;
  totalValue: number | null | undefined;
};

function utcDay(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

/**
 * Read-only PMS evidence assessment. Only an attached PMS statement should be
 * passed in: portfolio values, import timestamps and manual snapshots are not
 * evidence of a historical boundary.
 */
export function assessPmsEvidence(
  statements: ExplicitStatement[],
  boundaryDate: string,
  toleranceDays = PMS_REPORTING_LAG_DAYS,
): PmsEvidenceStatus {
  const boundary = snapshotDateToIso(boundaryDate);
  if (!boundary) {
    throw new Error("A valid PMS reconciliation boundary is required");
  }

  const eligible = statements
    .map((statement) => ({
      date: snapshotDateToIso(statement.asOfDate),
      value: statement.totalValue,
    }))
    .filter((statement): statement is { date: string; value: number | null | undefined } =>
      !!statement.date && statement.date <= boundary);

  if (!eligible.length) {
    return {
      status: "EVIDENCE_NEEDED",
      boundaryDate: boundary,
      evidenceDate: null,
      ageDays: null,
      reason: `Upload a PMS statement dated on or before ${boundary}. Current values and upload dates are not historical evidence.`,
    };
  }

  const evidenceDate = eligible.reduce(
    (latest, statement) => statement.date > latest ? statement.date : latest,
    eligible[0].date,
  );
  const latest = eligible.filter((statement) => statement.date === evidenceDate);
  const ageDays = Math.round((utcDay(boundary) - utcDay(evidenceDate)) / 86_400_000);
  if (ageDays > toleranceDays) {
    return {
      status: "EVIDENCE_NEEDED",
      boundaryDate: boundary,
      evidenceDate,
      ageDays,
      reason: `Latest explicit statement is ${ageDays} days before the boundary; upload a statement within the ${toleranceDays}-day reporting-lag window.`,
    };
  }

  const reportedValues = Array.from(new Set(
    latest
      .map((statement) => statement.value)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
      .map((value) => Math.round(value * 100) / 100),
  ));
  if (reportedValues.length > 1) {
    return {
      status: "DISCREPANCIES",
      boundaryDate: boundary,
      evidenceDate,
      ageDays,
      reason: `Explicit statements dated ${evidenceDate} report different portfolio values. Review the source documents; no value was substituted.`,
    };
  }

  return {
    status: "RECONCILED",
    boundaryDate: boundary,
    evidenceDate,
    ageDays,
    reason: ageDays === 0
      ? "Explicit statement evidence matches the reconciliation boundary."
      : `Using the latest explicit statement on or before the boundary (${ageDays} days earlier, within the ${toleranceDays}-day reporting-lag window).`,
  };
}