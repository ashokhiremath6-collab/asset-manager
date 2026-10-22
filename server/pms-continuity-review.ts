import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { portfolios, snapshots, pmsCashFlows, equityHoldings } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { activeCashFlows, buildPmsFundGroupKey } from "./pms-cash-flow-xirr";
import { dedupeCapitalFlows, type ExtractedCapitalFlow } from "./pms-capital-flows";
import { inspectPmsContinuity, continuityFingerprint, issueContinuityToken, verifyContinuityToken, PmsContinuityReviewRequired } from "./pms-continuity";
import { PmsStatementValidationError, pmsStatementReviewIssues, type PmsCapitalEvidence } from "./pms-statement-semantics";
import type { TenantDbTx } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";

/** Called inside the capital-preservation lock and the atomic snapshot transaction. */
export async function reviewPmsContinuity(tx: TenantDbTx, input: {
  tenantId: string; actorId: string; scope: { name: string; entityId?: string | null; currency?: string | null };
  asOfDate: string; currentValue: number; rSI: number | null; figures: Record<string, unknown>;
  pendingFlows: ExtractedCapitalFlow[]; file?: Buffer; token?: unknown; reason?: unknown;
  statementEvidence?: PmsCapitalEvidence | null;
}) {
  const key = buildPmsFundGroupKey(input.scope);
  const group = (await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, input.tenantId), eq(portfolios.type, "PMS"))))
    .filter(row => buildPmsFundGroupKey(row) === key);
  const ids = group.map(row => row.id);
  const historyRows = ids.length ? await tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids)) : [];
  const ledger = ids.length ? await tx.select().from(pmsCashFlows).where(and(eq(pmsCashFlows.tenantId, input.tenantId), inArray(pmsCashFlows.portfolioId, ids))) : [];
  const active = activeCashFlows(ledger, true);
  const pending = dedupeCapitalFlows(input.pendingFlows, ledger).toInsert;
  const holdings = historyRows.length ? await tx.select().from(equityHoldings).where(inArray(equityHoldings.snapshotId, historyRows.map(row => row.id))) : [];
  const effective = await overlayHoldingRows(tx, input.tenantId, "equity_holding", holdings);
  const corrected = new Map(effective.map(row => [row.id, row]));
  const correctionDelta = new Map<string, number>();
  const statedXirr = new Map<string, number>();
  for (const row of holdings) {
    const current = corrected.get(row.id);
    const value = current?.currentValue;
    const raw = current?.rawRowJson as any;
    const reported = (current as { irr?: number | null } | undefined)?.irr ?? raw?.irr;
    if (raw?.isPmsMandate && typeof reported === "number" && Number.isFinite(reported)) statedXirr.set(row.snapshotId, reported);
    if (typeof value === "number" && typeof row.currentValue === "number") {
      correctionDelta.set(row.snapshotId, (correctionDelta.get(row.snapshotId) || 0) + value - row.currentValue);
    }
  }
  // Temporary corpus projections are not independent monthly statements.
  const history = historyRows.filter(row => row.sourceName !== "Manual PMS corpus").map(row => ({
    id: row.id, date: assetDateToIso(row.asOfDate) || "",
    value: row.totalValue == null ? NaN : row.totalValue + (correctionDelta.get(row.id) || 0),
    statedXirr: statedXirr.get(row.id) ?? null,
    sinceInception: row.rSI, createdAt: row.createdAt.toISOString(),
  })).sort((a, b) => a.id.localeCompare(b.id));
  const candidate = { date: input.asOfDate, value: input.currentValue, sinceInception: input.rSI,
    statedXirr: typeof input.figures.irrPct === "number" ? input.figures.irrPct : null, currency: input.scope.currency || "INR" };
  let issues;
  try { issues = inspectPmsContinuity(candidate, history, [...active, ...pending]); }
  catch (error: any) { throw new PmsStatementValidationError(error.message); }
  if (input.statementEvidence) issues.push(...pmsStatementReviewIssues(input.statementEvidence, input.currentValue));
  const inception = group.map(row => assetDateToIso(row.purchaseDate)).filter((date): date is string => !!date).sort()[0];
  if (inception && input.asOfDate < inception) issues.push({
    code: "BEFORE_INCEPTION", message: `This report is dated ${input.asOfDate}, before the recorded inception date ${inception}. Check both dates before confirming.`,
  });
  if (pending.some(flow => flow.date > input.asOfDate)) issues.push({
    code: "FLOW_AFTER_STATEMENT", message: "Selected cash movements occur after the statement date. Check their dates; they cannot explain this statement's closing valuation.",
  });
  const fingerprint = continuityFingerprint({
    tenant: input.tenantId, actor: input.actorId, key, candidate, figures: input.figures, history, issues,
    statementEvidence: input.statementEvidence ?? null,
    ledger: [...ledger].sort((a, b) => a.id.localeCompare(b.id)), pending,
    fileHash: input.file ? createHash("sha256").update(input.file).digest("hex") : null,
  });
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (issues.length && (!verifyContinuityToken(input.token, fingerprint) || reason.length < 8 || reason.length > 1000)) {
    throw new PmsContinuityReviewRequired(issues, issueContinuityToken(fingerprint));
  }
  return { pendingFlows: pending, audit: {
    version: 1, status: issues.length ? "confirmed_with_warnings" : history.length ? "checked" : "first_statement",
    issues, fingerprint, checkedAt: new Date().toISOString(), actorId: input.actorId,
    reason: issues.length ? reason : null, historyCount: history.length,
    // Acknowledgement never certifies full history or authorises inferred XIRR.
    historyCompletenessCertified: false,
  } };
}