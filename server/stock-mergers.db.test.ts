import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tenants, tradeTransactions, users } from "@shared/schema";
import { stockMergerInput, mergerAmounts, type StockMergerInput } from "@shared/stock-merger";
import { saveStockMerger, settleStockMergerFraction, stockMergerBook, undoStockMerger, previewStockDemerger } from "./stock-mergers";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { datedStockPerformance } from "./direct-stock-dated-performance";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { correctDemergerCost, reviewDemergerCost } from "./stock-demerger-cost-corrections";

after(() => pool.end());
test("a sub-rupee-policy demerger gap does not block reviewed allotment or overwrite the approved residual cost", async () => {
  await fixture(async (tx, c) => {
    const savedCost = 1103337.753968254;
    await tx.update(equityHoldings).set({ quantity: 2600, purchaseValue: savedCost,
      avgCost: savedCost / 2600, currentValue: 764478, purchaseDate: "2024-06-19" })
      .where(eq(equityHoldings.id, c.source.id));
    const originalTrades = await tx.insert(tradeTransactions).values([
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        name: c.source.companyName, action: "BUY", quantity: 22500, amount: 9550575, tradeDate: "2024-06-19", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        name: c.source.companyName, action: "BUY", quantity: 100, amount: 39940, tradeDate: "2024-06-26", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        name: c.source.companyName, action: "SELL", quantity: 10000, amount: 3080001.8, tradeDate: "2026-08-20", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        name: c.source.companyName, action: "SELL", quantity: 10000, amount: 2940300, tradeDate: "2026-08-25", currency: "INR" },
    ]).returning();
    const details = { allocationPercent: 13.4, receivedQuantity: 7533, ratioOld: 3, ratioNew: 1,
      newTicker: "CHILD", newIsin: "", allotmentDate: "2026-07-28" };
    const review = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-22", details);
    assert.equal(review.eligibleQuantity, 22600);
    assert.equal(review.currentQuantity, 2600);
    assert.equal(review.eligibleCost, 9590515);
    const replayedCost = 9590515 / 22600 * 2600;
    assert.ok(Math.abs((savedCost - replayedCost) - 4.169897457584739) < 1e-6);
    const expectedCost = savedCost - replayedCost * 0.134;
    assert.ok(Math.abs(Number(review.sourceCurrentCost) - expectedCost) < 1e-6);
    const saved = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id,
      oldQuantity: review.eligibleQuantity, originalCost: review.eligibleCost, originalPurchaseDate: review.purchaseDate!,
      eligibilityDate: "2026-07-22", eligibilityVersion: review.eligibilityVersion,
      mergerDate: "2026-07-28", valuationDate: "2026-10-16", costAllocationPercent: 13.4,
      newTicker: "CHILD", newName: "Allotted shares", ratioOld: 3, ratioNew: 1, receivedQuantity: 7533,
      originalMarketPrice: 294.03, fractionalSettlement: "PENDING", notes: "Published allocation notice",
    }));
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const source = book.current.find(h => h.id === c.source.id)!;
    const target = book.current.find(h => h.id === saved.receivedHoldingId)!;
    assert.equal(source.quantity, 2600);
    assert.ok(Math.abs(source.purchaseValue! - expectedCost) < 1e-6);
    assert.equal(target.quantity, 7533);
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.deepEqual(ledger.filter((l: any) => ["BUY", "SELL"].includes(l.action)), originalTrades);
    assert.equal(ledger.some((l: any) => l.action === "MERGER_CASH"), false);
    const holdings = [source, target].map(h => ({ ...h, portfolioId: c.portfolio.id }));
    const report = buildDirectEquityCompleteHistory({ ledgerRows: prepareDirectStockWorkingHistory(holdings, ledger),
      holdings, terminalDate: "2026-10-16", includeWorkingHistory: true });
    assert.ok(report.currencies[0].securities.every(s => s.demergerFlowsVerified),
      JSON.stringify(report.currencies[0].securities.map(s => s.reconciliation.warnings)));
  });
});

