// Forced-failure test: a manual trade's holding mutation, snapshot total
// update, and trade_transactions ledger insert must commit or roll back
// TOGETHER. If the server dies (or any write fails) mid-trade, there must be
// no half-recorded trade — otherwise realised gains are silently understated.
//
// Run with: npx tsx --test server/tradeLedgerRollback.test.ts
//
// The test replays the exact write sequence the manual-transaction route runs
// inside withTenantDbContext (the same helper the route uses), forcing a
// failure at the final ledger insert, and asserts the holding and snapshot
// total are untouched and no ledger row exists. A success-path run then
// verifies all three writes land together.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { storage } from "./storage";
import { withTenantDbContext } from "./tenantContext";
import {
  users, tenants, tenantMembers, portfolios, snapshots, equityHoldings, tradeTransactions,
} from "@shared/schema";
import { eq } from "drizzle-orm";

const TAG = `rollback-test-${Date.now()}`;
let userId: string, tenantId: string, portfolioId: string, snapshotId: string, holdingId: string;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [p] = await db.insert(portfolios).values({ name: TAG, type: "DIRECT_EQUITY", currency: "INR", tenantId }).returning();
  portfolioId = p.id;
  const [s] = await db.insert(snapshots).values({ portfolioId, asOfDate: "07-Aug-2026", sourceName: "test", totalValue: 1000 }).returning();
  snapshotId = s.id;
  const [h] = await db.insert(equityHoldings).values({
    snapshotId, companyName: `${TAG}-co`, quantity: 10, avgCost: 100,
    purchaseValue: 1000, marketPrice: 100, currentValue: 1000,
  }).returning();
  holdingId = h.id;
});

after(async () => {
  // Clean up in FK order; ledger rows reference the tenant.
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
  await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

// Replays the route's SELL sequence: mutate holding → recompute snapshot
// total → insert ledger row. `failAtLedger` simulates a crash between the
// holding write and the ledger insert.
async function runSell(qty: number, price: number, failAtLedger: boolean) {
  return withTenantDbContext(userId, tenantId, async (tx) => {
    const existing = (await storage.getHoldingsBySnapshot(snapshotId, tx)).find(h => h.id === holdingId)!;
    const newQty = (existing.quantity || 0) - qty;
    const ratio = newQty / (existing.quantity || 1);
    await storage.updateHolding(existing.id, {
      quantity: newQty,
      purchaseValue: (existing.purchaseValue || 0) * ratio,
      currentValue: newQty * price,
    }, tx);
    const after_ = await storage.getHoldingsBySnapshot(snapshotId, tx);
    await storage.updateSnapshotTotalValue(snapshotId, after_.reduce((s, h) => s + (h.currentValue || 0), 0), tx);
    if (failAtLedger) throw new Error("simulated crash before ledger insert");
    await storage.createTradeTransaction({
      tenantId, portfolioId, portfolioName: TAG, portfolioType: "DIRECT_EQUITY",
      action: "SELL", name: existing.companyName, assetType: "equity",
      quantity: qty, price, amount: qty * price,
      avgCostAtSale: existing.avgCost, realizedGain: (price - (existing.avgCost || 0)) * qty,
      currency: "INR", tradeDate: "2026-08-07",
    }, tx);
  });
}

test("forced failure before ledger insert rolls back the holding and snapshot writes", async () => {
  await assert.rejects(() => runSell(4, 120, true), /simulated crash/);

  const [h] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal(h.quantity, 10, "holding quantity must be unchanged after rollback");
  assert.equal(h.currentValue, 1000, "holding value must be unchanged after rollback");
  const [s] = await db.select().from(snapshots).where(eq(snapshots.id, snapshotId));
  assert.equal(s.totalValue, 1000, "snapshot total must be unchanged after rollback");
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 0, "no ledger row may exist after rollback");
});

test("success path commits holding, snapshot total, and ledger row together", async () => {
  await runSell(4, 120, false);

  const [h] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal(h.quantity, 6);
  const [s] = await db.select().from(snapshots).where(eq(snapshots.id, snapshotId));
  assert.equal(s.totalValue, 6 * 120);
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 1, "exactly one ledger row after a completed trade");
  assert.equal(ledger[0].realizedGain, (120 - 100) * 4);
});
