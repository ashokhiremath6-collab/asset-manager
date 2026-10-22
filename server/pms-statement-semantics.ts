import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { normalizeExtractedCapitalFlows } from "./pms-capital-flows";
import { IMMATERIAL_DIFFERENCE_INR } from "../shared/financial-materiality";
export class PmsStatementValidationError extends Error { status = 422; }
export class PmsStatementDuplicateError extends Error {
  status = 409;
  code = "PMS_STATEMENT_DATE_EXISTS";
}

export function assertPmsStatementDateAvailable(
  existing: Array<{ asOfDate: string | null; sourceName: string | null }>,
  asOfDate: string,
) {
  if (existing.some(row => row.asOfDate === asOfDate && row.sourceName === "PMS Statement")) {
    throw new PmsStatementDuplicateError(
      `A PMS statement dated ${asOfDate} is already on file. The duplicate was not saved and no cash flows were added.`,
    );
  }
}

export type PmsCapitalEvidence = {
  reportWarnings?: string[];
  unifiAppraisal?: { accruedIncome: number; pagesReviewed: number[] };
  mastertrustSummary?: {
    activationDate: string | null;
    openingValue: number;
    periodCapitalInflow: number;
    periodCapitalOutflow: number;
    reportedPeriodTwrr: number;
    reportedSinceInceptionTwrr: number;
    pagesReviewed: number[];
  };
  rohaSummary?: import("./roha-first-page").RohaSummary;
  statementKind: "holdings" | "account_performance" | "capital_statement" | "mixed" | "unknown";
  initialInvestment: number | null;
  initialInvestmentLabel: string | null;
  holdingsCost: number | null;
  unrealizedGain: number | null;
  currentValueLabel: string | null;
  warnings: string[];
  cashFlowEvidence?: { flows: Array<{ date: string; type: string; amount: number; description: string | null }>; droppedRows: number;
    status?: string; pageCount?: number; pagesReviewed?: number[]; issues?: string[] };
};

/** The receipt, not an editable request body, owns statement-derived flows. */
export function validatePmsFlowSelection(evidence: PmsCapitalEvidence, selected: unknown) {
  const normalized = normalizeExtractedCapitalFlows(selected);
  if (!Array.isArray(selected) || normalized.dropped)
    throw new PmsStatementValidationError("Selected statement cash flows are invalid. Review the original statement again.");
  const key = (row: { date: string; type: string; amount: number }) => `${row.date}|${row.type}|${row.amount}`;
  const reviewed = new Map((evidence.cashFlowEvidence?.flows || []).map(row => [key(row), row]));
  return normalized.flows.map(row => {
    const original = reviewed.get(key(row));
    if (!original) throw new PmsStatementValidationError("Selected cash flows differ from the reviewed statement. Re-import and review the complete original.");
    return { ...row, description: original.description };
  });
}
const amount = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Typed extraction, never a synonym list that conflates securities cost with capital. */
export function classifyPmsStatement(raw: any): PmsCapitalEvidence {
  const statementKind = ["holdings", "account_performance", "capital_statement", "mixed"].includes(raw.statementKind)
    ? raw.statementKind as PmsCapitalEvidence["statementKind"] : "unknown";
  const label = typeof raw.initialInvestmentLabel === "string" ? raw.initialInvestmentLabel : null;
  const explicitInitial = label != null && /\binitial\s+(investment|capital|contribution|corpus)\b/i.test(label);
  const initialInvestment = statementKind !== "holdings" && statementKind !== "unknown" && explicitInitial
    && amount(raw.initialInvestment) != null && raw.initialInvestment >= 0 ? raw.initialInvestment : null;
  const warnings: string[] = [];
  if (statementKind === "holdings") warnings.push("Holdings statement: securities cost is not initial capital. Previously confirmed initial investment will be preserved.");
  if (initialInvestment == null && statementKind !== "holdings") warnings.push("No explicitly labelled initial investment found. Existing capital will be preserved; an unknown opening amount stays unavailable.");
  const evidence = {
    statementKind, initialInvestment, initialInvestmentLabel: initialInvestment == null ? null : label,
    holdingsCost: amount(raw.holdingsCost), unrealizedGain: amount(raw.unrealizedGain),
    currentValueLabel: typeof raw.currentValueLabel === "string" ? raw.currentValueLabel : null,
    warnings,
  };
  return evidence;
}

