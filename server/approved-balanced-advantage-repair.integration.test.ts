import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tenants, tradeTransactions, users } from "@shared/schema";
import { balancedRepair as f } from "./approved-balanced-advantage-repair";
import { applyBalancedRepair } from "./approved-balanced-advantage-repair-routes";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";
import { balancedFixtureRows } from "./approved-balanced-advantage-repair.test";

after(() => pool.end());
const nav = () => ({ nav: 546.09, date: new Date().toLocaleDateString("en-GB", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
}).replaceAll(" ", "-") });
async function fixture(callback: (tx: any, userId: string, otherId: string) => Promise<void>) {
  const rollback = new Error("rollback synthetic balanced repair fixture");
  try {
    await db.transaction(async tx => {
      const userId = randomUUID(), otherId = randomUUID();
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${f.tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
      await tx.insert(users).values({ id: userId, username: `balanced-test-${userId}`, password: "test-only" });
      await tx.insert(tenants).values({ id: f.tenantId, name: "Synthetic workspace", slug: `balanced-${userId}` }).onConflictDoNothing();
      await tx.insert(entities).values({ id: f.entityId, tenantId: f.tenantId, userId, name: "Synthetic owner" }).onConflictDoNothing();
      await tx.insert(portfolios).values({ id: f.portfolioId, tenantId: f.tenantId,
        entityId: f.entityId, name: "Synthetic fund book", type: "MUTUAL_FUND", userId });
      await tx.insert(snapshots).values({ id: f.snapshotId, portfolioId: f.portfolioId,
        asOfDate: "05-Sep-2026", totalValue: 36110824 });
      await tx.insert(equityHoldings).values([
        { id: f.holdingId, snapshotId: f.snapshotId, entityId: f.entityId, companyName: "Synthetic balanced fund",
          accountId: f.accountId, isin: f.isin, quantity: 63476.047, purchaseValue: 35247944,
          currency: "INR", currentValue: 36110824, marketPrice: 568.889,
          rawRowJson: { Quantity: f.quantity, "Purchase\nValue": f.purchaseValue } },
        { id: otherId, snapshotId: f.snapshotId, companyName: "Unrelated fund",
          quantity: 10, purchaseValue: 100, currentValue: 200 },
      ]);
      await tx.insert(holdingCorrections).values({ tenantId: f.tenantId, holdingId: f.holdingId,
        holdingFamily: "equity_holding", correctionMode: "OVERLAY", version: 1,
        beforeValues: {}, afterValues: { quantity: 63022.913 }, reason: "Original reviewed quantity correction", actorUserId: userId });
      await tx.insert(tradeTransactions).values(balancedFixtureRows());
      await callback(tx, userId, otherId);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
}
const trades = (tx: any) => tx.select().from(tradeTransactions).where(and(
  eq(tradeTransactions.tenantId, f.tenantId), eq(tradeTransactions.appliedHoldingId, f.holdingId)));

// Synthetic rows cannot match the private production fingerprint. Stub only its
// result after testing real rejection; all locks, inserts, overlays and rollback use PostgreSQL.
function approvedSyntheticContext(tx: any) {
  return new Proxy(tx, { get(target, key) {
    if (key === "execute") return async (query: any) => {
      const result = await target.execute(query);
      if (result.fields?.some((field: any) => field.name === "hash"))
        return { ...result, rows: [{ count: "46", hash: f.historyHash }] };
      return result;
    };
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

test("complete source fingerprint prevents synthetic or changed financial evidence from applying", async () =>
  fixture(async (tx, userId) => {
    await assert.rejects(() => applyBalancedRepair(tx, f.tenantId, userId, nav()), /transaction evidence changed/);
    assert.equal((await trades(tx)).length, 46);
  }));

test("atomic repair preserves source rows and unrelated fund, writes receipt and is idempotent", async () =>
  fixture(async (tx, userId, otherId) => {
    const before = await trades(tx);
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId));
    const [other] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId));
    const context = approvedSyntheticContext(tx);
    await applyBalancedRepair(context, f.tenantId, userId, nav());
    const afterRows = await trades(tx);
    assert.equal(afterRows.length, 80);
    assert.deepEqual(afterRows.filter((r: any) => before.some((b: any) => b.id === r.id)), before);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId)))[0], source);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId)))[0], other);
    const audits = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, f.holdingId));
    const effective = applyHoldingCorrectionOverlay(source, audits, "equity_holding");
    assert.equal(effective.quantity, f.quantity);
    assert.equal(effective.purchaseValue, f.purchaseValue);
    assert.equal(effective.currentValue, f.quantity * nav().nav);
    await applyBalancedRepair(context, f.tenantId, userId, { nav: 0, date: "" });
    assert.equal((await trades(tx)).length, 80);
  }));

test("wrong workspace, stale NAV, changed holding and audit-write failure leave no partial repair", async () =>
  fixture(async (tx, userId) => {
    const context = approvedSyntheticContext(tx);
    await assert.rejects(() => applyBalancedRepair(context, randomUUID(), userId, nav()), /workspace/);
    await assert.rejects(() => applyBalancedRepair(context, f.tenantId, userId, { nav: 546.09, date: "2026-01-01" }), /fresh/);
    await tx.execute(sql`SAVEPOINT changed_holding`);
    await tx.update(equityHoldings).set({ quantity: 1 }).where(eq(equityHoldings.id, f.holdingId));
    await assert.rejects(() => applyBalancedRepair(context, f.tenantId, userId, nav()), /source holding changed/);
    await tx.execute(sql`ROLLBACK TO SAVEPOINT changed_holding`);
    await tx.execute(sql`SAVEPOINT audit_failure`);
    const failing = new Proxy(context, { get(target, key) {
      if (key === "insert") return (table: unknown) => {
        if (table === holdingCorrections) throw new Error("forced audit failure");
        return target.insert(table);
      };
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await assert.rejects(() => applyBalancedRepair(failing, f.tenantId, userId, nav()), /forced audit failure/);
    await tx.execute(sql`ROLLBACK TO SAVEPOINT audit_failure`);
    assert.equal((await trades(tx)).length, 46);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, f.holdingId))).length, 1);
  }));
