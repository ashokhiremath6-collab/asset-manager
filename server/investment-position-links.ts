import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { assetDateToIso } from "@shared/asset-date";
import { randomUUID } from "node:crypto";
import { contractNoteImports, equityHoldings, fundHistoryLinks, portfolios, snapshots } from "@shared/schema";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { overlayHoldingRows } from "./holding-corrections";
import { projectApprovedFundRestorationLinks } from "./approved-fund-restoration";
import { explicitInvestmentLinkIssue, matchesInvestmentHistoryRow } from "./investment-history-association";
import { projectReviewedNotePositionLinks } from "./reviewed-note-position-links";
import { isExactLegacyStockCopy } from "./legacy-stock-continuity";
import { loadFundLinkPositions, projectFundHistoryLinks } from "./fund-history-links";
import { assertLockedStockImport, acquireStockHistoryLock } from "./stock-history-locks";

export type InvestmentPosition = {
  id: string; positionId?: string | null; portfolioId?: string | null;
  entityId?: string | null; currency?: string | null; accountId?: string | null;
  securityId?: string | null; isin?: string | null; ticker?: string | null; rawRowJson?: unknown;
  companyName?: string | null;
};
export type LinkedTrade = {
  appliedHoldingId?: string | null; portfolioId?: string | null; entityId?: string | null;
  currency?: string | null; isin?: string | null; ticker?: string | null;
  positionLinkBlocked?: boolean;
  positionLinkSourceMissing?: boolean;
  positionLinkSourceVerified?: boolean;
  positionLinkHistorical?: boolean;
  positionHistoryKey?: string;
  positionLinkReason?: string;
  name?: string | null; contractNoteImportId?: string | null; tradeDate?: string | null;
};
const clean = (value?: string | null) => (value || "").trim().toUpperCase();
const scope = (row: InvestmentPosition | LinkedTrade) =>
  JSON.stringify([row.portfolioId || null, row.entityId || null, clean(row.currency) || "INR"]);
const folio = (row: InvestmentPosition) => clean(row.accountId).replace(/\s+/g, "");
const isin = (row: InvestmentPosition) => clean(row.isin ||
  (typeof (row.rawRowJson as any)?.ISIN === "string" ? (row.rawRowJson as any).ISIN : null));

/** Stable lineage is scoped, never a licence to cross an owner, book or folio. */
export function sameInvestmentPosition(a: InvestmentPosition, b: InvestmentPosition): boolean {
  if (scope(a) !== scope(b) || isRemovedStockHolding(a as any) || isRemovedStockHolding(b as any)) return false;
  if (folio(a) && folio(b) && folio(a) !== folio(b)) return false;
  if (isin(a) && isin(b) && isin(a) !== isin(b)) return false;
  if (a.positionId && b.positionId && a.positionId !== b.positionId) return false;
  if ((a.positionId || a.id) === (b.positionId || b.id)) return true;
  if (isin(a) && isin(b)) return isin(a) === isin(b);
  if (a.securityId && b.securityId) return a.securityId === b.securityId;
  return !!a.ticker && !!b.ticker && clean(a.ticker) === clean(b.ticker);
}

