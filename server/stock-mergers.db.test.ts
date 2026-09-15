import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tenants, tradeTransactions, users } from "@shared/schema";
import { stockMergerInput, mergerAmounts, type StockMergerInput } from "@shared/stock-merger";
import { saveStockMerger, stockMergerBook, undoStockMerger } from "./stock-mergers";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

after(() => pool.end());
const input = (changes: Partial<StockMergerInput> = {}): StockMergerInput => ({
  requestId: crypto.randomUUID(), mode: "RECEIVED", sourceHoldingId: null, expectedVersion: 0, entityId: null,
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