test("demerger preview still rejects material cost gaps, foreign-currency gaps and different share quantities", async () => {
  for (const [currency, gap, quantity] of [["INR", 2000, 200], ["USD", 4.17, 200], ["INR", 4.17, 199]] as const) {
    await fixture(async (tx, c) => {
      await tx.update(equityHoldings).set({ currency, quantity, purchaseValue: 10000 + gap }).where(eq(equityHoldings.id, c.source.id));
      await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
        entityId: c.owner.id, appliedHoldingId: c.source.id, name: c.source.companyName,
        action: "BUY", quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency });
      await assert.rejects(previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-22"),
        /do not reconcile/);
    });
  }
});
test("reviewed demerger cost correction reallocates both positions without new shares or cash", async () => {
  await fixture(async (tx, c) => {
    const action = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, newTicker: "CHILD", newName: "Allotted shares", ratioOld: 1, ratioNew: 1,
      receivedQuantity: 200, eligibilityDate: "2026-07-22", mergerDate: "2026-07-28",
      costAllocationPercent: 30, originalMarketPrice: 50, notes: "Published allocation notice" });
    const saved = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, action);
    const before = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const review = (await reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, 4000))!;
    assert.equal(review.target.beforeCost, 3000);
    assert.equal(review.target.afterCost, 4000);
    assert.equal(review.target.avgCost, 20);
    assert.equal(review.source.beforeCost, 7000);
    assert.equal(review.source.afterCost, 6000);
    assert.equal(review.allocationPercent, 40);
    const body = { requestId: crypto.randomUUID(), expectedVersion: review.expectedVersion,
      purchaseValue: 4000, reason: "Reviewed published allocation" };
    await assert.rejects(correctDemergerCost(tx, crypto.randomUUID(), c.user.id, saved.receivedHoldingId, body), /not found/);
    await assert.rejects(correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId,
      { ...body, expectedVersion: "0".repeat(64) }), /changed/);
    const result = await correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId, body);
    assert.deepEqual(await correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId, body), result);
    await assert.rejects(correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId,
      { ...body, purchaseValue: 4500 }), /already used/);
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const source = book.current.find(h => h.id === c.source.id)!;
    const target = book.current.find(h => h.id === saved.receivedHoldingId)!;
    assert.equal(source.purchaseValue, 6000);
    assert.equal(target.purchaseValue, 4000);
    assert.equal(source.quantity, 200);
    assert.equal(target.quantity, 200);
    assert.equal(target.purchaseDate, action.originalPurchaseDate);
    assert.equal(target.currentValue, 10000);
    const after = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.equal(after.length, before.length);
    assert.deepEqual(after.map((l: any) => [l.id, l.action, l.quantity, l.amount, l.tradeDate]),
      before.map((l: any) => [l.id, l.action, l.quantity, l.amount, l.tradeDate]));
    assert.equal(after.every((l: any) => l.evidenceJson.merger.costAllocationPercent === 40), true);
    const audits = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingFamily, "stock_demerger_cost"));
    const audit = audits.find((a: any) => a.holdingId === saved.eventId)!;
    assert.deepEqual(audit.beforeValues.legs.map((l: any) => l.evidenceJson.merger.costAllocationPercent), [30, 30, 30]);
    assert.equal((await reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId))!.allocationPercent, 40);
    await assert.rejects(reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, 11000), /exceeds/);
    await assert.rejects(reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, -1), /non-negative/);
  });
});

