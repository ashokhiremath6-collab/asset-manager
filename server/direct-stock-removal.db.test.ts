import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { users, tenants, entities, portfolios, snapshots, equityHoldings, tradeTransactions, holdingCorrections } from "@shared/schema";
import { removeDirectStockHolding } from "./direct-stock-removal";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import { selectNewestDirectEquityHoldings } from "../client/src/lib/direct-equity-consolidation";

after(() => pool.end());

test("stock removal is owner-scoped, archives exact evidence, excludes old flows, preserves owner tombstones and permits a fresh position", async () => {
  const rollback = new Error("rollback fixture");
  await assert.rejects(db.transaction(async tx => {
    const tag = `stock-removal-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "fixture-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner] = await tx.insert(entities).values({ tenantId: tenant.id, userId: user.id, name: "Other owner" }).returning();
    const [portfolio] = await tx.insert(portfolios).values({ tenantId: tenant.id, userId: user.id, name: tag, type: "DIRECT_EQUITY" }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-15", totalValue: 3600 }).returning();
    const [original, other] = await tx.insert(equityHoldings).values([
      { snapshotId: snapshot.id, companyName: "Example security", quantity: 1800, purchaseValue: 1700, currentValue: 1800, purchaseDate: "2026-08-25" },
      { snapshotId: snapshot.id, companyName: "Example security", entityId: owner.id, quantity: 1800, purchaseValue: 1750, currentValue: 1800 },
    ]).returning();
    const [oldTrade, otherTrade] = await tx.insert(tradeTransactions).values([
      { tenantId: tenant.id, portfolioId: portfolio.id, appliedHoldingId: original.id, name: original.companyName, action: "BUY", quantity: 1800, amount: 1700, tradeDate: "2026-08-25" },
      { tenantId: tenant.id, portfolioId: portfolio.id, appliedHoldingId: other.id, entityId: owner.id, name: other.companyName, action: "BUY", quantity: 1800, amount: 1750, tradeDate: "2026-08-25" },
    ]).returning();
    const expected = { expectedVersion: 0, expectedQuantity: 1800, expectedEntityId: null, expectedName: original.companyName };
    await assert.rejects(removeDirectStockHolding(tx, crypto.randomUUID(), user.id, original.id, expected), /not found/);
    await assert.rejects(removeDirectStockHolding(tx, tenant.id, user.id, original.id, { ...expected, expectedQuantity: 1 }), /changed/);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, original.id))).length, 0);
    const result = await removeDirectStockHolding(tx, tenant.id, user.id, original.id, expected);
    assert.equal(result.archivedTransactionCount, 1);
    await assert.rejects(removeDirectStockHolding(tx, tenant.id, user.id, original.id, expected), /already been removed/);
    const rows = await storage.getHoldingsBySnapshot(snapshot.id, tx);
    const marker = rows.find(row => row.id === original.id)!;
    assert.equal(isRemovedStockHolding(marker), true);
    assert.equal(marker.currentValue, 0);
    assert.deepEqual(rows.find(row => row.id === other.id), other);
    assert.equal((await tx.select().from(snapshots).where(eq(snapshots.id, snapshot.id)))[0].totalValue, 1800);
    const [archive] = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, original.id));
    assert.equal((archive.beforeValues.sourceHolding as any).purchaseValue, 1700);
    assert.deepEqual((archive.afterValues.archivedTransactionIds as string[]), [oldTrade.id]);
    assert.equal((await tx.select().from(tradeTransactions)).length, 2, "source transactions are not deleted");
    assert.deepEqual((await storage.getTradeTransactions(tenant.id, tx)).map(row => row.id), [otherTrade.id]);
    assert.equal(await storage.getTradeTransaction(oldTrade.id, tx), undefined, "archived transactions cannot be edited as active entries");
    const oldSnapshot = { id: "older", asOfDate: "2026-08-25" };
    const entries = [{ latest: snapshot, holdings: rows }, { latest: oldSnapshot, holdings: [original] }];
    const selected = selectDashboardSnapshotForScope(portfolio, entries, null, false);
    assert.deepEqual(selected?.holdings.map(row => row.id), [other.id], "older unassigned position must not reappear");
    const client = selectNewestDirectEquityHoldings(entries.map(entry => ({
      snapshotId: entry.latest.id, snapshotDate: entry.latest.asOfDate, holdings: entry.holdings,
      portfolioId: portfolio.id, portfolioName: portfolio.name,
    })), () => true);
    assert.deepEqual(client.map(row => row.id), [other.id]);
    const [fresh] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, companyName: original.companyName, quantity: 100, purchaseValue: 200, currentValue: 210,
    }).returning();
    const [freshTrade] = await tx.insert(tradeTransactions).values({
      tenantId: tenant.id, portfolioId: portfolio.id, appliedHoldingId: fresh.id,
      name: original.companyName, action: "BUY", quantity: 100, amount: 200, tradeDate: "2026-09-15",
    }).returning();
    const working = await storage.getTradeTransactions(tenant.id, tx);
    assert.deepEqual(new Set(working.map(row => row.id)), new Set([otherTrade.id, freshTrade.id]));
    throw rollback;
  }), error => error === rollback);
});