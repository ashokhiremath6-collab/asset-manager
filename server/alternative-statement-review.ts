import type { PmsStatementParseResult } from "./screenshot-parser";

export function alternativeReturnDisclosure(annualizedReturn: number | null | undefined) {
  return {
    reportedReturnLabel: annualizedReturn != null ? "Statement-reported annualized yield" : "Statement-reported XIRR",
    reportedReturnComparable: annualizedReturn == null,
    historyReviewNote: "Calculated from saved purchase evidence and recorded cash flows; complete payout history and payment dates have not been independently verified. Review the ledger against dated payment evidence. Statement income totals alone do not verify payout dates.",
  };
}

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