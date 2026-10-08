import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, tenants, entities, portfolios, snapshots, equityHoldings,
  holdingCorrections, tradeTransactions } from "@shared/schema";
import { approvedFund as f } from "./approved-fund-restoration";
import { approvedFundRows } from "./test-fixtures/approved-fund-restoration";
import { applyApprovedFundRestoration, registerApprovedFundRestorationRoutes } from "./approved-fund-restoration-routes";
import { resolveInvestmentPositionLinks } from "./investment-position-links";
import express from "express";
import { storage } from "./storage";

after(() => pool.end());
const nav = () => ({ nav: 40, date: new Date().toLocaleDateString("en-GB",
  { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).replaceAll(" ", "-") });

/** All fixture writes, including successful repairs, are rolled back. Never uses production. */
async function fixture(callback: (tx: any, userId: string, otherId: string) => Promise<void>) {
  const rollback = new Error("rollback integration fixture");
  try {
    await db.transaction(async tx => {
      const userId = randomUUID(), otherId = randomUUID();
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${f.tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
      await tx.insert(users).values({ id: userId, username: `repair-test-${userId}`, password: "test-only" });
      await tx.insert(tenants).values({ id: f.tenantId, name: "Repair fixture",
        slug: `repair-fixture-${userId}` }).onConflictDoNothing();
      await tx.insert(entities).values({ id: f.entityId, name: "Synthetic test owner",
        tenantId: f.tenantId, userId }).onConflictDoNothing();
      await tx.insert(portfolios).values({ id: f.sourcePortfolioId, name: "Synthetic source",
        tenantId: f.tenantId, userId, entityId: f.entityId, type: "MUTUAL_FUND" }).onConflictDoNothing();
      await tx.insert(snapshots).values({ id: f.sourceSnapshotId, portfolioId: f.sourcePortfolioId,
        asOfDate: "2026-09-04", totalValue: 1000, sourceName: "Retained source evidence" }).onConflictDoNothing();
      await tx.insert(equityHoldings).values({ id: otherId, snapshotId: f.sourceSnapshotId,
        companyName: "Unrelated reconciled fixture", entityId: f.entityId,
        quantity: 100, purchaseValue: 1000, currentValue: 1000 });
      await tx.insert(holdingCorrections).values({ tenantId: f.tenantId,
        holdingFamily: "equity_holding", holdingId: f.holdingId, version: 1, correctionMode: "OVERLAY",
        beforeValues: { positionId: f.positionId, snapshotId: f.sourceSnapshotId, entityId: f.entityId },
        afterValues: { isin: f.isin, accountId: f.accountId },
        reason: "Synthetic retained identity evidence", actorUserId: userId }).onConflictDoNothing();
      await tx.insert(tradeTransactions).values(approvedFundRows().map(r => ({
        ...r, name: f.name, portfolioType: "MUTUAL_FUND", assetType: "mutual_fund",
      }))).onConflictDoNothing();
      await callback(tx, userId, otherId);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
}
const ledger = (tx: any) => tx.select().from(tradeTransactions).where(and(
  eq(tradeTransactions.tenantId, f.tenantId), eq(tradeTransactions.appliedHoldingId, f.holdingId)));
const restored = (tx: any) => tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId));

test("atomic restoration, immutable evidence, explicit association and idempotent repeat", async () => {
  await fixture(async (tx, userId, otherId) => {
    const originalLedger = await ledger(tx);
    const [otherBefore] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId));
    const [snapshotBefore] = await tx.select().from(snapshots).where(eq(snapshots.id, f.sourceSnapshotId));
    const result = await applyApprovedFundRestoration(tx, f.tenantId, userId, nav());
    assert.equal(result.applied, true);
    const [h] = await restored(tx);
    assert.equal(h.quantity, 40400);
    assert.equal(h.purchaseValue, 881459.94);
    assert.equal(h.currentValue, 1616000);
    assert.equal(h.irr, null);
    assert.equal(h.needsReview, true);
    assert.deepEqual(await ledger(tx), originalLedger);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId)))[0], otherBefore);
    assert.deepEqual((await tx.select().from(snapshots).where(eq(snapshots.id, f.sourceSnapshotId)))[0], snapshotBefore);
    const current = [{ ...h, portfolioId: result.applicable && result.portfolioId }];
    const links = await resolveInvestmentPositionLinks(tx, f.tenantId, current, originalLedger, false);
    assert.ok(links.every(r => r.portfolioId === current[0].portfolioId && !r.positionLinkBlocked));
    const again = await applyApprovedFundRestoration(tx, f.tenantId, userId, nav());
    assert.deepEqual(again, result);
    assert.equal((await restored(tx)).length, 1);
    assert.equal((await tx.select().from(holdingCorrections).where(and(
      eq(holdingCorrections.tenantId, f.tenantId), eq(holdingCorrections.holdingId, f.holdingId)))).length, 2);
  });
});
test("failed final audit insert rolls back portfolio, snapshot and position together", async () => {
  await fixture(async (tx, userId) => {
    await tx.execute(sql`SAVEPOINT repair_test`);
    const failing = new Proxy(tx, { get(target, property) {
      if (property === "insert") return (table: any) => table === holdingCorrections
        ? { values() { throw new Error("forced final audit failure"); } } : target.insert(table);
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await assert.rejects(() => applyApprovedFundRestoration(failing, f.tenantId, userId, nav()),
      /forced final audit failure/);
    await tx.execute(sql`ROLLBACK TO SAVEPOINT repair_test`);
    assert.equal((await restored(tx)).length, 0);
    assert.equal((await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, f.tenantId),
      eq(portfolios.provenance, "APPROVED_INTEGRITY_REPAIR")))).length, 0);
    assert.equal((await ledger(tx)).length, 22);
  });
});
test("an existing matching position cannot be duplicated or overwritten", async () => {
  await fixture(async (tx, userId, otherId) => {
    await tx.update(equityHoldings).set({ isin: f.isin, accountId: f.accountId })
      .where(eq(equityHoldings.id, otherId));
    const before = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId));
    await assert.rejects(() => applyApprovedFundRestoration(tx, f.tenantId, userId, nav()), /must not be duplicated/);
    assert.equal((await restored(tx)).length, 0);
    assert.deepEqual(await tx.select().from(equityHoldings).where(eq(equityHoldings.id, otherId)), before);
  });
});
test("changed history, stale NAV and wrong workspace all fail before creating a position", async () => {
  await fixture(async (tx, userId) => {
    await assert.rejects(() => applyApprovedFundRestoration(tx, "other-workspace", userId, nav()), /not approved/);
    await assert.rejects(() => applyApprovedFundRestoration(tx, f.tenantId, userId,
      { nav: 40, date: "01-Jan-2000" }), /fresh dated NAV/);
    await tx.update(tradeTransactions).set({ amount: 99999 })
      .where(eq(tradeTransactions.id, "6487aebc-1f2f-499b-8bd1-009014512ed2"));
    await assert.rejects(() => applyApprovedFundRestoration(tx, f.tenantId, userId, nav()), /history changed/);
    assert.equal((await restored(tx)).length, 0);
  });
});

test("HTTP execution denies unauthenticated callers, viewers and other workspaces before any repair", async () => {
  let signedIn = false, tenantId = f.tenantId, role = "viewer";
  mock.method(storage, "getTenantsForUser", async () => [{ id: tenantId }]);
  mock.method(storage, "getTenantMember", async () => ({ role, status: "active" }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => signedIn) as any;
    req.user = { id: "synthetic-http-user" } as any;
    next();
  });
  registerApprovedFundRestorationRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/api/portfolio-integrity/digital-india-restoration`;
  try {
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    signedIn = true;
    assert.equal((await fetch(url, { method: "POST" })).status, 403);
    tenantId = "another-workspace"; role = "owner";
    assert.equal((await fetch(url, { method: "POST" })).status, 404);
  } finally {
    mock.restoreAll();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
