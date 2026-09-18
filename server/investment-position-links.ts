import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { equityHoldings, portfolios, snapshots } from "@shared/schema";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { overlayHoldingRows } from "./holding-corrections";

export type InvestmentPosition = {
  id: string; positionId?: string | null; portfolioId?: string | null;
  entityId?: string | null; currency?: string | null; accountId?: string | null;
  securityId?: string | null; isin?: string | null; ticker?: string | null; rawRowJson?: unknown;
};
export type LinkedTrade = {
  appliedHoldingId?: string | null; portfolioId?: string | null; entityId?: string | null;
  currency?: string | null; isin?: string | null; ticker?: string | null;
  positionLinkBlocked?: boolean;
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
  preserveExitedStockIdentity = false,
): Array<T & { positionLinkBlocked?: boolean }> {
  const currentIds = new Set(current.map(h => h.id));
  const sourceById = new Map(sources.map(h => [h.id, h]));
  return trades.map(trade => {
    if (!trade.appliedHoldingId || currentIds.has(trade.appliedHoldingId)) return trade;
    const source = sourceById.get(trade.appliedHoldingId);
    const blocked = { ...trade, positionLinkBlocked: true };
    if (!source || scope(source) !== scope(trade) || isRemovedStockHolding(source as any)) return blocked;
    if (trade.isin && isin(source) && clean(trade.isin) !== isin(source)) return blocked;
    const candidates = current.filter(h => sameInvestmentPosition(h, source));
    if (candidates.length !== 1) {
      // An exited stock has no current row to link to. Its saved source ISIN
      // still identifies its retained cash flows; it does not create a holding.
      // Never use this path to bypass an ambiguous/current folio or lineage.
      const sourceIsin = isin(source);
      const sameScopeSecurity = (h: InvestmentPosition) => scope(h) === scope(source) && isin(h) === sourceIsin;
      const peers = sources.filter(sameScopeSecurity);
      if (preserveExitedStockIdentity && candidates.length === 0 && sourceIsin
        && !current.some(sameScopeSecurity)
        && new Set(peers.map(folio).filter(Boolean)).size <= 1
        && new Set(peers.map(h => h.positionId).filter(Boolean)).size <= 1) {
        return { ...blocked, isin: sourceIsin };
      }
      return blocked;
    }
    const target = candidates[0];
    if (trade.isin && isin(target) && clean(trade.isin) !== isin(target)) return blocked;
    return { ...trade, appliedHoldingId: target.id, positionLinkBlocked: false };
  });
}

/** One tenant-scoped batch for all historical links, including saved corrections. */
export async function resolveInvestmentPositionLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: T[],
  preserveExitedStockIdentity = false,
): Promise<Array<T & { positionLinkBlocked?: boolean }>> {
  const currentIds = new Set(current.map(h => h.id));
  const books = new Set(current.map(h => h.portfolioId).filter(Boolean));
  const ids = [...new Set(trades.filter(t => (preserveExitedStockIdentity || books.has(t.portfolioId)) && t.appliedHoldingId &&
    !currentIds.has(t.appliedHoldingId)).map(t => t.appliedHoldingId!))];
  if (!ids.length) return trades;
  const rows = await tx.select({ holding: equityHoldings, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(portfolios.tenantId, tenantId), inArray(equityHoldings.id, ids)));
  const eligibleRows = preserveExitedStockIdentity ? rows.filter((r: any) => r.portfolio.type === "DIRECT_EQUITY") : rows;
  const booksByHolding = new Map<string, any>(eligibleRows.map((r: any) => [r.holding.id, r.portfolio]));
  const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", eligibleRows.map((r: any) => r.holding));
  const sources = effective.map(h => {
    const book = booksByHolding.get(String(h.id))!;
    return { ...h, id: String(h.id), portfolioId: book.id,
      entityId: h.entityId || book.entityId || null, currency: h.currency || book.currency || "INR" };
  });
  return projectInvestmentPositionLinks(current, sources, trades, preserveExitedStockIdentity);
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
  }
  return incoming.map(h => assigned.has(h) ? { ...h, positionId: assigned.get(h)! } : h);
}