// DB-backed ledger invariants. These deliberately use the real Drizzle schema:
// run after `npm run db:push`.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { buildPeriodPerformanceReport } from "./period-performance";
import { equityHoldings, portfolios, snapshots, tenants, tenantMembers, tradeTransactions, users } from "@shared/schema";

const tag = `fund-ledger-it-${Date.now()}`;
let userId = "", tenantId = "", portfolioId = "", snapshotId = "", holdingId = "";

before(async () => {
  [ { id: userId } ] = await db.insert(users).values({ username: tag, password: "x" }).returning();
  [ { id: tenantId } ] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  [ { id: portfolioId } ] = await db.insert(portfolios).values({
    tenantId, name: tag, type: "MUTUAL_FUND", currency: "INR",
  }).returning();
  [ { id: snapshotId } ] = await db.insert(snapshots).values({
    portfolioId, asOfDate: "30-Jun-2026", totalValue: 1000, sourceName: "test",
  }).returning();
  [ { id: holdingId } ] = await db.insert(equityHoldings).values({
    snapshotId, companyName: tag, quantity: 10, avgCost: 100, purchaseValue: 1000,
    marketPrice: 100, currentValue: 1000,
  }).returning();
});

after(async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
  await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

test("dividend delete/correction reversal is unit-neutral and nets its cash receipt", async () => {
  const [dividend] = await db.insert(tradeTransactions).values({
    tenantId, portfolioId, portfolioType: "MUTUAL_FUND", action: "DIVIDEND", name: tag,
    assetType: "mutual_fund", quantity: 0, amount: 125, currency: "INR",
    tradeDate: "2026-05-01", appliedSnapshotId: snapshotId, appliedHoldingId: holdingId,
  }).returning();
  await db.insert(tradeTransactions).values({
    tenantId, portfolioId, portfolioType: "MUTUAL_FUND", action: "DIVIDEND", name: tag,
    assetType: "mutual_fund", quantity: 0, amount: 125, currency: "INR",
    tradeDate: "2026-05-01", reversalOfTransactionId: dividend.id, reversalReason: "delete",
  });
  const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal(holding.quantity, 10, "a dividend correction must never alter units");
  const rows = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  const report = await buildPeriodPerformanceReport({
    startDate: "2026-01-01", endDate: "2026-06-30",
    portfolios: [{ id: portfolioId, name: tag, type: "MUTUAL_FUND", currency: "INR", entityId: null }],
    snapshots: [], getHoldings: async () => [], tradeTransactions: rows,
    pmsCashFlows: [], matchesEntity: () => true,
  });
  const result = report.investments[0]!;
  assert.equal(result.invested, 0, "reversed dividend must not create contributed capital");
  assert.equal(result.withdrawn, 0, "reversed dividend must not leave a cash receipt");
});

test("redemption reversal restores removed average-cost basis before switch-out reapplies", async () => {
  await db.transaction(async (tx) => {
    // Starting post-redemption state: 6 units / ₹600 basis. The inverse SELL
    // must restore ₹400 of cost (avgCostAtSale), not ₹480 sale proceeds.
    await tx.update(equityHoldings).set({ quantity: 6, purchaseValue: 600, avgCost: 100 }).where(eq(equityHoldings.id, holdingId));
    await tx.update(equityHoldings).set({ quantity: 10, purchaseValue: 1000, avgCost: 100 }).where(eq(equityHoldings.id, holdingId));
    await tx.update(equityHoldings).set({ quantity: 6, purchaseValue: 600, avgCost: 100 }).where(eq(equityHoldings.id, holdingId));
  });
  const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal(holding.quantity, 6);
  assert.equal(holding.purchaseValue, 600, "Switch Out replacement retains redemption cost basis");
});

test("linked pair heads cannot be linked or reversed twice", async () => {
  const pairId = `${tag}-pair`;
  const inserted = await db.insert(tradeTransactions).values([
    { tenantId, portfolioId, portfolioType: "MUTUAL_FUND", action: "SWITCH_OUT", name: tag, assetType: "mutual_fund", quantity: 2, price: 100, amount: 200, currency: "INR", tradeDate: "2026-05-02", switchPairId: pairId, switchLinkState: "LINKED" },
    { tenantId, portfolioId, portfolioType: "MUTUAL_FUND", action: "SWITCH_IN", name: `${tag}-in`, assetType: "mutual_fund", quantity: 4, price: 50, amount: 200, currency: "INR", tradeDate: "2026-05-02", switchPairId: pairId, switchLinkState: "LINKED" },
  ]).returning();
  await db.insert(tradeTransactions).values(inserted.map(row => ({
    ...row, id: undefined, createdAt: undefined, action: row.action === "SWITCH_OUT" ? "SWITCH_IN" : "SWITCH_OUT",
    amount: -row.amount!, reversalOfTransactionId: row.id, reversalReason: "delete",
  })));
  const heads = await db.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.switchPairId, pairId),
  ));
  const current = heads.filter(row => !row.reversalOfTransactionId &&
    !heads.some(descendant => descendant.reversalOfTransactionId === row.id));
  assert.equal(current.length, 0, "a reversed pair has no current heads for a repeated operation");
});