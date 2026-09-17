import { and, eq, inArray } from "drizzle-orm";
import { equityHoldings, portfolios, snapshots } from "@shared/schema";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { overlayHoldingRows } from "./holding-corrections";

type Position = {
  id: string; portfolioId?: string | null; entityId?: string | null; currency?: string | null;
  securityId?: string | null; isin?: string | null; ticker?: string | null; rawRowJson?: unknown;
};
type LinkedTrade = {
  appliedHoldingId?: string | null; portfolioId?: string | null; entityId?: string | null;
  currency?: string | null; isin?: string | null; ticker?: string | null;
};
const clean = (value?: string | null) => (value || "").trim().toUpperCase();
const scope = (row: Position | LinkedTrade) =>
  JSON.stringify([row.portfolioId || null, row.entityId || null, clean(row.currency) || "INR"]);
function sameSecurity(a: Position, b: Position | LinkedTrade): boolean {
  if (a.isin && b.isin) return clean(a.isin) === clean(b.isin);
  if ("securityId" in b && a.securityId && b.securityId) return a.securityId === b.securityId;
  return !!a.ticker && !!b.ticker && clean(a.ticker) === clean(b.ticker);
}

/**
 * Follow an existing, explicit ledger link through its historical holding.
 * No company-name matching, new transactions or persisted link rewrites.
 * A duplicate current identity or changed owner/book/currency stays unlinked.
 */
export function projectStockLedgerSnapshotLinks<T extends LinkedTrade>(
  current: Position[], sources: Position[], trades: T[],
): T[] {
  const currentIds = new Set(current.map(h => h.id));
  const sourceById = new Map(sources.map(h => [h.id, h]));
  return trades.map(trade => {
    if (!trade.appliedHoldingId || currentIds.has(trade.appliedHoldingId)) return trade;
    const source = sourceById.get(trade.appliedHoldingId);
    if (!source || scope(source) !== scope(trade) || isRemovedStockHolding(source as any)) return trade;
    // Explicit identifiers on the transaction cannot contradict the link.
    if (trade.isin && source.isin && clean(trade.isin) !== clean(source.isin)) return trade;
    const candidates = current.filter(h => scope(h) === scope(source) &&
      !isRemovedStockHolding(h as any) && sameSecurity(h, source));
    if (candidates.length !== 1) return trade;
    const target = candidates[0];
    if (trade.isin && target.isin && clean(trade.isin) !== clean(target.isin)) return trade;
    return { ...trade, appliedHoldingId: target.id };
  });
}

/** Tenant-scoped, batched source lookup shared by list, detail and portfolio XIRR. */
export async function resolveStockLedgerSnapshotLinks<T extends LinkedTrade>(
  tx: any, tenantId: string, current: Position[], trades: T[],
): Promise<T[]> {
  const currentIds = new Set(current.map(h => h.id));
  const books = new Set(current.map(h => h.portfolioId).filter(Boolean));
  const ids = [...new Set(trades.filter(t => books.has(t.portfolioId) && t.appliedHoldingId &&
    !currentIds.has(t.appliedHoldingId)).map(t => t.appliedHoldingId!))];
  if (!ids.length) return trades;
  const rows = await tx.select({ holding: equityHoldings, portfolio: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(eq(portfolios.tenantId, tenantId), inArray(equityHoldings.id, ids)));
  const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", rows.map((r: any) => r.holding));
  const sources = effective.map((h, index) => ({
    ...h, id: String(h.id), portfolioId: rows[index].portfolio.id,
    entityId: h.entityId || rows[index].portfolio.entityId || null,
    currency: h.currency || rows[index].portfolio.currency || "INR",
  }));
  return projectStockLedgerSnapshotLinks(current, sources, trades);
}