/** Read-only projection; originals, reversals and correction links stay intact. */
export function projectInvestmentPositionLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: T[],
  preserveExitedStockIdentity = true,
  allowLegacyStockCopies = false,
): Array<T & LinkedTrade> {
  const currentById = new Map(current.map(h => [h.id, h]));
  const sourceById = new Map(sources.map(h => [h.id, h]));
  return trades.map(trade => {
    // A previous explicit rejection is not permission to try a weaker matcher.
    if (trade.positionLinkBlocked) return trade;
    if (!trade.appliedHoldingId) {
      const candidates = current.filter(h => matchesInvestmentHistoryRow(trade, h, h.portfolioId || "", true));
      if (candidates.length === 1) return { ...trade, appliedHoldingId: candidates[0].id, positionLinkBlocked: false };
      if (candidates.length > 1) return { ...trade, positionLinkBlocked: true,
        positionLinkReason: "More than one current position matches this history. An explicit position link is required." };
      return trade;
    }
    const direct = currentById.get(trade.appliedHoldingId);
    if (direct) {
      const issue = explicitInvestmentLinkIssue(trade, direct, direct.portfolioId || "");
      return issue ? { ...trade, positionLinkBlocked: true, positionLinkReason: issue } : trade;
    }
    const source = sourceById.get(trade.appliedHoldingId);
    const blocked = { ...trade, positionLinkBlocked: true,
      positionLinkReason: "The historical source could not be associated uniquely with a current position." };
    if (!source) return { ...blocked, positionLinkSourceMissing: preserveExitedStockIdentity,
      positionLinkReason: "The original holding record is unavailable; this history must reconcile as a separate closed position." };
    if (scope(source) !== scope(trade) || isRemovedStockHolding(source as any)) return blocked;
    if (trade.isin && isin(source) && clean(trade.isin) !== isin(source)) return blocked;
    let candidates = current.filter(h => sameInvestmentPosition(h, source)
      && (!h.positionId || h.positionId === (source.positionId || source.id)));
    // Legacy snapshots predate position IDs. A later copy can already have an
    // explicit root without making the exact earlier source a separate exit.
    // Require the saved root plus unchanged acquisition economics; an ISIN or
    // similar name alone is not sufficient to attach a separate cycle.
    if (!candidates.length && allowLegacyStockCopies && !source.positionId) {
      const exactEconomics = (a: any, b: any) => scope(a) === scope(b)
        && !isRemovedStockHolding(a) && !isRemovedStockHolding(b)
        && folio(a) === folio(b)
        && (!isin(a) || !isin(b) || isin(a) === isin(b))
        && (!a.securityId || !b.securityId || a.securityId === b.securityId)
        && clean(a.companyName) === clean(b.companyName) && !!clean(a.companyName)
        && !!assetDateToIso(a.purchaseDate) && assetDateToIso(a.purchaseDate) === assetDateToIso(b.purchaseDate)
        && Number(a.quantity) > 0 && Number(a.quantity) === Number(b.quantity)
        && Number(a.purchaseValue) > 0 && Number(a.purchaseValue) === Number(b.purchaseValue);
      candidates = current.filter(h => {
        const root = h.positionId ? sourceById.get(h.positionId) : undefined;
        return root && scope(root) === scope(h) && !isRemovedStockHolding(root)
          && !isRemovedStockHolding(h) && folio(root) === folio(h)
          && (!root.positionId || root.positionId === h.positionId)
          && (!isin(root) || !isin(h) || isin(root) === isin(h))
          && (!root.securityId || !h.securityId || root.securityId === h.securityId)
          && (exactEconomics(source, root) || exactEconomics(source, h));
      });
    }
    if (!candidates.length && allowLegacyStockCopies && !(trade as any).contractNoteImportId && !trade.isin && !trade.ticker) {
      const copies = current.filter(h => isExactLegacyStockCopy(source as any, h as any));
      const competingSources = sources.filter(h => h.id !== source.id &&
        copies.some(copy => isExactLegacyStockCopy(h as any, copy as any)) &&
        trades.some(other => other.appliedHoldingId === h.id && other.appliedHoldingId !== trade.appliedHoldingId));
      if (copies.length === 1 && !competingSources.length) candidates = copies;
    }
    if (candidates.length !== 1) {
      // An exited stock has no current row to link to. Its saved source ISIN
      // still identifies its retained cash flows; it does not create a holding.
      // Never use this path to bypass an ambiguous/current folio or lineage.
      const sourceIsin = isin(source);
      const sameScopeSecurity = (h: InvestmentPosition) => scope(h) === scope(source) && isin(h) === sourceIsin;
      const peers = sources.filter(sameScopeSecurity);
      // A verified historical position can remain a separate closed cycle
      // when a new entry exists. It must never be assigned to that new entry.
      const root = source.positionId || source.id;
      if (preserveExitedStockIdentity && candidates.length === 0 && sourceIsin
        && (current.some(sameScopeSecurity) || new Set(peers.map(h => h.positionId).filter(Boolean)).size > 1)
        && peers.filter(h => (h.positionId || h.id) === root).every(h => folio(h) === folio(source))) {
        return { ...blocked, positionLinkHistorical: true,
          positionHistoryKey: JSON.stringify([scope(source), root, folio(source), sourceIsin]),
          positionLinkReason: "Separate historical position; unit reconciliation must prove its exit." };
      }
      if (preserveExitedStockIdentity && candidates.length === 0 && sourceIsin
        && !current.some(sameScopeSecurity)
        && new Set(peers.map(folio).filter(Boolean)).size <= 1
        && new Set(peers.map(h => h.positionId).filter(Boolean)).size <= 1) {
        return { ...blocked, isin: sourceIsin, positionLinkHistorical: true,
          positionLinkReason: "Retained historical identity; no current position is assigned." };
      }
      return preserveExitedStockIdentity && candidates.length === 0
        ? { ...blocked, positionLinkSourceVerified: true, ticker: trade.ticker || source.ticker }
        : blocked;
    }
    const target = candidates[0];
    if (trade.isin && isin(target) && clean(trade.isin) !== isin(target)) return blocked;
    return { ...trade, appliedHoldingId: target.id, positionLinkBlocked: false };
  });
}

