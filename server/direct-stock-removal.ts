import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { equityHoldings, holdingCorrections, portfolios, snapshots, stockCategoryAssignments, tradeTransactions } from "@shared/schema";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";
import { holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";
import type { DbClient } from "./storage";
import { assignmentIdentity, stockCategoryOwnerKey } from "./stock-categories";

export class StockRemovalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// Records are retained, but archived transaction IDs must not enter working
// ledgers or match a freshly entered holding with the same security identity.
export function activeStockTransactionPredicate() {
  return sql`not exists (
    select 1 from holding_corrections removal
    where removal.tenant_id = ${tradeTransactions.tenantId}
      and removal.holding_family = 'equity_holding'
      and removal.correction_mode = 'REMOVAL'
      and (removal.after_values->'archivedTransactionIds') ? ${tradeTransactions.id}
  )`;
}

export const stockRemovalRequest = z.object({
  expectedVersion: z.number().int().nonnegative(),
  expectedQuantity: z.number().finite().nonnegative(),
  expectedEntityId: z.string().nullable(),
  expectedName: z.string(),
}).strict();

export async function removeDirectStockHolding(
  tx: DbClient, tenantId: string, actorUserId: string, id: string,
  expected: z.infer<typeof stockRemovalRequest>,
) {
  const read = async () => {
    const [row] = await tx.select({ holding: equityHoldings, portfolio: portfolios, snapshot: snapshots })
      .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
      .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
      .where(and(eq(equityHoldings.id, id), eq(portfolios.tenantId, tenantId))).limit(1);
    return row;
  };
  const initial = await read();
  if (!initial) throw new StockRemovalError(404, "Holding not found");
  if (initial.portfolio.type !== "DIRECT_EQUITY") throw new StockRemovalError(409, "This removal action is for Direct Stocks only");
  await acquirePortfolioWriteLock(tx, tenantId, initial.portfolio.id);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_holding:" + id}))`);
  const row = await read();
  if (!row || isRemovedStockHolding(row.holding)) throw new StockRemovalError(409, "This holding has already been removed. Refresh the list.");
  const history = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    eq(holdingCorrections.holdingId, id),
  )).orderBy(holdingCorrections.version);
  const effective = applyHoldingCorrectionOverlay(row.holding, history, "equity_holding");
  const version = history.at(-1)?.version || 0;
  const owner = (effective.entityId || row.portfolio.entityId || null) as string | null;
  if (expected.expectedVersion !== version || expected.expectedQuantity !== Number(effective.quantity) ||
      expected.expectedEntityId !== owner || expected.expectedName !== effective.companyName) {
    throw new StockRemovalError(409, "The holding changed. Refresh and review it before deleting.");
  }
  const peers = await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, row.snapshot.id));
  const identity = holdingCashFlowIdentityKey({ ...effective, id, entityId: owner });
  const ambiguous = peers.some(peer => peer.id !== id && !isRemovedStockHolding(peer) &&
    holdingCashFlowIdentityKey({ ...peer, entityId: peer.entityId || row.portfolio.entityId }) === identity);
  const ledger = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.portfolioId, row.portfolio.id),
    activeStockTransactionPredicate(),
  ));
  const linked = ledger.filter(trade => trade.appliedHoldingId === id ||
    (!trade.appliedHoldingId && (trade.entityId || null) === owner &&
      tradeCashFlowIdentityKey(trade) === identity));
  if (ambiguous && linked.some(trade => !trade.appliedHoldingId)) {
    throw new StockRemovalError(409, "Unlinked transactions match multiple holdings. Link or correct that history before deleting.");
  }
  const ids = new Set(linked.map(trade => trade.id));
  // Include corrective ancestors and descendants, never half of a reversal.
  let changed = true;
  while (changed) {
    changed = false;
    for (const trade of ledger) {
      const parent = trade.reversalOfTransactionId || trade.correctionOfTransactionId;
      if (parent && (ids.has(parent) || ids.has(trade.id))) {
        for (const value of [parent, trade.id]) {
          if (!ids.has(value)) { ids.add(value); changed = true; }
        }
      }
    }
  }
  const archived = ledger.filter(trade => ids.has(trade.id));
  if (ids.size !== archived.length || archived.some(trade => trade.switchPairId ||
      (trade.appliedHoldingId && trade.appliedHoldingId !== id) || (trade.entityId || null) !== owner)) {
    throw new StockRemovalError(409, "This history is linked to another position. Correct the linked transactions before deleting.");
  }
  const categoryIdentity = assignmentIdentity(effective);
  const categoryRows = ambiguous ? [] : await tx.select().from(stockCategoryAssignments).where(and(
    eq(stockCategoryAssignments.tenantId, tenantId), eq(stockCategoryAssignments.portfolioId, row.portfolio.id),
    eq(stockCategoryAssignments.ownerKey, stockCategoryOwnerKey({ ...effective, entityId: owner })),
    sql`(${stockCategoryAssignments.securityId} = ${categoryIdentity.securityId}
      or ${stockCategoryAssignments.normalizedIsin} = ${categoryIdentity.normalizedIsin}
      or ${stockCategoryAssignments.normalizedTicker} = ${categoryIdentity.normalizedTicker})`,
  ));
  const cleared = {
    quantity: 0, avgCost: 0, marketPrice: 0, purchaseValue: 0, currentValue: 0,
    gainValue: 0, gainPct: 0, irr: null, purchaseDate: null,
    rawRowJson: { __removedDirectStock: true },
  };
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: "equity_holding", holdingId: id, correctionMode: "REMOVAL",
    version: version + 1, actorUserId,
    beforeValues: { sourceHolding: row.holding, sourceSnapshot: row.snapshot, effectiveHolding: effective, transactions: archived, categoryAssignments: categoryRows },
    afterValues: { ...cleared, archivedTransactionIds: [...ids] },
    reason: "User removed this stock entry and its working transaction history to allow fresh entry. Original evidence retained.",
  });
  if (categoryRows.length) await tx.delete(stockCategoryAssignments).where(and(
    eq(stockCategoryAssignments.tenantId, tenantId), inArray(stockCategoryAssignments.id, categoryRows.map(category => category.id)),
  ));
  // Keep only an inert owner marker in the source snapshot. The exact original
  // row is above; no sale, proceeds or realized gains are fabricated.
  await tx.update(equityHoldings).set(cleared).where(eq(equityHoldings.id, id));
  await tx.update(snapshots).set({
    totalValue: Math.max(0, Number(row.snapshot.totalValue || 0) - Number(row.holding.currentValue || 0)),
  }).where(eq(snapshots.id, row.snapshot.id));
  return { id, archivedTransactionCount: archived.length };
}