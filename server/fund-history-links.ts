import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { entities, equityHoldings, fundHistoryLinks, portfolios, snapshots, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { mfStoredUnitRoundingTolerance } from "@shared/mf-history-review";
import { overlayHoldingRows } from "./holding-corrections";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import type { TenantDbTx } from "./tenantContext";

const clean = (s: string | null | undefined) => (s || "").trim().toUpperCase();
const folio = (s: string | null | undefined) => clean(s);
type Position = { id: string; portfolioId: string; entityId: string | null; isin: string | null;
  accountId: string | null; currency: string; quantity: number | null; sourceName: string | null;
  name: string; owner: string; snapshotId: string; snapshotDate: string | null };
type Trade = typeof tradeTransactions.$inferSelect & { positionLinkBlocked?: boolean };
const receiptFor = (source: Position, target: Position, trades: Trade[]) =>
  createHash("sha256").update(JSON.stringify([
    source, target, trades.filter(t =>
      t.appliedHoldingId === source.id || t.appliedHoldingId === target.id)
      .map(t => [t.id, t.action, t.tradeDate, t.quantity, t.amount, t.isin, t.accountId,
        t.entryMode, t.correctionOfTransactionId, t.reversalOfTransactionId])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ])).digest("hex");

export function fundLinkIssue(source: Position, target: Position, positions: Position[],
  trades: Trade[]): string | null {
  if (source.id === target.id || source.portfolioId === target.portfolioId ||
    !source.sourceName || !/^manual entry$/i.test(source.sourceName.trim()) ||
    !target.sourceName || !/\bCAS\b/i.test(target.sourceName))
    return "Select a manual-history holding and a different imported holding.";
  if (!source.snapshotDate || !target.snapshotDate || source.snapshotDate > target.snapshotDate)
    return "The manual position must predate the imported CAS holding.";
  if (source.entityId !== target.entityId || !source.isin || !target.isin ||
    clean(source.isin) !== clean(target.isin) || !folio(source.accountId) ||
    folio(source.accountId) !== folio(target.accountId) ||
    clean(source.currency) !== "INR" || clean(target.currency) !== "INR")
    return "Owner, exact ISIN, folio and INR currency must agree on both holdings.";
  if (positions.some(p => p.id !== source.id && p.id !== target.id &&
      p.entityId === target.entityId && clean(p.isin) === clean(target.isin) &&
      folio(p.accountId) === folio(target.accountId)))
    return "More than two current positions share this owner, ISIN and folio.";
  const relevant = trades.filter(t => t.appliedHoldingId === source.id ||
    t.appliedHoldingId === target.id ||
    (t.portfolioId === target.portfolioId && t.entityId === target.entityId &&
      clean(t.isin) === clean(target.isin) && folio(t.accountId) === folio(target.accountId)));
  if (!relevant.some(t => t.appliedHoldingId === source.id && t.action !== "OPENING_UNITS") ||
    relevant.some(t => t.positionLinkBlocked ||
    t.entityId !== target.entityId || !t.portfolioId ||
    ![source.portfolioId, target.portfolioId].includes(t.portfolioId) ||
    (t.isin && clean(t.isin) !== clean(target.isin)) ||
    (t.accountId && folio(t.accountId) !== folio(target.accountId)) ||
    clean(t.currency) !== "INR" ||
    !["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT", "OPENING_UNITS"].includes(t.action)))
    return "Saved history contains an unresolved or incompatible transaction.";
  const economic = relevant.filter(t => t.action !== "OPENING_UNITS");
  const signature = (t: Trade) => JSON.stringify([t.tradeDate,
    ["SELL", "REDEMPTION", "SWITCH_OUT"].includes(t.action) ? "OUT" : "IN",
    t.quantity, t.amount]);
  const sourceSignatures = new Set(economic.filter(t => t.appliedHoldingId === source.id).map(signature));
  if (economic.some(t => t.portfolioId === target.portfolioId && sourceSignatures.has(signature(t))))
    return "Both positions contain a matching transaction; resolve duplicate history first.";
  const openings = relevant.filter(t => t.action === "OPENING_UNITS");
  if (openings.length > 1) return "More than one opening-unit record needs review.";
  const units = relevant.reduce((sum, t) => sum +
    (["SELL", "REDEMPTION", "SWITCH_OUT"].includes(t.action) ? -t.quantity : t.quantity), 0);
  if (target.quantity == null || !Number.isFinite(target.quantity) ||
    Math.abs(units - target.quantity) >
      Math.max(0.02, mfStoredUnitRoundingTolerance(Math.max(units, target.quantity))))
    return "Combined saved units do not reconcile to the imported holding.";
  return null;
}

export async function loadFundLinkPositions(tx: TenantDbTx, tenantId: string): Promise<Position[]> {
  const [rows, owners] = await Promise.all([tx.select({ holding: equityHoldings, snapshot: snapshots, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(portfolios.tenantId, tenantId), inArray(portfolios.type, ["MUTUAL_FUND", "EQUITY_MF"]))),
  tx.select().from(entities).where(eq(entities.tenantId, tenantId))]);
  const latest = new Map<string, { id: string; createdAt: Date }>();
  for (const { holding, snapshot, portfolio } of rows) {
    if (snapshot.evidenceKind === "HISTORY_ONLY") continue;
    const key = `${portfolio.id}:${holding.entityId || portfolio.entityId || ""}`;
    const prior = latest.get(key);
    if (!prior || prior.createdAt < snapshot.createdAt ||
      prior.createdAt.getTime() === snapshot.createdAt.getTime() && prior.id < snapshot.id)
      latest.set(key, snapshot);
  }
  const current = rows.filter(({ holding, snapshot, portfolio }) =>
    snapshot.evidenceKind !== "HISTORY_ONLY" &&
    snapshot.id === latest.get(`${portfolio.id}:${holding.entityId || portfolio.entityId || ""}`)?.id);
  const overlaid = await overlayHoldingRows(tx, tenantId, "equity_holding", current.map(r => r.holding));
  return current.map((r, i) => ({
    id: r.holding.id, portfolioId: r.portfolio.id,
    entityId: r.holding.entityId || r.portfolio.entityId || null,
    owner: owners.find(e => e.id === (r.holding.entityId || r.portfolio.entityId))?.name || "Unassigned",
    isin: overlaid[i].isin || null, accountId: overlaid[i].accountId || null,
    currency: overlaid[i].currency || r.portfolio.currency || "INR",
    quantity: overlaid[i].quantity, sourceName: r.snapshot.sourceName,
    name: overlaid[i].companyName, snapshotId: r.snapshot.id,
    snapshotDate: assetDateToIso(r.snapshot.asOfDate),
  }));
}

export async function reviewFundLinks(tx: TenantDbTx, tenantId: string, targetId: string,
  positions: Position[], trades: Trade[]) {
  const target = positions.find(p => p.id === targetId);
  if (!target) throw new Error("The selected imported holding is no longer current.");
  const linked = await tx.select().from(fundHistoryLinks).where(eq(fundHistoryLinks.tenantId, tenantId));
  return positions.filter(p => p.id !== targetId && !linked.some(l => l.sourceHoldingId === p.id))
    .map(source => ({ source, issue: fundLinkIssue(source, target, positions, trades) }))
    .filter(result => !result.issue).map(({ source }) => ({
      ...source, receipt: receiptFor(source, target, trades),
    }));
}

export async function confirmFundLink(tx: TenantDbTx, tenantId: string, actorId: string,
  sourceId: string, targetId: string, receipt: string) {
  if (!sourceId || !targetId || sourceId === targetId) throw new Error("Choose two different holdings.");
  const positions = await loadFundLinkPositions(tx, tenantId);
  const source = positions.find(p => p.id === sourceId);
  const target = positions.find(p => p.id === targetId);
  if (!source || !target) throw new Error("Both holdings must still be current in this workspace.");
  // Lock both books in stable order. Re-read all evidence after acquiring locks.
  for (const id of [source.portfolioId, target.portfolioId].sort())
    await acquirePortfolioWriteLock(tx, tenantId, id);
  const fresh = await loadFundLinkPositions(tx, tenantId);
  const from = fresh.find(p => p.id === sourceId);
  const to = fresh.find(p => p.id === targetId);
  if (!from || !to) throw new Error("A holding changed. Review the link again.");
  const existing = await tx.select().from(fundHistoryLinks).where(eq(fundHistoryLinks.tenantId, tenantId));
  if (existing.some(l => l.sourceHoldingId === sourceId && l.targetHoldingId === targetId))
    return { linked: true, alreadyLinked: true };
  if (existing.some(l => l.sourceHoldingId === sourceId || l.targetHoldingId === sourceId ||
    l.sourceHoldingId === targetId))
    throw new Error("A position is already linked. Review the current history first.");
  const trades = selectCurrentLedgerVersions(await tx.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId)));
  const issue = fundLinkIssue(from, to, fresh, trades);
  if (issue) throw new Error(issue);
  if (!receipt || receiptFor(from, to, trades) !== receipt)
    throw new Error("The positions or history changed. Review the link again.");
  await tx.insert(fundHistoryLinks).values({
    tenantId, sourceHoldingId: sourceId, targetHoldingId: targetId, reviewedByUserId: actorId,
  });
  return { linked: true, alreadyLinked: false };
}