test("demerger correction replays partial exits, preserves actual trades and keeps XIRR evidence valid", async () => {
  await fixture(async (tx, c) => {
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: c.source.id, action: "BUY", name: c.source.companyName,
      quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR", entryMode: "HISTORY_ONLY" });
    const saved = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id,
      newTicker: "CHILD", newName: "Allotted shares", ratioOld: 1, ratioNew: 1, receivedQuantity: 200,
      eligibilityDate: "2026-07-22", mergerDate: "2026-07-28", costAllocationPercent: 30, originalMarketPrice: 50,
      notes: "Published allocation notice",
    }));
    const [sale] = await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: saved.receivedHoldingId, action: "SELL", name: "Allotted shares",
      quantity: 100, amount: 5000, tradeDate: "2026-08-03", currency: "INR", entryMode: "APPLIED" }).returning();
    await tx.update(equityHoldings).set({ quantity: 100, purchaseValue: 1500, avgCost: 15, currentValue: 5000 })
      .where(eq(equityHoldings.id, saved.receivedHoldingId));
    const review = (await reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, 2000))!;
    assert.equal(review.allocationPercent, 40);
    assert.equal(review.source.afterCost, 6000);
    await correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId, {
      requestId: crypto.randomUUID(), expectedVersion: review.expectedVersion, purchaseValue: 2000, reason: "Correct tax-cost split",
    });
    assert.deepEqual((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, sale.id)))[0], sale);
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const holdings = book.current.filter(h => [c.source.id, saved.receivedHoldingId].includes(h.id))
      .map(h => ({ ...h, portfolioId: c.portfolio.id }));
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const prepared = prepareDirectStockWorkingHistory(holdings, ledger);
    const report = buildDirectEquityCompleteHistory({ ledgerRows: prepared, holdings, terminalDate: "2026-08-04", includeWorkingHistory: true });
    const securities = report.currencies[0].securities;
    assert.equal(securities.length, 2);
    assert.equal(securities.every(s => s.demergerFlowsVerified), true,
      JSON.stringify(securities.map(s => s.reconciliation.warnings)));
    const updated = securities.find(s => s.corporateActionHoldingIds?.includes(saved.receivedHoldingId))!;
    assert.equal(updated.workingHistory?.demerger?.allocationPercent, 40);
  });
});
test("a fully exited original position can correct the allotted cost before fractional cash arrives", async () => {
  await fixture(async (tx, c) => {
    const purchases = await tx.insert(tradeTransactions).values([
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        action: "BUY", name: c.source.companyName, quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id, appliedHoldingId: c.source.id,
        action: "SELL", name: c.source.companyName, quantity: 200, amount: 15000, tradeDate: "2026-07-24", currency: "INR" },
    ]).returning();
    await tx.update(equityHoldings).set({ quantity: 0, purchaseValue: 0, currentValue: 0 }).where(eq(equityHoldings.id, c.source.id));
    const eligibility = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-22");
    const saved = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id,
      newTicker: "CHILD", newName: "Allotted shares", ratioOld: 3, ratioNew: 1, receivedQuantity: 66,
      eligibilityDate: "2026-07-22", mergerDate: "2026-07-28", costAllocationPercent: 30,
      originalMarketPrice: 50, eligibilityVersion: eligibility.eligibilityVersion,
      fractionalSettlement: "PENDING", notes: "Published allocation notice",
    }));
    const review = (await reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, 3960))!;
    assert.equal(review.source.afterCost, 0);
    assert.ok(Math.abs(review.allocationPercent - 40) < 1e-8);
    assert.ok(Math.abs(review.fractionalCost - 40) < 1e-8);
    await correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId, {
      requestId: crypto.randomUUID(), expectedVersion: review.expectedVersion, purchaseValue: 3960, reason: "Reviewed cost allocation",
    });
    await settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, saved.eventId, {
      requestId: crypto.randomUUID(), amount: 100, date: "2026-08-03", notes: "Actual fraction payment",
    });
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.ok(Math.abs(ledger.find((l: any) => l.action === "MERGER_CASH")!.realizedGain! - 60) < 1e-8);
    assert.deepEqual(ledger.filter((l: any) => ["BUY", "SELL"].includes(l.action)), purchases);
    const next = (await reviewDemergerCost(tx, c.tenant.id, saved.receivedHoldingId, 2970))!;
    await correctDemergerCost(tx, c.tenant.id, c.user.id, saved.receivedHoldingId, {
      requestId: crypto.randomUUID(), expectedVersion: next.expectedVersion, purchaseValue: 2970, reason: "Reviewed second allocation",
    });
    const updated = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const receipt = updated.find((l: any) => l.action === "MERGER_CASH")!;
    assert.equal(receipt.amount, 100);
    assert.equal(receipt.tradeDate, "2026-08-03");
    assert.ok(Math.abs(receipt.realizedGain! - 70) < 1e-8);
  });
});
const input = (changes: Partial<StockMergerInput> = {}): StockMergerInput => ({
  requestId: crypto.randomUUID(), mode: "RECEIVED", sourceHoldingId: null, expectedVersion: 0, entityId: null,
  actionType: "MERGER", costAllocationPercent: null, originalMarketPrice: null,
  oldName: "Old Company", oldQuantity: 200, originalCost: 10000, originalPurchaseDate: "2025-01-15",
  newName: "New Company", newTicker: "NEWCO", newIsin: "", exchange: "NSE",
  ratioOld: 2, ratioNew: 3, receivedQuantity: 300, mergerDate: "2026-08-01", valuationDate: "2026-08-02",
  marketPrice: 50, currency: "INR", fractionalCash: 0, cashDate: null, notes: "", ...changes,
});
async function fixture(work: (tx: any, context: any) => Promise<void>) {
  const rollback = new Error("rollback fixture");
  await assert.rejects(db.transaction(async tx => {
    const tag = `merger-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "fixture-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner, other] = await tx.insert(entities).values([
      { tenantId: tenant.id, userId: user.id, name: "Owner A" },
      { tenantId: tenant.id, userId: user.id, name: "Owner B" },
    ]).returning();
    const [portfolio] = await tx.insert(portfolios).values({ tenantId: tenant.id, userId: user.id, name: tag, type: "DIRECT_EQUITY" }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-07-31", totalValue: 19500 }).returning();
    const [source, target, untouched] = await tx.insert(equityHoldings).values([
      { snapshotId: snapshot.id, companyName: "Old Company", ticker: "OLDCO", entityId: owner.id, quantity: 200, purchaseValue: 10000, currentValue: 10000, purchaseDate: "2025-01-15", currency: "INR" },
      { snapshotId: snapshot.id, companyName: "New Company", ticker: "NEWCO", exchange: "NSE", series: "EQ", entityId: owner.id, quantity: 100, purchaseValue: 6000, currentValue: 7000, purchaseDate: "2024-04-10", currency: "INR" },
      { snapshotId: snapshot.id, companyName: "Old Company", ticker: "OLDCO", entityId: other.id, quantity: 50, purchaseValue: 2000, currentValue: 2500, currency: "INR" },
    ]).returning();
    await work(tx, { user, tenant, owner, other, portfolio, snapshot, source, target, untouched });
    throw rollback;
  }), error => error === rollback);
}
test("demerger follows an identifier-less older statement before and after cost allocation, without rewriting purchases", async () => {
  await fixture(async (tx, c) => {
    await tx.update(equityHoldings).set({ ticker: null }).where(eq(equityHoldings.id, c.source.id));
    const [older] = await tx.insert(snapshots).values({
      portfolioId: c.portfolio.id, asOfDate: "2026-04-30",
    }).returning();
    const [historical] = await tx.insert(equityHoldings).values({
      snapshotId: older.id, entityId: c.owner.id, companyName: c.source.companyName,
      quantity: 200, purchaseValue: 10000, purchaseDate: "2025-01-15", currency: "INR",
    }).returning();
    const [purchase] = await tx.insert(tradeTransactions).values({
      tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
      appliedHoldingId: historical.id, action: "BUY", name: historical.companyName,
      quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR",
      entryMode: "HISTORY_ONLY", portfolioType: "DIRECT_EQUITY", assetType: "equity",
    }).returning();
    const preview = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-31");
    assert.equal(preview.verifiedHistory, true);
    const saved = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id,
      oldQuantity: 200, originalCost: 10000, eligibilityDate: "2026-07-31",
      eligibilityVersion: preview.eligibilityVersion, newName: "Demerged Company", newTicker: "DEMNEW",
      ratioOld: 1, ratioNew: 1, receivedQuantity: 200, costAllocationPercent: 30,
      originalMarketPrice: 80, marketPrice: 30, notes: "Official cost allocation",
    }));
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const holdings = book.current.filter(h => [c.source.id, saved.receivedHoldingId].includes(h.id))
      .map(h => ({ ...h, portfolioId: c.portfolio.id }));
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const linked = await resolveStockLedgerSnapshotLinks(tx, c.tenant.id, holdings, ledger);
    assert.equal(linked.find(r => r.id === purchase.id)!.appliedHoldingId, c.source.id);
    const report = buildDirectEquityCompleteHistory({
      holdings, ledgerRows: prepareDirectStockWorkingHistory(holdings, linked), terminalDate: "2026-08-02",
    });
    assert.equal(report.currencies[0].securities.length, 2);
    assert.ok(report.currencies[0].securities.every(s => s.demergerFlowsVerified && s.xirrPct !== null),
      JSON.stringify(report.currencies[0].securities.map(s => s.reconciliation)));
    assert.equal(holdings.find(h => h.id === c.source.id)!.purchaseValue, 7000);
    assert.deepEqual((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, purchase.id)))[0], purchase);
  });
});
test("converts the exact owner, combines receiving shares, retains cost, retries safely and undoes atomically", async () => {
  await fixture(async (tx, c) => {
    const body = input({ mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id });
    const save = (data = body) => saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, data);
    await assert.rejects(save({ ...body, expectedVersion: 1 }), /changed/);
    const result = await save();
    assert.equal(result.receivedHoldingId, c.target.id);
    assert.equal((await save()).eventId, result.eventId);
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const received = book.current.find(h => h.id === c.target.id)!;
    assert.equal(received.quantity, 400);
    assert.equal(received.purchaseValue, 16000);
    assert.equal(received.purchaseDate, "2024-04-10");
    assert.equal(book.current.some(h => h.id === c.source.id), false);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, c.untouched.id)))[0], c.untouched);
    const legs = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.deepEqual(new Set(legs.map((l: any) => l.action)), new Set(["MERGER_IN", "MERGER_OUT"]));
    assert.equal(legs.every((l: any) => l.amount === 0), true);
    const prepared = prepareDirectStockWorkingHistory([received], legs);
    assert.equal(prepared.some(l => l.id.startsWith("saved-purchase:")), false, "carried cost must never become a synthetic purchase");
    const report = buildDirectEquityCompleteHistory({ ledgerRows: prepared, holdings: [received], terminalDate: "2026-08-02" });
    assert.equal(report.currencies[0].securities.some(s => s.reconciliation.warnings.some(w => w.includes("non-cash transfer"))), true);
    await undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId);
    const restored = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    assert.equal(restored.current.find(h => h.id === c.source.id)?.quantity, 200);
    assert.equal(restored.current.find(h => h.id === c.target.id)?.quantity, 100);
    assert.equal(restored.current.find(h => h.id === c.target.id)?.purchaseValue, 6000);
    assert.equal((await tx.select().from(snapshots).where(eq(snapshots.id, c.snapshot.id)))[0].totalValue, 19500);
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.equal(selectCurrentLedgerVersions(ledger).length, 0);
    await assert.rejects(undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId), /already been undone/);
  });
});
test("received-only entry retains original purchase date, allocates fractional cost and never removes another holding", async () => {
  await fixture(async (tx, c) => {
    const body = input({ entityId: c.other.id, oldName: "Predecessor not recorded", newName: "Allotted Company",
      newTicker: "ALLOT", oldQuantity: 5, ratioOld: 2, ratioNew: 1, receivedQuantity: 2,
      originalCost: 1000, fractionalCash: 240, cashDate: "2026-08-03" });
    const result = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body);
    assert.equal(result.carriedCost, 800);
    const [received] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, result.receivedHoldingId));
    assert.equal(received.quantity, 2);
    assert.equal(received.purchaseDate, body.originalPurchaseDate);
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const cash = ledger.find((l: any) => l.action === "MERGER_CASH")!;
    assert.equal(cash.amount, 240);
    assert.equal(cash.realizedGain, 40);
    assert.equal(ledger.some((l: any) => l.action === "BUY" || l.action === "SELL"), false);
    await assert.rejects(saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, { ...body, requestId: crypto.randomUUID() }), /already recorded/);
    await assert.rejects(saveStockMerger(tx, crypto.randomUUID(), c.user.id, c.portfolio.id, { ...body, requestId: crypto.randomUUID() }), /not found/);
    await assert.rejects(saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, { ...body, requestId: crypto.randomUUID(), entityId: crypto.randomUUID() }), /owner/);
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.other.id,
      appliedHoldingId: received.id, name: received.companyName, action: "SELL", quantity: 1, amount: 50, tradeDate: "2026-08-04" });
    await assert.rejects(undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId), /Later transactions/);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, c.source.id)))[0], c.source);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, result.eventId))).length, 1);
  });
});
test("ratios, dates and fractional payments reject impossible or unconfirmed values", () => {
  assert.equal(stockMergerInput.safeParse(input()).success, true);
  for (const change of [
    { receivedQuantity: 301 }, { receivedQuantity: 290 }, { ratioOld: 0 }, { originalPurchaseDate: "2026-09-01" },
    { receivedQuantity: 299.5 }, { fractionalCash: 100 }, { mergerDate: "2026-02-30" },
    { newTicker: "", newIsin: "" }, { originalCost: -1 },
  ]) assert.equal(stockMergerInput.safeParse(input(change)).success, false, JSON.stringify(change));
  assert.deepEqual(mergerAmounts(input()), { entitlement: 300, carriedCost: 10000, fractionalCost: 0, avgCost: 10000 / 300 });
});

test("pending fractions require explicit unpaid status and never accept invented cash or dates", () => {
  const pending = input({ oldQuantity: 201, ratioOld: 2, ratioNew: 3, receivedQuantity: 301,
    fractionalSettlement: "PENDING" });
  assert.equal(stockMergerInput.safeParse(pending).success, true);
  for (const change of [
    { fractionalSettlement: undefined }, { fractionalSettlement: "RECEIVED" },
    { fractionalCash: 1 }, { cashDate: "2026-08-03" }, { receivedQuantity: 301.5 },
  ]) assert.equal(stockMergerInput.safeParse({ ...pending, ...change }).success, false, JSON.stringify(change));
  assert.ok(mergerAmounts(pending).fractionalCost > 0);
});

test("full sale after eligibility preserves allotment, pending fractional cost and one later actual receipt", async () => {
  await fixture(async (tx, c) => {
    const trades = await tx.insert(tradeTransactions).values([
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
        appliedHoldingId: c.source.id, name: c.source.companyName, ticker: "OLDCO",
        action: "BUY", quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
        appliedHoldingId: c.source.id, name: c.source.companyName, ticker: "OLDCO",
        action: "SELL", quantity: 200, amount: 15000, tradeDate: "2026-07-24", currency: "INR" },
    ]).returning();
    await tx.update(equityHoldings).set({ quantity: 0, purchaseValue: 0, avgCost: 0, currentValue: 0 })
      .where(eq(equityHoldings.id, c.source.id));
    const details = { allocationPercent: 30, receivedQuantity: 66, ratioOld: 3, ratioNew: 1,
      newTicker: "DEMNEW", newIsin: "", allotmentDate: "2026-07-28" };
    const preview = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-22", details);
    assert.equal(preview.eligibleQuantity, 200);
    assert.equal(preview.currentQuantity, 0);
    assert.equal(preview.sourceCurrentCost, 0);
    const body = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, newName: "Demerged Company", newTicker: "DEMNEW",
      oldQuantity: preview.eligibleQuantity, originalCost: preview.eligibleCost,
      eligibilityDate: "2026-07-22", eligibilityVersion: preview.eligibilityVersion,
      targetEligibilityVersion: String(preview.targetEligibilityVersion), ratioOld: 3, ratioNew: 1,
      receivedQuantity: 66, mergerDate: "2026-07-28", costAllocationPercent: 30,
      originalMarketPrice: 40, fractionalSettlement: "PENDING", notes: "Published allotment; fractional payment pending" });
    const result = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body);
    assert.equal((await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body)).eventId, result.eventId);
    const before = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const original = before.current.find(h => h.id === c.source.id)!;
    const child = before.current.find(h => h.id === result.receivedHoldingId)!;
    assert.equal(original.quantity, 0); assert.equal(original.purchaseValue, 0);
    assert.equal(child.entityId, c.owner.id); assert.equal(child.quantity, 66);
    assert.ok(Math.abs(child.purchaseValue! - 2970) < 1e-6);
    let ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const legs = ledger.filter((l: any) => l.linkedEventId === result.eventId);
    assert.equal(legs.length, 3);
    assert.equal(legs.some((l: any) => l.action === "MERGER_CASH"), false);
    assert.ok(Math.abs(legs[0].evidenceJson.fractionalCost - 30) < 1e-6);
    assert.equal(legs[0].evidenceJson.fractionalSettlement, "PENDING");
    const makeReport = () => {
      const holdings = [original, child].map(h => ({ ...h, portfolioId: c.portfolio.id }));
      return buildDirectEquityCompleteHistory({ ledgerRows: prepareDirectStockWorkingHistory(holdings, ledger),
        holdings, terminalDate: "2026-08-08", includeWorkingHistory: true });
    };
    const pending = makeReport().currencies[0].securities.find(s => s.workingHistory?.demerger?.side === "RECEIVING");
    assert.ok(pending, "Pending cash must not block verified demerger attribution");
    assert.equal(pending.workingHistory!.demerger!.fractionalCash, 0);
    const receipt = { requestId: crypto.randomUUID(), amount: 100, date: "2026-08-03", notes: "Actual payment reference" };
    await assert.rejects(settleStockMergerFraction(tx, crypto.randomUUID(), c.user.id, c.portfolio.id, result.eventId, receipt), /not found/);
    await assert.rejects(settleStockMergerFraction(tx, c.tenant.id, c.user.id, crypto.randomUUID(), result.eventId, receipt), /not found/);
    await assert.rejects(settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId,
      { ...receipt, date: "2026-07-27" }), /actual receipt date/);
    const settled = await settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId, receipt);
    assert.deepEqual(await settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId, receipt), settled);
    await assert.rejects(settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId,
      { ...receipt, amount: 101 }), /already settled/);
    await assert.rejects(settleStockMergerFraction(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId,
      { ...receipt, requestId: crypto.randomUUID() }), /already settled/);
    ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    for (const trade of trades) assert.deepEqual(ledger.find((l: any) => l.id === trade.id), trade);
    const cash = ledger.filter((l: any) => l.action === "MERGER_CASH");
    assert.equal(cash.length, 1); assert.equal(cash[0].amount, 100);
    assert.ok(Math.abs(cash[0].realizedGain - 70) < 1e-6);
    assert.equal(cash[0].tradeDate, receipt.date);
    const paid = makeReport().currencies[0].securities.find(s => s.workingHistory?.demerger?.side === "RECEIVING")!;
    assert.equal(paid.workingHistory!.demerger!.fractionalCash, 100);
    assert.equal(paid.workingHistory!.demerger!.cashDate, receipt.date);
    assert.equal(paid.flows.filter(f => f.date === receipt.date).reduce((n, f) => n + f.amount, 0), 100);
    const after = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    assert.deepEqual(after.current, before.current, "Cash settlement must not alter shares or acquisition cost");
    await assert.rejects(undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId), /Later transactions/);
  });
});

test("demerger retains original shares and dates, conserves acquisition cost, records no cash purchase and undoes both holdings", async () => {
  await fixture(async (tx, c) => {
    const body = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, ratioOld: 1, ratioNew: 1, receivedQuantity: 200,
      costAllocationPercent: 30, originalMarketPrice: 40, notes: "Company cost-allocation notice" });
    const result = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body);
    assert.equal((await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body)).eventId, result.eventId);
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const source = book.current.find(h => h.id === c.source.id)!;
    const target = book.current.find(h => h.id === c.target.id)!;
    assert.equal(source.quantity, 200);
    assert.equal(source.purchaseDate, c.source.purchaseDate);
    assert.equal(source.purchaseValue, 7000);
    assert.equal(source.currentValue, 8000);
    assert.equal(source.entityId, c.owner.id);
    assert.equal(target.quantity, 300);
    assert.equal(target.purchaseValue, 9000);
    assert.equal(target.purchaseDate, c.target.purchaseDate);
    assert.equal(target.currentValue, 15000);
    assert.equal(source.purchaseValue! + target.purchaseValue! - c.target.purchaseValue, c.source.purchaseValue);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, c.untouched.id)))[0], c.untouched);
    const legs = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.equal(legs.length, 3);
    assert.ok(legs.every((l: any) => l.amount === 0 && ["MERGER_IN", "MERGER_OUT"].includes(l.action)));
    assert.equal(legs.filter((l: any) => l.appliedHoldingId === c.source.id)
      .reduce((n: number, l: any) => n + (l.action === "MERGER_IN" ? l.quantity : -l.quantity), 0), 0);
    assert.equal(legs.find((l: any) => l.appliedHoldingId === c.source.id && l.action === "MERGER_IN")?.evidenceJson?.carriedCost, 7000);
    assert.equal(prepareDirectStockWorkingHistory([source, target], legs).some(l => l.id.startsWith("saved-purchase:")), false);
    await assert.rejects(saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id,
      { ...body, requestId: crypto.randomUUID() }), /already recorded/);
    await undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId);
    const restored = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const restoredSource = restored.current.find(h => h.id === c.source.id)!;
    assert.equal(restoredSource.quantity, c.source.quantity);
    assert.equal(restoredSource.purchaseValue, c.source.purchaseValue);
    assert.equal(restoredSource.currentValue, c.source.currentValue);
    assert.equal(restored.current.find(h => h.id === c.target.id)?.quantity, c.target.quantity);
    assert.equal(restored.current.find(h => h.id === c.target.id)?.purchaseValue, c.target.purchaseValue);
    assert.equal((await tx.select().from(snapshots).where(eq(snapshots.id, c.snapshot.id)))[0].totalValue, 19500);
    assert.equal(selectCurrentLedgerVersions(await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id))).length, 0);
  });
});

test("demerger creates a separate company, allocates only its fractional-share cost and blocks undo after later trading", async () => {
  await fixture(async (tx, c) => {
    const body = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, newName: "New Demerged Company", newTicker: "DEMERGED",
      ratioOld: 3, ratioNew: 1, receivedQuantity: 66, costAllocationPercent: 30,
      originalMarketPrice: 40, fractionalCash: 50, cashDate: "2026-08-03",
      notes: "Published allocation and actual fractional settlement" });
    const result = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body);
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    assert.equal(book.current.find(h => h.id === c.source.id)?.quantity, 200);
    assert.equal(book.current.find(h => h.id === c.source.id)?.purchaseValue, 7000);
    const target = book.current.find(h => h.id === result.receivedHoldingId)!;
    assert.equal(target.quantity, 66);
    assert.ok(Math.abs(target.purchaseValue! - 2970) < 1e-6);
    assert.equal(target.purchaseDate, c.source.purchaseDate);
    const legs = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    const cash = legs.find((l: any) => l.action === "MERGER_CASH")!;
    assert.equal(cash.amount, 50);
    assert.ok(Math.abs(cash.realizedGain! - 20) < 1e-6);
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: c.source.id, name: c.source.companyName,
      action: "SELL", quantity: 1, amount: 40, tradeDate: "2026-08-04" });
    await assert.rejects(undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId), /Later transactions/);
  });
});

test("demerger requires an existing position, explicit published cost split, reference and both valuations", () => {
  const body = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: crypto.randomUUID(),
    costAllocationPercent: 30, originalMarketPrice: 40, notes: "Published cost allocation" });
  assert.equal(stockMergerInput.safeParse(body).success, true);
  for (const changes of [
    { mode: "RECEIVED", sourceHoldingId: null }, { costAllocationPercent: null },
    { costAllocationPercent: -1 }, { costAllocationPercent: 101 }, { originalMarketPrice: null },
    { originalMarketPrice: -1 }, { notes: "" },
  ]) assert.equal(stockMergerInput.safeParse({ ...body, ...changes }).success, false);
  assert.equal(stockMergerInput.safeParse({ ...body, costAllocationPercent: 0 }).success, true);
  assert.equal(stockMergerInput.safeParse({ ...body, costAllocationPercent: 100 }).success, true);
  const { actionType, costAllocationPercent, originalMarketPrice, ...legacy } = input();
  assert.equal(stockMergerInput.parse(legacy).actionType, "MERGER");
});

test("demerger refuses incomplete acquisition history instead of reallocating today's changed basis", async () => {
  await fixture(async (tx, c) => {
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: c.source.id, name: c.source.companyName,
      action: "BUY", quantity: 1, amount: 40, tradeDate: "2026-08-04" });
    const body = input({ actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, costAllocationPercent: 30, originalMarketPrice: 40,
      notes: "Published cost allocation" });
    await assert.rejects(saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, body), /do not reconcile/);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, c.source.id)))[0], c.source);
    assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, c.target.id)))[0], c.target);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, c.tenant.id))).length, 0);
  });
});

test("historical demerger replays later trades, conserves actual cash and undoes atomically", async () => {
  await fixture(async (tx, c) => {
    const trades = await tx.insert(tradeTransactions).values([
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
        appliedHoldingId: c.source.id, name: c.source.companyName, ticker: "OLDCO",
        action: "BUY", quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
        appliedHoldingId: c.source.id, name: c.source.companyName, ticker: "OLDCO",
        action: "BUY", quantity: 100, amount: 10000, tradeDate: "2026-08-05", currency: "INR" },
      { tenantId: c.tenant.id, portfolioId: c.portfolio.id, entityId: c.owner.id,
        appliedHoldingId: c.source.id, name: c.source.companyName, ticker: "OLDCO",
        action: "SELL", quantity: 100, amount: 12000, tradeDate: "2026-08-06", currency: "INR" },
    ]).returning();
    await tx.update(equityHoldings).set({ purchaseValue: 20000 * 2 / 3 }).where(eq(equityHoldings.id, c.source.id));
    const details = { allocationPercent: 30, receivedQuantity: 200, ratioOld: 1, ratioNew: 1,
      newTicker: "DEMNEW", newIsin: "", allotmentDate: "2026-08-01" };
    const preview = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-07-31", details);
    assert.equal(preview.eligibleQuantity, 200); assert.equal(preview.eligibleCost, 10000);
    assert.ok(Math.abs(Number(preview.sourceCurrentCost) - 17000 * 2 / 3) < 1e-6);
    assert.equal(preview.receivingCurrentQuantity, 200);
    const result = await saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id,
      entityId: c.owner.id, newName: "Demerged Company", newTicker: "DEMNEW",
      oldQuantity: preview.eligibleQuantity, originalCost: preview.eligibleCost,
      eligibilityDate: "2026-07-31", eligibilityVersion: preview.eligibilityVersion,
      targetEligibilityVersion: String(preview.targetEligibilityVersion), ratioOld: 1, ratioNew: 1,
      receivedQuantity: 200, costAllocationPercent: 30, originalMarketPrice: 80,
      marketPrice: 30, valuationDate: "2026-08-08", notes: "Official allocation notice" }));
    const book = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    const source = book.current.find(h => h.id === c.source.id)!;
    const child = book.current.find(h => h.id === result.receivedHoldingId)!;
    assert.equal(source.quantity, 200);
    assert.ok(Math.abs(source.purchaseValue! - 17000 * 2 / 3) < 1e-6);
    assert.equal(child.quantity, 200); assert.equal(child.purchaseValue, 3000);
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    for (const original of trades) assert.deepEqual(ledger.find((r: any) => r.id === original.id), original);
    const holdings = [source, child].map(h => ({ ...h, portfolioId: c.portfolio.id }));
    const report = buildDirectEquityCompleteHistory({
      ledgerRows: prepareDirectStockWorkingHistory(holdings, ledger), holdings, terminalDate: "2026-08-08", includeWorkingHistory: true });
    const currency = report.currencies[0];
    assert.ok(currency.securities.every(s => s.xirrPct !== null), JSON.stringify(currency.securities.map(s => s.reconciliation)));
    assert.ok(currency.securities.every(s => s.currentHoldingsXirrPct !== null));
    assert.ok(currency.securities.every(s => s.historyEvidenceNote?.includes("Allocation-attributed")));
    const flows = currency.securities.flatMap(s => s.flows);
    assert.equal(flows.filter(f => f.date === "2025-01-15").reduce((n, f) => n + f.amount, 0), -10000);
    assert.equal(flows.filter(f => f.date === "2026-08-05").reduce((n, f) => n + f.amount, 0), -10000);
    assert.equal(flows.filter(f => f.date === "2026-08-06").reduce((n, f) => n + f.amount, 0), 12000);
    assert.notEqual(currency.consolidated.xirrPct, null);
    for (const security of currency.securities) {
      const dated = datedStockPerformance({ events: security.workingHistory!.events, demerger: security.workingHistory!.demerger,
        to: "2026-08-08", quantity: security.quantityReconciliation.currentQuantity, value: security.terminalValue,
        priceDate: "2026-08-08", issues: [] });
      assert.equal(dated.returnReasons.length, 0);
      assert.ok(Math.abs(dated.xirrPct! - security.xirrPct!) < 1e-6);
      const stale = datedStockPerformance({ events: security.workingHistory!.events, demerger: security.workingHistory!.demerger,
        to: "2026-08-08", quantity: security.quantityReconciliation.currentQuantity, value: security.terminalValue,
        priceDate: "2026-07-30", issues: [] });
      assert.equal(stale.xirrPct, null);
    }
    const datedReport = await buildDatedStockHistory({ securities: currency.securities,
      from: "2026-07-30", to: "2026-08-08", today: "2026-08-08",
      value: async (_s, quantity, date) => ({ marketValue: quantity * 10, priceDate: date }) });
    assert.ok(datedReport.investments.every(i => i.performance.xirrPct !== null));
    assert.ok(datedReport.investments.every(i => i.status === "ok" && i.irrPct === null && i.periodReturnGroupId),
      "an intact pair supports a joint period return, not invented standalone company returns");
    await undoStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, result.eventId);
    const restored = await stockMergerBook(tx, c.tenant.id, c.portfolio.id);
    assert.ok(Math.abs(restored.current.find(h => h.id === c.source.id)!.purchaseValue! - 20000 * 2 / 3) < 1e-6);
    assert.equal(restored.current.find(h => h.id === result.receivedHoldingId), undefined);
    const undoLedger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, c.tenant.id));
    assert.equal(selectCurrentLedgerVersions(undoLedger).length, trades.length);
  });
});

test("changed ledger invalidates reviewed eligibility even when holdings are unchanged", async () => {
  await fixture(async (tx, c) => {
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: c.source.id, name: c.source.companyName,
      action: "BUY", quantity: 200, amount: 10000, tradeDate: "2025-01-15", currency: "INR" });
    const preview = await previewStockDemerger(tx, c.tenant.id, c.portfolio.id, c.source.id, "2026-08-01");
    await tx.insert(tradeTransactions).values({ tenantId: c.tenant.id, portfolioId: c.portfolio.id,
      entityId: c.owner.id, appliedHoldingId: c.source.id, name: c.source.companyName,
      action: "FEE", quantity: 0, amount: 20, tradeDate: "2026-07-31", currency: "INR" });
    await assert.rejects(saveStockMerger(tx, c.tenant.id, c.user.id, c.portfolio.id, input({
      actionType: "DEMERGER", mode: "EXISTING", sourceHoldingId: c.source.id, entityId: c.owner.id,
      ratioOld: 1, ratioNew: 1, receivedQuantity: 200, costAllocationPercent: 30, originalMarketPrice: 40,
      eligibilityVersion: preview.eligibilityVersion, notes: "Published allocation" })), /history changed/);
    await assert.rejects(previewStockDemerger(tx, crypto.randomUUID(), c.portfolio.id, c.source.id, "2026-08-01"), /not found/);
  });
});