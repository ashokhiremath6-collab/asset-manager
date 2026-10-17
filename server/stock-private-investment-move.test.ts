import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { assetValuationObservations, entities, equityHoldings, holdingCorrections, manualAssetCashFlows,
  portfolios, privateInvestments, snapshots, tenantMembers, tenants, tradeTransactions, users } from "@shared/schema";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { moveStockToPrivateInvestment, previewStockPrivateInvestmentMove } from "./stock-private-investment-move";

const tag = `stock-private-move-${randomUUID()}`;
const today = "2026-10-17";
let userId = "", tenantId = "", ownerId = "", bookId = "", sourceId = "", peerId = "";
const txFor = <T>(fn: Parameters<typeof withTenantDbContext<T>>[2]) => withTenantDbContext(userId, tenantId, fn);

before(async () => {
  const [user] = await db.insert(users).values({ username: tag, password: "test" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  await txFor(async tx => {
    const [owner, other] = await tx.insert(entities).values([
      { tenantId, userId, name: "Move Owner" }, { tenantId, userId, name: "Other Owner" },
    ]).returning();
    ownerId = owner.id;
    const [book] = await tx.insert(portfolios).values({
      tenantId, userId, name: tag, type: "DIRECT_EQUITY", market: "India", currency: "INR",
    }).returning();
    bookId = book.id;
    const [old, current] = await tx.insert(snapshots).values([
      { portfolioId: bookId, asOfDate: "2026-08-31", totalValue: 450, sourceName: "Earlier statement", fileType: "manual", evidenceKind: "HISTORY_ONLY" },
      { portfolioId: bookId, asOfDate: "2026-09-15", totalValue: 500, sourceName: "Current statement", fileType: "manual" },
    ]).returning();
    sourceId = randomUUID(); peerId = randomUUID();
    await tx.insert(equityHoldings).values([
      { id: sourceId, snapshotId: current.id, companyName: "Jagruti Rehab Centre", entityId: ownerId,
        quantity: 20, avgCost: 11, marketPrice: 20, purchaseValue: 220, currentValue: 400,
        currency: "INR", purchaseDate: "2026-01-01", irr: 12.5 },
      { id: randomUUID(), positionId: sourceId, snapshotId: old.id, companyName: "Jagruti Rehab Centre",
        entityId: ownerId, quantity: 30, purchaseValue: 330, currentValue: 450, currency: "INR" },
      { id: peerId, snapshotId: current.id, companyName: "Jagruti Rehab Centre", entityId: other.id,
        quantity: 10, purchaseValue: 100, currentValue: 100, currency: "INR" },
    ]);
    const [buy] = await tx.insert(tradeTransactions).values({
      tenantId, portfolioId: bookId, entityId: ownerId, appliedHoldingId: sourceId,
      portfolioType: "DIRECT_EQUITY", assetType: "equity", name: "Jagruti Rehab Centre",
      currency: "INR", action: "BUY", tradeDate: "2026-01-01", quantity: 30, amount: 300, entryMode: "HISTORY_ONLY",
    }).returning();
    await tx.insert(tradeTransactions).values([
      { tenantId, portfolioId: bookId, entityId: ownerId, appliedHoldingId: sourceId,
        portfolioType: "DIRECT_EQUITY", assetType: "equity", name: "Jagruti Rehab Centre",
        currency: "INR", action: "SELL", tradeDate: "2026-01-01", quantity: 30, amount: 300,
        entryMode: "HISTORY_ONLY", reversalOfTransactionId: buy.id },
      { tenantId, portfolioId: bookId, entityId: ownerId, appliedHoldingId: sourceId,
        portfolioType: "DIRECT_EQUITY", assetType: "equity", name: "Jagruti Rehab Centre",
        currency: "INR", action: "BUY", tradeDate: "2026-01-01", quantity: 30, amount: 330,
        entryMode: "HISTORY_ONLY", correctionOfTransactionId: buy.id },
      { tenantId, portfolioId: bookId, entityId: ownerId, appliedHoldingId: sourceId,
        portfolioType: "DIRECT_EQUITY", assetType: "equity", name: "Jagruti Rehab Centre",
        currency: "INR", action: "SELL", tradeDate: "2026-09-01", quantity: 10, amount: 150, entryMode: "HISTORY_ONLY" },
    ]);
    await tx.insert(holdingCorrections).values({
      tenantId, holdingFamily: "equity_holding", holdingId: sourceId, correctionMode: "OVERLAY",
      version: 1, beforeValues: {}, afterValues: { currentValue: 440, marketPrice: 22 },
      reason: "Reviewed valuation", actorUserId: userId,
    });
  });
});

test("reviewed stock transfer preserves corrected values, effective flows, dated marks and full source audit atomically", async () => {
  const first = await txFor(tx => previewStockPrivateInvestmentMove(tx, tenantId, sourceId, today));
  assert.equal(first.preview.currentValue, 440);
  assert.equal(first.preview.cashFlowCount, 2);
  assert.equal(first.preview.valuationCount, 2);
  assert.equal(first.preview.quantity, 20);
  await assert.rejects(txFor(tx => moveStockToPrivateInvestment(tx, tenantId, userId, sourceId, "0".repeat(64), today)), /changed after review/);
  // Simulate a failure after all internal writes: the caller's transaction must undo the entire move.
  await assert.rejects(txFor(async tx => {
    await moveStockToPrivateInvestment(tx, tenantId, userId, sourceId, first.preview.reviewToken, today);
    throw new Error("Simulated post-write rollback");
  }), /Simulated post-write rollback/);
  await txFor(async tx => {
    assert.equal((await tx.select().from(privateInvestments).where(eq(privateInvestments.tenantId, tenantId))).length, 0);
    assert.equal((await tx.select().from(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId))).length, 0);
    assert.equal((await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId))).length, 0);
    assert.equal((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, sourceId)))[0].quantity, 20);
  });
  // A pre-existing same-owner entry must block a double-counted destination.
  await txFor(async tx => {
    await tx.insert(privateInvestments).values({ tenantId, userId, entityId: ownerId,
      companyName: " JAGRUTI REHAB CENTRE ", currentValuation: 440 });
  });
  await assert.rejects(txFor(tx => moveStockToPrivateInvestment(tx, tenantId, userId, sourceId, first.preview.reviewToken, today)), /already has a matching/);
  await txFor(tx => tx.delete(privateInvestments).where(eq(privateInvestments.tenantId, tenantId)));
  const moved = await txFor(tx => moveStockToPrivateInvestment(tx, tenantId, userId, sourceId, first.preview.reviewToken, today));
  await txFor(async tx => {
    const [destination] = await tx.select().from(privateInvestments).where(eq(privateInvestments.id, moved.id));
    assert.equal(destination.entityId, ownerId);
    assert.equal(destination.quantity, 20); assert.equal(destination.avgCost, 11);
    assert.equal(destination.amountInvested, 220); assert.equal(destination.currentValuation, 440);
    assert.equal(destination.marketPrice, 22); assert.equal(destination.irr, 12.5);
    assert.equal(destination.investmentDate, "2026-01-01");
    const flows = await tx.select().from(manualAssetCashFlows).where(eq(manualAssetCashFlows.assetId, moved.id));
    assert.deepEqual(flows.map(f => [f.type, Number(f.amount)]).sort(), [["INVESTMENT", 330], ["WITHDRAWAL", 150]]);
    const marks = await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.assetId, moved.id));
    assert.deepEqual(marks.map(v => [v.valuationDate, Number(v.amount)]).sort(), [["2026-08-31", 450], ["2026-09-15", 440]]);
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, sourceId));
    assert.equal(source.quantity, 0); assert.equal(source.currentValue, 0);
    const [peer] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, peerId));
    assert.equal(peer.quantity, 10); assert.equal(peer.currentValue, 100);
    assert.equal((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId))).length, 4);
    const [receipt] = await tx.select().from(holdingCorrections).where(and(
      eq(holdingCorrections.holdingId, sourceId), eq(holdingCorrections.correctionMode, "REMOVAL")));
    assert.equal(receipt.afterValues.movedToPrivateInvestmentId, moved.id);
    assert.equal((receipt.beforeValues.transactions as any[]).length, 4);
  });
  await assert.rejects(txFor(tx => moveStockToPrivateInvestment(tx, tenantId, userId, sourceId, first.preview.reviewToken, today)));
});

after(async () => {
  if (!tenantId) return;
  await txFor(async tx => {
    await tx.delete(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId));
    await tx.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId));
    await tx.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
    await tx.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    const ownedSnapshots = await tx.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.portfolioId, bookId));
    if (ownedSnapshots.length) await tx.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, ownedSnapshots.map(s => s.id)));
    await tx.delete(snapshots).where(eq(snapshots.portfolioId, bookId));
    await tx.delete(portfolios).where(eq(portfolios.tenantId, tenantId));
    await tx.delete(privateInvestments).where(eq(privateInvestments.tenantId, tenantId));
    await tx.delete(entities).where(eq(entities.tenantId, tenantId));
  });
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});
