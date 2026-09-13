import { createHash, createHmac, timingSafeEqual } from "node:crypto";
export class PmsStatementValidationError extends Error { status = 422; }

export type PmsCapitalEvidence = {
  statementKind: "holdings" | "account_performance" | "capital_statement" | "mixed" | "unknown";
  initialInvestment: number | null;
  initialInvestmentLabel: string | null;
  holdingsCost: number | null;
  unrealizedGain: number | null;
  currentValueLabel: string | null;
  warnings: string[];
  cashFlowEvidence?: { flows: Array<{ date: string; type: string; amount: number; description: string | null }>; droppedRows: number };
};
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
    if (evidence.holdingsCost == null || evidence.unrealizedGain == null) {
      return "The holdings report's complete Total Strategy Value cost and unrealised gain are missing. Upload the complete report; partial pages cannot establish the account valuation.";
    }
    const expected = evidence.holdingsCost + evidence.unrealizedGain;
    // Do not let a large account value widen tolerance enough to hide OCR
    // digit errors. These are monetary totals, not rounded return estimates.
    if (Math.abs(expected - currentValue) > 0.05) {
      return "Holdings cost + unrealised gain does not equal market value. Check the column headings and complete Total Strategy Value row before saving.";
    }
  }
  return null;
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