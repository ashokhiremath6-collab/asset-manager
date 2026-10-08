import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tenants, tradeTransactions, users } from "@shared/schema";
import { flexiOctoberPurchase as f, flexiPriorPurchases } from "./approved-flexi-october-purchase";
import { applyApprovedFlexiOctoberPurchase } from "./approved-flexi-october-purchase-routes";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";

after(() => pool.end());
const nav = () => ({ nav: 2000, date: new Date().toLocaleDateString("en-GB", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
}).replaceAll(" ", "-") });

async function fixture(callback: (tx: any, userId: string, otherId: string) => Promise<void>) {
  const rollback = new Error("rollback synthetic October purchase fixture");
  try {
    await db.transaction(async tx => {
      const userId = randomUUID(), otherId = randomUUID();
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${f.tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
      await tx.insert(users).values({ id: userId, username: `flexi-test-${userId}`, password: "test-only" });
      await tx.insert(tenants).values({ id: f.tenantId, name: "Synthetic workspace", slug: `flexi-${userId}` }).onConflictDoNothing();
      await tx.insert(entities).values({ id: f.entityId, tenantId: f.tenantId, userId, name: "Synthetic owner" }).onConflictDoNothing();
      await tx.insert(portfolios).values({ id: f.portfolioId, tenantId: f.tenantId, entityId: f.entityId,
        name: f.name, type: "MUTUAL_FUND", currency: "INR", userId });
      await tx.insert(snapshots).values({ id: f.snapshotId, portfolioId: f.portfolioId,
        asOfDate: "04-Sep-2026", totalValue: 8163.503526 });
      await tx.insert(equityHoldings).values([
        { id: f.holdingId, snapshotId: f.snapshotId, entityId: f.entityId, companyName: f.name,
          accountId: f.accountId, isin: f.isin, quantity: f.beforeQuantity, purchaseValue: f.beforeCost,
          currentValue: 8163.503526, marketPrice: 2064.619 },
        { id: otherId, snapshotId: f.snapshotId, entityId: f.entityId, companyName: f.name,
          accountId: "different-folio", isin: f.isin, quantity: 20, purchaseValue: 30000, currentValue: 40000 },
      ]);
      await tx.insert(holdingCorrections).values({ tenantId: f.tenantId, holdingId: f.holdingId,
        holdingFamily: "equity_holding", correctionMode: "OVERLAY", version: 1,
        beforeValues: {}, afterValues: { purchaseDate: "2026-06-08" }, reason: "Existing date correction", actorUserId: userId });
      await tx.insert(tradeTransactions).values(flexiPriorPurchases.map(p => ({
        tenantId: f.tenantId, id: p.id, portfolioId: f.portfolioId, entityId: f.entityId,
        name: f.name, action: "BUY", quantity: p.quantity, amount: p.amount,
        tradeDate: p.date, currency: "INR", entryMode: p.mode, appliedHoldingId: f.holdingId,
      })));
      await tx.insert(tradeTransactions).values({ tenantId: f.tenantId, portfolioId: f.portfolioId,
        entityId: f.entityId, name: f.name, accountId: "different-folio", isin: f.isin, action: "BUY",
        tradeDate: f.tradeDate, quantity: 2, amount: 4000, appliedHoldingId: otherId });
      await callback(tx, userId, otherId);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
}
const priorRows = (tx: any) => tx.select().from(tradeTransactions).where(and(
  eq(tradeTransactions.tenantId, f.tenantId), eq(tradeTransactions.appliedHoldingId, f.holdingId)));

test("approved October purchase appends once, atomically adds its balance, and preserves earlier source and other folios", async () => fixture(async (tx, userId, otherId) => {
  const before = await priorRows(tx);
  const [sourceBefore] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId));
  const [otherBefore] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId));
  const result = await applyApprovedFlexiOctoberPurchase(tx, f.tenantId, userId, nav());
  assert.equal(result.applied, true);
  const after = await priorRows(tx);
  assert.equal(after.length, 5);
  assert.deepEqual(after.filter((r: any) => before.some((b: any) => b.id === r.id)), before);
  const added = after.find((r: any) => r.sourceReference === f.id);
  assert.equal(Math.fround(added.quantity), Math.fround(f.quantity));
  assert.equal(Math.fround(added.amount), Math.fround(f.amount));
  assert.equal(Math.fround(added.price), Math.fround(f.price));
  assert.equal(added.tradeDate, f.tradeDate);
  assert.equal(added.grossAmount, null, "Do not invent gross cash or a fee");
  assert.equal(added.sourceFileHash, f.workbookHash);
  const [sourceAfter] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId));
  assert.deepEqual(sourceAfter, sourceBefore, "Original reconciled snapshot is unchanged");
  const corrections = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, f.holdingId))
    .orderBy(holdingCorrections.version);
  const effective = applyHoldingCorrectionOverlay(sourceAfter, corrections, "equity_holding");
  assert.equal(effective.quantity, 4.970);
  assert.equal(effective.purchaseValue, f.beforeCost + f.amount);
  assert.equal(effective.currentValue, 4.970 * 2000);
  assert.equal(effective.purchaseDate, "2026-06-08");
  assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId)))[0], otherBefore);
  await applyApprovedFlexiOctoberPurchase(tx, f.tenantId, userId, { nav: 0, date: "invalid" });
  assert.equal((await priorRows(tx)).length, 5, "Receipt makes repeat application harmless even without a new NAV");
}));

test("wrong workspace, stale NAV and changed history fail without adding a transaction", async () => fixture(async (tx, userId) => {
  await assert.rejects(() => applyApprovedFlexiOctoberPurchase(tx, randomUUID(), userId, nav()), /workspace/);
  await assert.rejects(() => applyApprovedFlexiOctoberPurchase(tx, f.tenantId, userId,
    { nav: 2000, date: "2026-09-01" }), /fresh dated NAV/);
  await tx.update(tradeTransactions).set({ amount: 1 }).where(eq(tradeTransactions.id, flexiPriorPurchases[0].id));
  await assert.rejects(() => applyApprovedFlexiOctoberPurchase(tx, f.tenantId, userId, nav()), /history changed/);
  assert.equal((await priorRows(tx)).length, 4);
}));

test("an audit-write failure rolls back the newly appended transaction", async () => fixture(async (tx, userId) => {
  await tx.execute(sql`SAVEPOINT before_approved_purchase`);
  const failingTx = new Proxy(tx, { get(target, key) {
    if (key === "insert") return (table: unknown) => {
      if (table === holdingCorrections) throw new Error("forced audit failure");
      return target.insert(table);
    };
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  } });
  await assert.rejects(() => applyApprovedFlexiOctoberPurchase(failingTx, f.tenantId, userId, nav()), /forced audit failure/);
  await tx.execute(sql`ROLLBACK TO SAVEPOINT before_approved_purchase`);
  assert.equal((await priorRows(tx)).length, 4);
  assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, f.holdingId))).length, 1);
}));