/** Only a verified link is projected. Financial evidence keeps its original IDs and book. */
export async function projectFundHistoryLinks<T extends { appliedHoldingId?: string | null;
  portfolioId?: string | null; positionLinkBlocked?: boolean }>(tx: TenantDbTx, tenantId: string,
  positions: Position[], trades: T[]): Promise<{ trades: T[]; suppressedHoldingIds: Set<string> }> {
  const links = await tx.select().from(fundHistoryLinks).where(eq(fundHistoryLinks.tenantId, tenantId));
  if (!links.length) return { trades, suppressedHoldingIds: new Set<string>() };
  const oldIds = [...new Set(links.flatMap(l => [l.sourceHoldingId, l.targetHoldingId]))];
  const originals = await tx.select({ holding: equityHoldings, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(portfolios.tenantId, tenantId), inArray(equityHoldings.id, oldIds)));
  const effectiveOriginals = await overlayHoldingRows(tx, tenantId, "equity_holding",
    originals.map(r => r.holding));
  const originalById = new Map(originals.map((r, i) => [r.holding.id, {
    ...effectiveOriginals[i], portfolioId: r.portfolio.id,
    entityId: effectiveOriginals[i].entityId || r.portfolio.entityId || null,
    currency: effectiveOriginals[i].currency || r.portfolio.currency || "INR",
  }]));
  const successor = (id: string) => {
    const old = originalById.get(id);
    if (!old || !old.isin || !folio(old.accountId)) return null;
    const matches = positions.filter(p => p.portfolioId === old.portfolioId &&
      p.entityId === old.entityId && clean(p.isin) === clean(old.isin) &&
      folio(p.accountId) === folio(old.accountId) && clean(p.currency) === clean(old.currency));
    return matches.length === 1 ? matches[0] : null;
  };
  const active = selectCurrentLedgerVersions(await tx.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId)));
  const accepted = links.flatMap(link => {
    const source = successor(link.sourceHoldingId);
    const target = successor(link.targetHoldingId);
    const forReview = active.map(t => t.appliedHoldingId === link.sourceHoldingId
      ? { ...t, appliedHoldingId: source?.id || t.appliedHoldingId } : t);
    return source && target && !fundLinkIssue(source, target, positions, forReview)
      ? [{ source, target, originalSourceId: link.sourceHoldingId }] : [];
  });
  const sources = new Map(accepted.flatMap(link =>
    [[link.source.id, link.target], [link.originalSourceId, link.target]] as const));
  return {
    trades: trades.map(t => {
      const target = t.appliedHoldingId && sources.get(t.appliedHoldingId);
      return target && !t.positionLinkBlocked ? { ...t,
        portfolioId: target.portfolioId, appliedHoldingId: target.id } : t;
    }),
    suppressedHoldingIds: new Set(accepted.map(link => link.source.id)),
  };
}

export async function activeFundLinkSources(tx: TenantDbTx, tenantId: string): Promise<Set<string>> {
  const existing = await tx.select({ id: fundHistoryLinks.id }).from(fundHistoryLinks)
    .where(eq(fundHistoryLinks.tenantId, tenantId)).limit(1);
  if (!existing.length) return new Set();
  const positions = await loadFundLinkPositions(tx, tenantId);
  const { suppressedHoldingIds } = await projectFundHistoryLinks(tx, tenantId, positions, []);
  return suppressedHoldingIds;
}

/** Remove only an accepted source from the current view, never from snapshots/evidence. */
export function suppressLinkedFundSources<T extends { portfolio: { type: string };
  holdings: Array<{ id: string }>; partial?: boolean }>(entries: T[], ids: Set<string>): T[] {
  if (!ids.size) return entries;
  return entries.flatMap(entry => {
    if (!["MUTUAL_FUND", "EQUITY_MF"].includes(entry.portfolio.type)) return [entry];
    const kept = entry.holdings.filter(h => !ids.has(h.id));
    return kept.length === entry.holdings.length ? [entry] :
      kept.length ? [{ ...entry, holdings: kept, partial: true }] : [];
  });
}