/** One tenant-scoped batch for all historical links, including saved corrections. */
export async function resolveInvestmentPositionLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: T[],
  preserveExitedStockIdentity = true,
  allowLegacyStockCopies = false,
  reviewProjection?: (sources: InvestmentPosition[], trades: T[]) => { sources: InvestmentPosition[]; trades: T[] },
): Promise<Array<T & LinkedTrade>> {
  trades = projectApprovedFundRestorationLinks(current, trades);
  // Reviewed cross-portfolio MF links are applied before the ordinary
  // same-book resolver. The source rows remain immutable in the ledger.
  if (current.some(h => h.accountId && h.isin)) {
    const anyLink = await tx.select({ id: fundHistoryLinks.id }).from(fundHistoryLinks)
      .where(eq(fundHistoryLinks.tenantId, tenantId)).limit(1);
    if (anyLink.length) {
      const positions = await loadFundLinkPositions(tx, tenantId);
      const projected = await projectFundHistoryLinks(tx, tenantId, positions, trades);
      trades = projected.trades;
    }
  }
  const currentIds = new Set(current.map(h => h.id));
  const books = new Set(current.map(h => h.portfolioId).filter(Boolean));
  const ids = [...new Set([
    ...trades.filter(t => (preserveExitedStockIdentity || books.has(t.portfolioId)) && t.appliedHoldingId &&
      !currentIds.has(t.appliedHoldingId)).map(t => t.appliedHoldingId!),
    ...(allowLegacyStockCopies ? current.map(h => h.positionId).filter((id): id is string => !!id) : []),
  ])];
  const noteIds = [...new Set(trades.filter(t => !t.appliedHoldingId && t.contractNoteImportId).map(t => t.contractNoteImportId!))];
  const notes = noteIds.length ? await tx.select().from(contractNoteImports).where(and(
    eq(contractNoteImports.tenantId, tenantId), inArray(contractNoteImports.id, noteIds),
    eq(contractNoteImports.holdingApplicationStatus, "APPLIED"),
  )) : [];
  const audit = notes.flatMap((note: any) => Array.isArray(note.holdingApplicationJson?.sourceSnapshots)
    ? note.holdingApplicationJson.sourceSnapshots.filter((s: any) => s.portfolioId === note.portfolioId) : []);
  const auditIds = audit.flatMap((s: any) => Array.isArray(s.sourceHoldingIds) ? s.sourceHoldingIds : [])
    .filter((id: unknown): id is string => typeof id === "string");
  const auditSnapshots = audit.map((s: any) => s.snapshotId).filter((id: unknown): id is string => typeof id === "string");
  if (!ids.length && !auditIds.length && !auditSnapshots.length) {
    return projectInvestmentPositionLinks(current, [], trades, preserveExitedStockIdentity, allowLegacyStockCopies);
  }
  const rows = await tx.select({ holding: equityHoldings, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(portfolios.tenantId, tenantId), or(
      inArray(equityHoldings.id, [...ids, ...auditIds]),
      inArray(equityHoldings.snapshotId, auditSnapshots),
    )));
  const eligibleRows = preserveExitedStockIdentity
    ? rows.filter((r: any) => ["DIRECT_EQUITY", "MUTUAL_FUND"].includes(r.portfolio.type)) : rows;
  const booksByHolding = new Map<string, any>(eligibleRows.map((r: any) => [r.holding.id, r.portfolio]));
  const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", eligibleRows.map((r: any) => r.holding));
  const sources = effective.map(h => {
    const book = booksByHolding.get(String(h.id))!;
    return { ...h, id: String(h.id), portfolioId: book.id,
      entityId: h.entityId || book.entityId || null, currency: h.currency || book.currency || "INR" };
  });
  const reviewed = projectReviewedNotePositionLinks(tenantId, trades, notes, sources);
  const referenced = new Set(reviewed.map(row => row.appliedHoldingId).filter(Boolean));
  if (allowLegacyStockCopies) for (const holding of current) {
    if (holding.positionId) referenced.add(holding.positionId);
  }
  const retained = sources.filter(h => referenced.has(h.id));
  const projected = reviewProjection ? reviewProjection(retained, reviewed) : { sources: retained, trades: reviewed };
  return projectInvestmentPositionLinks(current, projected.sources, projected.trades, preserveExitedStockIdentity, allowLegacyStockCopies);
}

