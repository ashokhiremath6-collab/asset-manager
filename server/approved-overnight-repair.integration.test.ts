import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, ilike, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { entities, equityHoldings, equityLineHoldings, holdingCorrections, portfolios,
  snapshots, tenants, tradeTransactions, users } from "@shared/schema";
import { overnightRepair as f } from "./approved-overnight-repair";
import { applyApprovedOvernightRepair } from "./approved-overnight-repair-routes";
import { approvedOvernightRows } from "./test-fixtures/approved-overnight-repair";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
after(() => pool.end());
const nav = () => ({ nav: 4100, date: new Date().toLocaleDateString("en-GB", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
}).replaceAll(" ", "-") });

/** Development-only, with every fixture and repair write rolled back. */
async function fixture(callback: (tx: any, userId: string, otherId: string) => Promise<void>) {
  const rollback = new Error("rollback reviewed overnight fixture");
  try {
    await db.transaction(async tx => {
      const userId = randomUUID(), otherId = randomUUID();
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${f.tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
      await tx.insert(users).values({ id: userId, username: `overnight-test-${userId}`, password: "test-only" });
      await tx.insert(tenants).values({ id: f.tenantId, name: "Synthetic repair workspace",
        slug: `overnight-test-${userId}` }).onConflictDoNothing();
      await tx.insert(entities).values({ id: f.entityId, tenantId: f.tenantId,
        userId, name: "Synthetic overnight owner" }).onConflictDoNothing();
      const [owner] = await tx.select().from(entities).where(eq(entities.id, f.entityId));
      await tx.insert(portfolios).values({ id: f.sourcePortfolioId, name: "Synthetic fund book",
        tenantId: f.tenantId, entityId: f.entityId, userId, type: "MUTUAL_FUND" }).onConflictDoNothing();
      await tx.insert(snapshots).values([
        { id: "215d43ed-c45b-4b1c-812e-29c43ab4fc82", portfolioId: f.sourcePortfolioId,
          asOfDate: "2026-09-05", createdAt: new Date("2026-09-15T12:00:00Z"), totalValue: 0 },
        { id: f.sourceSnapshotId, portfolioId: f.sourcePortfolioId,
          asOfDate: "2026-09-05", createdAt: new Date("2026-09-15T12:43:42.967Z"), totalValue: 0 },
      ]).onConflictDoNothing();
      await tx.insert(equityHoldings).values({ id: f.zeroHoldingId, snapshotId: f.sourceSnapshotId,
        entityId: f.entityId, companyName: f.name, isin: f.isin, accountId: f.accountId,
        quantity: 0, purchaseValue: 0, currentValue: 0 }).onConflictDoNothing();
      await tx.insert(equityLineHoldings).values({ id: otherId, tenantId: f.tenantId, userId,
        bucket: "STF", entityName: owner.name, name: "Unrelated test fund", isin: "OTHER",
        quantity: 100, purchaseValue: 1000, currentValue: 1100 });
      await tx.insert(holdingCorrections).values({ tenantId: f.tenantId, holdingFamily: "equity_line",
        holdingId: f.removedHoldingId, version: 1, correctionMode: "DIRECT",
        beforeValues: { sourceHolding: { id: f.removedHoldingId, bucket: "STF",
          entityName: owner.name, quantity: 9035.45 } },
        afterValues: { removedFromCurrentHoldings: true, transactionHistoryRetained: true },
        reason: "Synthetic retained removal evidence", actorUserId: userId }).onConflictDoNothing();
      await tx.insert(tradeTransactions).values(approvedOvernightRows()).onConflictDoNothing();
      await callback(tx, userId, otherId);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
}
const history = (tx: any) => tx.select().from(tradeTransactions).where(and(
  eq(tradeTransactions.tenantId, f.tenantId), eq(tradeTransactions.entityId, f.entityId),
  ilike(tradeTransactions.name, "%HDFC Overnight%")));

test("atomic exact history replacement, residual-only restoration and durable idempotency", async () => {
  await fixture(async (tx, userId, otherId) => {
    const before = await history(tx);
    const [unrelated] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, otherId));
    const [zero] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.zeroHoldingId));
    const result = await applyApprovedOvernightRepair(tx, f.tenantId, userId, nav());
    assert.ok(result.applicable && result.applied);
    const [h] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, result.holdingId!));
    assert.equal(Math.fround(h.quantity), Math.fround(38.759));
    assert.equal(Math.fround(h.currentValue), Math.fround(38.759 * 4100));
    assert.ok(Math.abs(h.purchaseValue - f.cashPaid / f.purchaseUnits * f.quantity) < 0.02);
    assert.equal(h.irrPct, null);
    const afterRows = await history(tx);
    assert.equal(afterRows.length, 133);
    assert.deepEqual(afterRows.filter((r: any) => before.some((b: any) => b.id === r.id))
      .sort((a: any, b: any) => a.id.localeCompare(b.id)),
    before.sort((a: any, b: any) => a.id.localeCompare(b.id)));
    const active = selectCurrentLedgerVersions(afterRows) as any[];
    assert.equal(active.length, 41);
    assert.equal(active.filter(r => r.action === "BUY").length, 1);
    assert.equal(active.filter(r => r.action === "SWITCH_OUT").length, 40);
    assert.ok(active.every(r => r.appliedHoldingId === h.id && r.isin === f.isin && r.accountId === f.accountId));
    assert.ok(active.filter(r => r.action === "SWITCH_OUT").every(r =>
      r.amount === 900000 && r.switchPairId === null && r.switchLinkState === "UNLINKED"));
    assert.ok(Math.abs(active.reduce((sum, r) => sum + (r.action === "BUY" ? r.quantity : -r.quantity), 0) - 38.759) < 0.002);
    assert.equal(active.filter(r => r.tradeDate === "2026-05-25").length, 1);
    assert.equal(active.filter(r => r.tradeDate === "2026-05-26").length, 1);
    assert.equal(active.filter(r => r.tradeDate === "2026-05-28").length, 1);
    assert.deepEqual((await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, otherId)))[0], unrelated);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.zeroHoldingId)))[0], zero);
    assert.deepEqual(await applyApprovedOvernightRepair(tx, f.tenantId, userId, nav()), result);
    assert.equal((await history(tx)).length, 133);
    // A later position removal must not allow the same repair to be executed a second time.
    await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.id, h.id));
    assert.deepEqual(await applyApprovedOvernightRepair(tx, f.tenantId, userId, nav()), result);
    assert.equal((await history(tx)).length, 133);
  });
});
test("a final audit failure rolls back the restored position and all 82 appended rows", async () => {
  await fixture(async (tx, userId) => {
    await tx.execute(sql`SAVEPOINT overnight_test`);
    const failing = new Proxy(tx, { get(target, property) {
      if (property === "insert") return (table: any) => table === holdingCorrections ?
        { values() { throw new Error("forced final audit failure"); } } : target.insert(table);
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await assert.rejects(() => applyApprovedOvernightRepair(failing, f.tenantId, userId, nav()), /forced final audit/);
    await tx.execute(sql`ROLLBACK TO SAVEPOINT overnight_test`);
    assert.equal((await history(tx)).length, 51);
    assert.equal((await tx.select().from(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, f.tenantId), eq(equityLineHoldings.source, "APPROVED_WORKBOOK_REPAIR")))).length, 0);
  });
});
test("wrong workspace, stale NAV, changed evidence and an existing matching holding cannot be repaired", async () => {
  await fixture(async (tx, userId, otherId) => {
    await assert.rejects(() => applyApprovedOvernightRepair(tx, "other", userId, nav()), /not approved/);
    await assert.rejects(() => applyApprovedOvernightRepair(tx, f.tenantId, userId,
      { nav: 4100, date: "01-Jan-2020" }), /fresh dated NAV/);
    await tx.update(tradeTransactions).set({ amount: 1 }).where(eq(tradeTransactions.id,
      "e837c6fa-0f14-46c8-8864-76bbe86594f9"));
    await assert.rejects(() => applyApprovedOvernightRepair(tx, f.tenantId, userId, nav()), /history changed/);
    await tx.update(tradeTransactions).set({ amount: f.cashPaid }).where(eq(tradeTransactions.id,
      "e837c6fa-0f14-46c8-8864-76bbe86594f9"));
    await tx.update(equityLineHoldings).set({ isin: f.isin }).where(eq(equityLineHoldings.id, otherId));
    await assert.rejects(() => applyApprovedOvernightRepair(tx, f.tenantId, userId, nav()), /already exists/);
    assert.equal((await history(tx)).length, 51);
  });
});
