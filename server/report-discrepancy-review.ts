import { createHash } from "node:crypto";
import { issueContinuityToken, verifyContinuityToken } from "./pms-continuity";

export class ReportDiscrepancyReviewRequired extends Error {
  code = "REPORT_DISCREPANCY_REVIEW_REQUIRED";
  status = 409;
  constructor(public issues: string[], public token: string) {
    super("Review these report differences, then confirm the displayed figures to save. No balancing entries will be created.");
  }
}

/** Stateless signed review; callers supply server-read evidence and state under their existing write lock. */
export function reviewReportDiscrepancies(input: {
  tenantId: string; actorId: string; kind: string; evidence: unknown; state?: unknown;
  issues: string[]; token?: unknown; acknowledged?: unknown;
}) {
  if (!input.issues.length) return undefined;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    tenantId: input.tenantId, actorId: input.actorId, kind: input.kind,
    evidence: input.evidence, state: input.state, issues: input.issues,
  })).digest("hex");
  if (input.acknowledged !== true || !verifyContinuityToken(input.token, fingerprint)) {
    throw new ReportDiscrepancyReviewRequired(input.issues, issueContinuityToken(fingerprint));
  }
  return { status: "confirmed_with_warnings" as const, actorId: input.actorId,
    confirmedAt: new Date().toISOString(), fingerprint };
}
