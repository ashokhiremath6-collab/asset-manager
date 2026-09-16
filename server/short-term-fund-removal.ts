import { and, eq, sql } from "drizzle-orm";
import { equityLineHoldings, holdingCorrections } from "@shared/schema";
import type { TenantDbTx } from "./tenantContext";
import { stfTradeIdentityLockKey } from "./stf-trade";
import { StockRemovalError } from "./direct-stock-removal";

/** Record-only removal: preserve ledger and source evidence, never book a sale. */
export async function removeShortTermFund(tx: TenantDbTx, tenantId: string, actor: string, id: string) {
  const scope = and(eq(equityLineHoldings.id, id), eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"));
  const [initial] = await tx.select().from(equityLineHoldings).where(scope);
  if (!initial) throw new StockRemovalError(404, "Short Term Fund not found");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_line:" + id}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${stfTradeIdentityLockKey({ tenantId, holding: initial })}))`);
  const [holding] = await tx.select().from(equityLineHoldings).where(scope).for("update");
  if (!holding) throw new StockRemovalError(409, "The holding was already removed. Refresh the list.");
  if (holding.name !== initial.name || holding.entityName !== initial.entityName)
    throw new StockRemovalError(409, "The holding changed. Refresh before removing it.");
  const history = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_line"),
    eq(holdingCorrections.holdingId, id),
  )).orderBy(holdingCorrections.version);
  await tx.insert(holdingCorrections).values({
    tenantId, actorUserId: actor, holdingFamily: "equity_line", holdingId: id,
    version: (history.at(-1)?.version || 0) + 1, correctionMode: "REMOVAL",
    beforeValues: { sourceHolding: holding },
    afterValues: { removedFromCurrentHoldings: true, transactionHistoryRetained: true },
    reason: "User removed this Short Term Funds entry from current holdings. Source and transaction evidence retained. No sale or proceeds recorded.",
  });
  await tx.delete(equityLineHoldings).where(scope);
  return { id };
}