export function validatePmsValuation(evidence: PmsCapitalEvidence, currentValue: number | null) {
  if (currentValue == null || !Number.isFinite(currentValue) || currentValue < 0) return "A valid complete portfolio market value is required.";
  if (evidence.statementKind === "holdings") {
    if (evidence.holdingsCost == null || evidence.unrealizedGain == null
      || !Number.isFinite(evidence.holdingsCost) || !Number.isFinite(evidence.unrealizedGain)) {
      return "The holdings report's complete Total Strategy Value cost and unrealised gain are missing. Upload the complete report; partial pages cannot establish the account valuation.";
    }
    // Only the complete, deterministically reconciled appraisal supplies this
    // separate component. It is not a cash receipt or an inferred balancing entry.
    const accrued = evidence.unifiAppraisal?.accruedIncome ?? 0;
    if (!Number.isFinite(accrued)) return "The appraisal's accrued income is invalid.";
    const expected = evidence.holdingsCost + evidence.unrealizedGain + accrued;
    // PMS statement amounts are INR. The user explicitly approved applying
    // the existing materiality rule to this import guard, not rewriting totals.
    // Compare at paise precision so floating-point noise cannot change the boundary.
    const differencePaise = Math.round(Math.abs(expected - currentValue) * 100);
    if (!Number.isFinite(expected) || differencePaise >= IMMATERIAL_DIFFERENCE_INR * 100) {
      return "Holdings cost + unrealised gain does not equal market value: the difference is ₹2,000 or more. Check the column headings and complete Total Strategy Value row before saving.";
    }
  }
  return null;
}

/** Readable report discrepancies require a signed, audited user decision, not a backend waiver. */
export function pmsStatementReviewIssues(evidence: PmsCapitalEvidence, currentValue: number) {
  if (!Number.isFinite(currentValue) || currentValue < 0)
    throw new PmsStatementValidationError("A valid complete portfolio market value is required.");
  const issues: Array<{ code: string; message: string }> = [];
  const discrepancy = validatePmsValuation(evidence, currentValue);
  if (discrepancy) {
    const expected = evidence.holdingsCost != null && evidence.unrealizedGain != null
      ? evidence.holdingsCost + evidence.unrealizedGain + (evidence.unifiAppraisal?.accruedIncome ?? 0) : null;
    const format = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    issues.push({
      code: "STATEMENT_VALUATION_DISCREPANCY",
      message: expected != null && Number.isFinite(expected)
        ? `The report components total ${format(expected)}, while the closing value to be saved is ${format(currentValue)}. Difference: ${format(currentValue - expected)}. Confirm the closing value against the original report. The discrepancy and original figures will be retained; no balancing transaction will be created.`
        : `The closing value to be saved is ${format(currentValue)}, but this report does not supply all components needed to check its total. Confirm this value against the original report. Missing components will remain unavailable, not estimated.`,
    });
  }
  for (const message of evidence.reportWarnings ?? [])
    issues.push({ code: "STATEMENT_REPORT_WARNING", message });
  return issues;
}

export function choosePmsInitialCapital(
  confirmed: number[], legacy: number | null, incoming: number | null,
): { initialInvestment: number | null; basis: "confirmed_initial" | "legacy_unverified" | "unavailable" } {
  const unique = confirmed.filter((n, i, all) => all.findIndex(other => Math.abs(other - n) < 0.01) === i);
  if (unique.length > 1 || (unique.length && incoming != null && Math.abs(unique[0] - incoming) >= 0.01)) {
    throw new PmsStatementValidationError("Initial investment conflicts with previously confirmed capital. A monthly statement cannot change it. Review and correct the capital evidence explicitly before importing.");
  }
  if (unique.length || incoming != null) return { initialInvestment: unique[0] ?? incoming, basis: "confirmed_initial" };
  return { initialInvestment: legacy, basis: legacy == null ? "unavailable" : "legacy_unverified" };
}

function signingKey() {
  if (!process.env.SESSION_SECRET) throw new Error("Statement review signing is unavailable.");
  return process.env.SESSION_SECRET;
}
export function issuePmsStatementReceipt(evidence: PmsCapitalEvidence, file: Buffer, tenantId: string, actorId: string) {
  const payload = Buffer.from(JSON.stringify({
    evidence, fileHash: createHash("sha256").update(file).digest("hex"), tenantId, actorId,
    expires: Date.now() + 2 * 60 * 60 * 1000,
  })).toString("base64url");
  return `${payload}.${createHmac("sha256", signingKey()).update(payload).digest("base64url")}`;
}
export function verifyPmsStatementReceipt(token: unknown, file: Buffer, tenantId: string, actorId: string): PmsCapitalEvidence {
  const fail = () => { throw new PmsStatementValidationError("Statement review is missing, expired, or belongs to a different file. Upload and review this statement again."); };
  if (typeof token !== "string" || token.length > 500000) return fail();
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return fail();
  const expected = createHmac("sha256", signingKey()).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return fail();
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (decoded.tenantId !== tenantId || decoded.actorId !== actorId || decoded.expires < Date.now()
    || decoded.fileHash !== createHash("sha256").update(file).digest("hex")) return fail();
  return decoded.evidence;
}