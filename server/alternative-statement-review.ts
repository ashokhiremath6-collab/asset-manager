import type { PmsStatementParseResult } from "./screenshot-parser";

/**
 * Alternatives store a holding's purchase cost, not a PMS mandate's initial
 * contribution. Do not change the shared PMS evidence or invent cash flows.
 */
export function alternativeStatementReview(result: PmsStatementParseResult): PmsStatementParseResult {
  const cost = result.capitalEvidence?.holdingsCost;
  if (result.documentType === "non_pms" || cost == null || !Number.isFinite(cost) || cost < 0) return result;
  const capitalWarnings = new Set(result.capitalEvidence?.warnings ?? []);
  return {
    ...result,
    invested: cost,
    errors: result.errors.filter(error => !capitalWarnings.has(error)),
  };
}