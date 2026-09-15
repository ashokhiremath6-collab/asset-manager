import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, tenants, entities, portfolios, snapshots, equityHoldings, tradeTransactions } from "@shared/schema";
import { retireMissingStockHistory } from "./stock-history-retirement";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

after(() => pool.end());

test("history-only retirement removes cleanup warnings without changing either owner's holding or snapshots", async () => {
  const rollback = new Error("rollback fixture");
  await assert.rejects(db.transaction(async tx => {
    const tag = `history-retirement-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "test-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner, otherOwner] = await tx.insert(entities).values([
      { tenantId: tenant.id, userId: user.id, name: "Primary owner" },
      { tenantId: tenant.id, userId: user.id, name: "Other owner" },
    ]).returning();
    const [portfolio] = await tx.insert(portfolios).values({ tenantId: tenant.id, userId: user.id, name: tag, type: "DIRECT_EQUITY" }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-15", totalValue: 234000 }).returning();
    const holdings = await tx.insert(equityHoldings).values([
      { snapshotId: snapshot.id, companyName: "Sealmatic India", ticker: "SEAL", entityId: owner.id, quantity: 1800, currentValue: 180000 },
      { snapshotId: snapshot.id, companyName: "Sealmatic India Ltd", entityId: otherOwner.id, quantity: 540, currentValue: 54000 },
    ]).returning();
    const base = { tenantId: tenant.id, portfolioId: portfolio.id, name: "Sealmatic", action: "BUY", quantity: 1800, amount: 160000, tradeDate: "2026-08-25", appliedSnapshotId: snapshot.id };
    const [purchase, otherPurchase, mistakeBuy, mistakeSale] = await tx.insert(tradeTransactions).values([
      { ...base, entityId: owner.id, name: holdings[0].companyName, ticker: "SEAL", appliedHoldingId: holdings[0].id },
      { ...base, entityId: otherOwner.id, name: holdings[1].companyName, quantity: 540, amount: 50000, appliedHoldingId: holdings[1].id },
      { ...base, entityId: owner.id, tradeDate: "2026-09-03", appliedHoldingId: crypto.randomUUID() },
      { ...base, action: "SELL", tradeDate: "2026-09-15", appliedHoldingId: crypto.randomUUID() },
    ]).returning();
    const correct = (row: typeof purchase, reason = "Mistaken cleanup entry; no actual trade occurred.") =>
      retireMissingStockHistory(tx, tenant.id, user.id, row, reason);
    await assert.rejects(correct(purchase), /original holding still exists/);
    await assert.rejects(retireMissingStockHistory(tx, "other-tenant", user.id, mistakeBuy, "Not allowed here."), /limited/);
    await assert.rejects(correct({ ...mistakeBuy, contractNoteImportId: "import" }), /limited/);
    await assert.rejects(correct({ ...mistakeBuy, switchPairId: "switch" }), /limited/);
    await assert.rejects(correct(mistakeBuy, "short"), /10–500/);
    const report = async () => buildDirectEquityCompleteHistory({
      ledgerRows: await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id)),
      holdings: holdings.map(h => ({ ...h, portfolioId: portfolio.id, terminalDate: "2026-09-15" })),
      entityNames: { [owner.id]: "Primary owner", [otherOwner.id]: "Other owner" }, terminalDate: "2026-09-15",
    });
    const before = (await report()).currencies.flatMap(c => c.securities);
    assert.equal(before.length, 4, "two actual holdings plus two erroneous ledger-only records");
    const reversedBuy = await correct(mistakeBuy);
    const reversedSale = await correct(mistakeSale);
    assert.equal(reversedBuy.entryMode, "HISTORY_ONLY");
    assert.equal(reversedBuy.reversalOfTransactionId, mistakeBuy.id);
    assert.equal(reversedSale.reversalOfTransactionId, mistakeSale.id);
    await assert.rejects(correct(mistakeBuy), /already been reversed/);
    await assert.rejects(correct(reversedSale), /limited/);
    assert.deepEqual(await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id)), holdings);
    assert.deepEqual((await tx.select().from(snapshots).where(eq(snapshots.id, snapshot.id)))[0], snapshot);
    assert.deepEqual((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, mistakeBuy.id)))[0], mistakeBuy);
    const after = (await report()).currencies.flatMap(c => c.securities);
    assert.equal(after.length, 2);
    for (const security of after) {
      assert.equal(security.quantityReconciliation.status, "MATCHED");
      assert.equal(security.reconciliation.warnings.length, 0);
    }
    assert.deepEqual(new Set(after.map(s => s.quantityReconciliation.currentQuantity)), new Set([1800, 540]));
    assert.ok(otherPurchase.id);
    throw rollback;
  }), error => error === rollback);
});