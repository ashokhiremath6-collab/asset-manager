import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { equityHoldings, snapshots, portfolios, mfReconciliationItems, mfReconciliationRuns,
  mfReconciliationEvents, holdingCorrections } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { storage } from "./storage";
import { buildHoldingLedgerCashFlows, selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { checkMfHistoryUnits, mfHistoryNeedsDecision } from "@shared/mf-history-review";
import { oppositeFundAction } from "./fund-transaction-domain";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";

/** A dated imported closing position already includes trades through that date. */
export function mfStatementCoversTrade(snapshot: { asOfDate?: string | null; sourceName?: string | null }, date: string) {
  const cutoff = assetDateToIso(snapshot.asOfDate);
  return !!cutoff && !!assetDateToIso(date) && date <= cutoff
    && !!snapshot.sourceName && !/^manual entry$/i.test(snapshot.sourceName.trim());
}

/** An edit moved an applied MF transaction inside its linked statement's closing balance. */
export function correctedMfHistoryMode(
  row: { portfolioType?: string | null; entryMode?: string | null; appliedSnapshotId?: string | null },
  snapshot: { id: string; asOfDate?: string | null; sourceName?: string | null } | null | undefined,
  correctedDate: string,
): "HISTORY_ONLY" | null {
  return row.portfolioType === "MUTUAL_FUND" && row.entryMode !== "HISTORY_ONLY"
    && !!row.appliedSnapshotId && snapshot?.id === row.appliedSnapshotId
    && mfStatementCoversTrade(snapshot, correctedDate) ? "HISTORY_ONLY" : null;
}

const clean = (v: unknown) => String(v || "").trim().toUpperCase();
export type MfHistoryDecision = { id: string; decision: "KEEP" | "REVERSE" | "SKIP" };

export function validateMfStatementBalance(current: number, baseline: number, applied: any[]) {
  const delta = applied.reduce((sum, t) => sum + (t.action === "BUY" ? 1 : t.action === "SELL" ? -1 : 0) * Number(t.quantity), 0);
  // PostgreSQL's existing real columns round large unit balances. This is only
  // a restoration check, not permission to invent or adjust transaction units.
  const tolerance = Math.max(0.02, Math.abs(baseline) * 1e-7);
  if (![current, baseline, delta].every(Number.isFinite) || Math.abs(current - baseline - delta) > tolerance)
    throw new Error("The statement and saved balance cannot be reconciled by these entries alone. No changes were made.");
}

export async function reviewMfStatementHistory(tx: any, tenantId: string, holdingId: string) {
  const [record] = await tx.select({ holding: equityHoldings, snapshot: snapshots, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(equityHoldings.id, holdingId), eq(portfolios.tenantId, tenantId)));
  if (!record || record.portfolio.type !== "MUTUAL_FUND") throw new Error("Mutual-fund holding not found.");
  const { holding: h, snapshot, portfolio } = record;
  const itemId = h.rawRowJson?.reconciledFrom;
  if (typeof itemId !== "string") throw new Error("This holding has no applied MF Central statement to restore. Reconcile its statement first.");
  const [source] = await tx.select({ item: mfReconciliationItems, run: mfReconciliationRuns })
    .from(mfReconciliationItems).innerJoin(mfReconciliationRuns, eq(mfReconciliationRuns.id, mfReconciliationItems.runId))
    .where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.tenantId, tenantId),
      eq(mfReconciliationRuns.tenantId, tenantId)));
  const owner = h.entityId || portfolio.entityId || null;
  const date = assetDateToIso(source?.run.sourceAsOfDate);
  if (!source || !date || source.item.resolution !== "APPLIED"
    || source.item.assignedEntityId !== owner || clean(h.isin) !== clean(source.item.sourceIsin)
    || !h.accountId || clean(h.accountId) !== clean(source.item.sourceFolio)
    || clean(h.currency || portfolio.currency) !== "INR")
    throw new Error("Statement ownership, ISIN, folio or currency does not match this position.");
  const later = await tx.select({ holding: equityHoldings, snapshot: snapshots }).from(equityHoldings)
    .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .where(eq(snapshots.portfolioId, portfolio.id));
  if (later.some((r: any) => r.snapshot.id !== snapshot.id && r.snapshot.evidenceKind !== "HISTORY_ONLY"
    && new Date(r.snapshot.createdAt) > new Date(snapshot.createdAt)
    && (r.holding.entityId || portfolio.entityId || null) === owner))
    throw new Error("A newer statement exists. Refresh and review the current holding.");
  const corrections = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingId, holdingId)));
  if (corrections.length) throw new Error("This holding has saved field corrections. Review those before restoring statement values.");
  const all = await storage.getTradeTransactions(tenantId, tx);
  const active = selectCurrentLedgerVersions(all).filter((t: any) =>
    t.portfolioId === portfolio.id && (t.entityId || null) === owner && clean(t.currency) === "INR");
  const linked = active.filter((t: any) => t.appliedHoldingId === h.id);
  if (linked.some((t: any) => t.isin && clean(t.isin) !== clean(h.isin)))
    throw new Error("A linked entry identifies another security. Review its identity first.");
  if (linked.some((t: any) => !assetDateToIso(t.valueDate || t.tradeDate) || (t.valueDate || t.tradeDate) > date
    || t.switchPairId || !["BUY", "SELL", "DIVIDEND"].includes(t.action)))
    throw new Error("Later transactions or switches require a separate balance review before statement restoration.");
  const covered = linked.filter((t: any) => t.entryMode !== "HISTORY_ONLY");
  if (covered.some((t: any) => t.appliedSnapshotId !== snapshot.id
    || new Date(t.createdAt) < new Date(snapshot.createdAt)))
    throw new Error("The original balance effect cannot be proved for every linked transaction.");
  const { item } = source;
  if ([item.sourceUnits, item.sourceValue, item.sourceNav, item.sourceTotalCost].some(v =>
    v == null || !Number.isFinite(v) || v < 0)) throw new Error("The statement needs units, value, NAV and purchase cost before it can restore this balance.");
  validateMfStatementBalance(Number(h.quantity), item.sourceUnits!, covered);
  // Unlinked rows are suggestions for explicit human review, never name-based
  // assignments. Include all legacy entries in this owner/book boundary.
  const unlinked = active.filter((t: any) => !t.appliedHoldingId && !t.appliedSnapshotId
    && !t.switchPairId && ["BUY", "SELL", "DIVIDEND"].includes(t.action));
   const candidates = [...unlinked, ...linked];
  const receipt = createHash("sha256").update(JSON.stringify({ h, snapshot, item,
    transactions: [...all].sort((a, b) => a.id.localeCompare(b.id)), corrections })).digest("hex");
  return { record, source, covered, candidates, receipt, date,
    publicReview: { receipt, date, holdingName: h.companyName, currentUnits: h.quantity,
      statementUnits: item.sourceUnits, purchaseValue: item.sourceTotalCost,
      transactions: candidates.map((t: any) => ({ id: t.id, name: t.name, action: t.action,
        date: t.tradeDate, quantity: t.quantity, amount: t.amount,
        linked: t.appliedHoldingId === h.id, alreadyHistory: t.entryMode === "HISTORY_ONLY" })) } };
}