/**
 * New imports retain a stable position reference from the latest owner slice.
 * Never search arbitrarily old snapshots to revive a removed/replaced entry.
 * No name matching and no historical row updates are performed.
 */
export async function assignInvestmentPositionIds<T extends { snapshotId: string | null }>(
  tx: any, incoming: T[],
): Promise<Array<T & { positionId?: string }>> {
  const snapshotIds = [...new Set(incoming.map(h => h.snapshotId).filter((id): id is string => !!id))];
  if (!snapshotIds.length) return incoming;
  const destinations = await tx.select({ snapshot: snapshots, portfolio: portfolios })
    .from(snapshots).innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(inArray(snapshots.id, snapshotIds));
  const assigned = new Map<T, string>();
  for (const { snapshot, portfolio } of destinations) {
    if (!["DIRECT_EQUITY", "MUTUAL_FUND"].includes(portfolio.type) || !portfolio.tenantId) continue;
    if (portfolio.type === "DIRECT_EQUITY") await acquireStockHistoryLock(tx, portfolio.tenantId);
    const records = incoming.filter(h => h.snapshotId === snapshot.id);
    const rows = await tx.select({ holding: equityHoldings, snapshot: snapshots })
      .from(snapshots).innerJoin(equityHoldings, eq(equityHoldings.snapshotId, snapshots.id))
      .where(and(eq(snapshots.portfolioId, portfolio.id), notInArray(snapshots.id, snapshotIds),
        sql`${snapshots.evidenceKind} is distinct from 'HISTORY_ONLY'`,
        sql`${snapshots.createdAt} <= ${snapshot.createdAt}`))
      .orderBy(desc(snapshots.createdAt), desc(snapshots.id));
    const ownerSnapshots = new Map<string, string>();
    const prior = rows.filter((r: any) => {
      const owner = r.holding.entityId || portfolio.entityId || "";
      if (!ownerSnapshots.has(owner)) ownerSnapshots.set(owner, r.snapshot.id);
      return ownerSnapshots.get(owner) === r.snapshot.id;
    });
    const effective = await overlayHoldingRows(tx, portfolio.tenantId, "equity_holding", prior.map((r: any) => r.holding));
    const normalize = (h: any): InvestmentPosition => ({ ...h, id: h.id || "",
      portfolioId: portfolio.id, entityId: h.entityId || portfolio.entityId || null,
      currency: h.currency || portfolio.currency || "INR" });
    const sources = effective.map(normalize);
    const targets = records.map((h, i) => ({ ...normalize(h), id: `incoming:${i}` }));
    for (let i = 0; i < records.length; i++) {
      const candidates = sources.filter(h => sameInvestmentPosition(targets[i], h));
      const source = candidates.length === 1 ? candidates[0] : undefined;
      // A source may not be assigned to two incoming folios/positions.
      const unique = source && targets.filter(h => sameInvestmentPosition(h, source)).length === 1;
      assigned.set(records[i], unique ? source.positionId || source.id : randomUUID());
    }
    const protectedIncoming = records.map(h => ({ ...normalize(h), positionId: assigned.get(h) }));
    if (snapshot.evidenceKind !== "HISTORY_ONLY") await assertLockedStockImport(tx, portfolio, protectedIncoming, sources);
    for (let i = 0; i < records.length; i++) {
      Object.assign(records[i], Object.fromEntries(["quantity", "purchaseValue", "avgCost", "purchaseDate", "currentValue"]
        .filter(key => key in protectedIncoming[i]).map(key => [key, (protectedIncoming[i] as any)[key]])));
    }
  }
  return incoming.map(h => assigned.has(h) ? { ...h, positionId: assigned.get(h)! } : h);
}