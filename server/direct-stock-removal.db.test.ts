import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { users, tenants, entities, portfolios, snapshots, equityHoldings, equityLineHoldings, tradeTransactions, holdingCorrections } from "@shared/schema";
import { removeShortTermFund } from "./short-term-fund-removal";
import { removeDirectStockHolding } from "./direct-stock-removal";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import { selectNewestDirectEquityHoldings } from "../client/src/lib/direct-equity-consolidation";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

after(() => pool.end());

test("MF and Short Term Fund entries can both be removed without deleting the STF ledger or another owner", async () => {
  const rollback = new Error("rollback fund-removal fixture");
  await assert.rejects(db.transaction(async tx => {
    const tag = `fund-removal-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "fixture-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner] = await tx.insert(entities).values({ tenantId: tenant.id, userId: user.id, name: "Test owner" }).returning();
    const [portfolio] = await tx.insert(portfolios).values({ tenantId: tenant.id, userId: user.id, name: tag, type: "MUTUAL_FUND", entityId: owner.id }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-05", totalValue: 156882 }).returning();
    const [mf] = await tx.insert(equityHoldings).values({ snapshotId: snapshot.id, companyName: "Test Overnight Fund", quantity: 38.759, currentValue: 156882 }).returning();
    const [stf, other] = await tx.insert(equityLineHoldings).values([
      { tenantId: tenant.id, userId: user.id, bucket: "STF", name: mf.companyName, entityName: owner.name, quantity: 9035.45, currentValue: 36200000 },
      { tenantId: tenant.id, userId: user.id, bucket: "STF", name: mf.companyName, entityName: "Other owner", quantity: 100, currentValue: 400000 },
    ]).returning();
    const [trade] = await tx.insert(tradeTransactions).values({ tenantId: tenant.id, entityId: owner.id,
      portfolioType: "SHORT_TERM_FUNDS", appliedHoldingId: stf.id, action: "BUY", name: stf.name,
      quantity: 8996.7, tradeDate: "2026-04-15" }).returning();
    await removeDirectStockHolding(tx, tenant.id, user.id, mf.id, {
      expectedVersion: 0, expectedQuantity: 38.759, expectedEntityId: owner.id, expectedName: mf.companyName,
    });
    const rows = await storage.getHoldingsBySnapshot(snapshot.id, tx);
    const selected = selectDashboardSnapshotForScope(portfolio, [
      { latest: snapshot, holdings: rows },
      { latest: { ...snapshot, id: "old", asOfDate: "2026-08-01" }, holdings: [mf] },
    ], null, false);
    assert.equal(selected?.holdings.length, 0, "old MF snapshot must not reappear");
    assert.deepEqual((await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, stf.id)))[0], stf);
    await assert.rejects(removeShortTermFund(tx, crypto.randomUUID(), user.id, stf.id), /not found/);
    await removeShortTermFund(tx, tenant.id, user.id, stf.id);
    assert.equal((await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, stf.id))).length, 0);
    assert.deepEqual((await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, other.id)))[0], other);
    assert.deepEqual(await storage.getTradeTransaction(trade.id, tx), trade);
    const audits = await tx.select().from(holdingCorrections);
    assert.equal(audits.filter(row => row.correctionMode === "REMOVAL").length, 2);
    assert.equal((audits.find(row => row.holdingId === stf.id)!.beforeValues.sourceHolding as any).quantity, stf.quantity);
    await assert.rejects(removeShortTermFund(tx, tenant.id, user.id, stf.id), /not found/);
    throw rollback;
  }), error => error === rollback);
});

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
    assert.deepEqual((await tx.select({ id: tradeTransactions.id }).from(tradeTransactions)
      .where(eq(tradeTransactions.tenantId, tenant.id))).map(row => row.id).sort(),
      [oldTrade.id, otherTrade.id].sort(), "source transactions are not deleted");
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

test("removal retains a retired cross-position chain and protects a live other-owner trade", async () => {
  const rollback = new Error("rollback linked-history fixture");
  await assert.rejects(db.transaction(async tx => {
    const tag = `removal-lineage-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "fixture-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner] = await tx.insert(entities).values({ tenantId: tenant.id, userId: user.id, name: "Other owner" }).returning();
    const [portfolio] = await tx.insert(portfolios).values({ tenantId: tenant.id, userId: user.id, name: tag, type: "DIRECT_EQUITY" }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-15", totalValue: 3600 }).returning();
    const [selected, other] = await tx.insert(equityHoldings).values([
      { snapshotId: snapshot.id, companyName: "Sealmatic", quantity: 1800, currentValue: 1800 },
      { snapshotId: snapshot.id, companyName: "Sealmatic", entityId: owner.id, quantity: 1800, currentValue: 1800 },
    ]).returning();
    const base = { tenantId: tenant.id, portfolioId: portfolio.id, name: "Sealmatic", action: "BUY", quantity: 1800, amount: 1800, tradeDate: "2026-08-25" };
    const [original] = await tx.insert(tradeTransactions).values(base).returning();
    const [undo, foreign] = await tx.insert(tradeTransactions).values([
      { ...base, action: "SELL", appliedHoldingId: other.id, reversalOfTransactionId: original.id },
      { ...base, entityId: owner.id, appliedHoldingId: selected.id },
    ]).returning();
    const expected = { expectedVersion: 0, expectedQuantity: 1800, expectedEntityId: null, expectedName: "Sealmatic" };
    await assert.rejects(removeDirectStockHolding(tx, tenant.id, user.id, selected.id, expected), /another position or owner/);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, selected.id))).length, 0);
    assert.equal((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, selected.id)))[0].quantity, 1800);
    // Correctly linked foreign position is independent of the retired chain.
    await tx.update(tradeTransactions).set({ appliedHoldingId: other.id }).where(eq(tradeTransactions.id, foreign.id));
    const result = await removeDirectStockHolding(tx, tenant.id, user.id, selected.id, expected);
    assert.equal(result.archivedTransactionCount, 0);
    const [audit] = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, selected.id));
    assert.deepEqual(new Set(audit.afterValues.retainedRetiredTransactionIds as string[]), new Set([original.id, undo.id]));
    const working = await storage.getTradeTransactions(tenant.id, tx);
    assert.equal(working.length, 3, "retired evidence remains intact");
    assert.deepEqual(selectCurrentLedgerVersions(working).map(row => row.id), [foreign.id], "no canceled purchase revives");
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, other.id)))[0], other);
    throw rollback;
  }), error => error === rollback);
});