export async function applyMfStatementHistory(tx: any, tenantId: string, actorId: string,
  holdingId: string, receipt: string, decisions: MfHistoryDecision[], reason: string) {
  const initial = await reviewMfStatementHistory(tx, tenantId, holdingId);
  for (const id of [...new Set([...decisions.map(d => d.id), ...initial.covered.map((t: any) => t.id)])].sort())
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`trade-correction:${tenantId}:${id}`}))`);
  await acquirePortfolioWriteLock(tx, tenantId, initial.record.portfolio.id);
  const review = await reviewMfStatementHistory(tx, tenantId, holdingId);
  if (review.receipt !== receipt) throw new Error("The records changed. Reload the review before confirming.");
  if (new Set(decisions.map(d => d.id)).size !== decisions.length) throw new Error("A transaction was selected more than once.");
  const { holding: h, snapshot, portfolio } = review.record;
  const selected = new Map(decisions.map(d => [d.id, d.decision]));
  for (const d of decisions) {
    const t = review.candidates.find((t: any) => t.id === d.id);
     if (!t || !["KEEP", "REVERSE", "SKIP"].includes(d.decision)) throw new Error("An entry is outside this review.");
     if (d.decision === "SKIP") {
       if (t.appliedHoldingId === h.id) throw new Error("Linked entries must be kept or reversed.");
       continue;
     }
    if (!assetDateToIso(t.valueDate || t.tradeDate) || (t.valueDate || t.tradeDate) > review.date)
      throw new Error("Only transactions through the statement date can be included.");
    if (t.isin && clean(t.isin) !== clean(h.isin)) throw new Error("A selected entry identifies a different security.");
  }
   for (const t of review.candidates.filter((t: any) => t.appliedHoldingId === h.id)) {
    if (!selected.has(t.id)) selected.set(t.id, "KEEP");
  }
   const undecided = review.candidates.some((t: any) =>
     mfHistoryNeedsDecision({ name: t.name, linked: t.appliedHoldingId === h.id }, h.companyName)
     && !selected.has(t.id));
   if (undecided) throw new Error("Choose Keep, Reverse or Not this fund for each unlinked entry with this fund's name. These entries are not included automatically.");
   const kept = review.candidates.filter((t: any) => selected.get(t.id) === "KEEP")
     .map((t: any) => ({ ...t, appliedHoldingId: h.id, appliedSnapshotId: snapshot.id, isin: h.isin }));
   const unitCheck = checkMfHistoryUnits(kept, review.source.item.sourceUnits!);
   if (!unitCheck.complete) throw new Error(unitCheck.message!);
   const cashFlows = buildHoldingLedgerCashFlows({
     holding: { ...h, entityId: h.entityId || portfolio.entityId, currency: h.currency || portfolio.currency,
       quantity: review.source.item.sourceUnits },
     portfolioId: portfolio.id, transactions: kept, allowIdentityMatch: false,
   });
   if (!cashFlows) throw new Error("The selected history still contains an invalid amount, date or currency. No changes were saved.");
  for (const [id, decision] of selected) {
    const t = review.candidates.find((t: any) => t.id === id)!;
     if (decision === "SKIP") continue;
     // Reopening a completed review must not manufacture another correction
     // generation for unchanged, already-linked history.
     if (decision === "KEEP" && t.entryMode === "HISTORY_ONLY" && t.appliedHoldingId === h.id
       && t.appliedSnapshotId === snapshot.id && clean(t.isin) === clean(h.isin)) continue;
    // Evidence-only reversals: the authoritative statement replaces the
    // materialized balance once below. Never invert the historical cash twice.
    await storage.createTradeTransaction({
      ...t, id: undefined, createdAt: undefined, action: oppositeFundAction(t.action as any),
      amount: t.amount == null ? null : -t.amount,
      realizedGain: t.realizedGain == null ? null : -t.realizedGain,
      entryMode: "HISTORY_ONLY", reversalOfTransactionId: t.id, reversalReason: reason,
      correctionOfTransactionId: null, correctedByUserId: actorId,
      destinationKey: null, rowFingerprint: null, contractNoteImportId: null,
    }, tx);
    if (decision === "KEEP") await storage.createTradeTransaction({
      ...t, id: undefined, createdAt: undefined, entryMode: "HISTORY_ONLY",
      appliedHoldingId: h.id, appliedSnapshotId: snapshot.id, isin: h.isin,
      correctionOfTransactionId: t.id, reversalOfTransactionId: null, reversalReason: null,
      correctedByUserId: actorId, destinationKey: null, rowFingerprint: null, contractNoteImportId: null,
    }, tx);
  }
  const item = review.source.item;
  const gain = item.sourceValue! - item.sourceTotalCost!;
  const updated = await storage.updateHolding(h.id, {
    quantity: item.sourceUnits, purchaseValue: item.sourceTotalCost,
    currentValue: item.sourceValue, marketPrice: item.sourceNav, avgCost: item.sourceAvgCost,
    gainValue: gain, gainPct: item.sourceTotalCost! > 0 ? gain / item.sourceTotalCost! * 100 : null,
    irr: null,
  }, tx);
  const holdings = await storage.getHoldingsBySnapshot(snapshot.id, tx);
  await storage.updateSnapshotTotalValue(snapshot.id, holdings.reduce((s, h) => s + (h.currentValue || 0), 0), tx);
  await tx.insert(mfReconciliationEvents).values({
    tenantId, runId: review.source.run.id, itemId: item.id, actorUserId: actorId,
    action: "RECONCILE_TRANSACTION_HISTORY", beforeStateJson: { holding: h },
    afterStateJson: { holding: updated }, evidenceJson: { reason, decisions: [...selected],
      statementDate: review.date, receipt },
  });
  return { ok: true, quantity: item.sourceUnits, reviewedTransactions: selected.size };
}