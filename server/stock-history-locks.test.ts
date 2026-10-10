import assert from "node:assert/strict";
import { test } from "node:test";
import {
  saveStockHistoryLock, loadStockHistoryLocks, projectLockedStockLedger,
  assertStockLedgerMutation, approveLockedHistoryChange, assertLockedStockImport,
  permitLockedStockTrade, StockHistoryLockedError,
} from "./stock-history-locks";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const holding = { id: "holding", positionId: "position", snapshotId: "snapshot", portfolioId: "portfolio",
  entityId: "owner", currency: "INR", quantity: 100, purchaseValue: 10000, avgCost: 100,
  currentValue: 15000, marketPrice: 150, purchaseDate: "2020-01-01", isin: "INE000A01001",
  ticker: "TEST", accountId: null, securityId: null, companyName: "Test stock" };
const old = { id: "original", tenantId: "tenant", portfolioId: "portfolio", entityId: "owner",
  currency: "INR", appliedHoldingId: "holding", appliedSnapshotId: "snapshot",
  action: "BUY", quantity: 100, price: 100, amount: 10000, tradeDate: "2020-01-01" };
const approved = { ...old, id: "approved", correctionOfTransactionId: "original" };
function journal() {
  const receipts: any[] = [];
  const connection = () => ({
    execute: async () => {},
    select: () => ({ from: () => ({ where: () => Object.assign(Promise.resolve([]), { orderBy: async () => receipts }) }) }),
    insert: () => ({ values: async (row: any) => { receipts.unshift(structuredClone(row)); } }),
  });
  return { tx: connection(), connection, receipts };
}
async function fixture() {
  const db = journal();
  const lock = await saveStockHistoryLock(db.tx, "tenant", "actor", holding, [old, approved]);
  return { ...db, lock };
}

test("protection adds metadata without changing approved financial rows", async () => {
  const before = structuredClone([old, approved, holding]);
  const { lock, receipts } = await fixture();
  assert.deepEqual([old, approved, holding], before);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].holdingFamily, "stock_history_lock");
  assert.equal(lock.transactions.length, 1);
  assert.equal(lock.transactions[0].id, "approved");
  assert.deepEqual(lock.retiredTransactionIds, ["original"]);
});
test("receipt fingerprints survive PostgreSQL JSONB key reordering", async () => {
  const { receipts, connection } = await fixture();
  const reorder = (v: any): any => Array.isArray(v) ? v.map(reorder) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).reverse().map(k => [k, reorder(v[k])])) : v;
  receipts[0].afterValues = reorder(receipts[0].afterValues);
  assert.equal((await loadStockHistoryLocks(connection(), "tenant"))[0].version, 1);
});
test("tampered protection metadata fails closed", async () => {
  const { receipts, connection } = await fixture();
  receipts[0].afterValues.stockHistoryLock.transactions[0].amount = 1;
  await assert.rejects(loadStockHistoryLocks(connection(), "tenant"), StockHistoryLockedError);
});
test("old or incomplete ledger results cannot reactivate superseded purchases", async () => {
  const { lock } = await fixture();
  const current = { ...holding, id: "new-snapshot-holding", snapshotId: "new-snapshot" };
  const projected = projectLockedStockLedger([current], [old], [lock]);
  assert.equal(projected.find(r => r.id === "original")?.reconciliationLockExcluded, true);
  const active = selectCurrentLedgerVersions(projected);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, "approved");
  assert.equal(active[0].appliedHoldingId, current.id);
  assert.equal(active[0].amount, 10000);
});
test("unapproved superseding entries cannot retire the protected parent", async () => {
  const { lock } = await fixture();
  const rogue = { ...approved, id: "rogue", correctionOfTransactionId: "approved", amount: 1 };
  const active = selectCurrentLedgerVersions(projectLockedStockLedger([holding], [approved, rogue], [lock]));
  assert.deepEqual(active.map(r => r.id), ["approved"]);
  assert.equal(active[0].amount, 10000);
});
test("portfolio report independently excludes retired or unapproved versions before supersession", async () => {
  const { lock } = await fixture();
  const rogue = { ...approved, id: "rogue", correctionOfTransactionId: "approved", amount: 1 };
  const report = (rows: any[]) => buildDirectEquityCompleteHistory({
    ledgerRows: projectLockedStockLedger([holding], rows, [lock]),
    holdings: [{ ...holding, valuationDate: "2026-10-08" }], terminalDate: "2026-10-08",
  });
  assert.deepEqual(report([old, approved, rogue]), report([old, approved]));
});
test("genuine new transactions and new market prices remain usable", async () => {
  const { lock, tx } = await fixture();
  const current = { ...holding, quantity: 110, currentValue: 22000, marketPrice: 200 };
  const additional = { ...old, id: "new-trade", correctionOfTransactionId: null,
    quantity: 10, amount: 1000, tradeDate: lock.throughDate };
  const active = selectCurrentLedgerVersions(projectLockedStockLedger([current], [approved, additional], [lock]));
  assert.deepEqual(active.map(r => r.id), ["approved", "new-trade"]);
  assert.equal(current.marketPrice, 200);
  assert.equal(await permitLockedStockTrade(tx, "tenant", holding, lock.throughDate), true);
  await assertStockLedgerMutation(tx, additional, "create");
});
test("protected transactions cannot be edited, deleted or reversed without approval", async () => {
  const { tx, lock } = await fixture();
  await assert.rejects(assertStockLedgerMutation(tx, approved, "update"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation(tx, approved, "delete"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation(tx, { ...old, id: "reversal", reversalOfTransactionId: "approved" }, "create"), StockHistoryLockedError);
  assert.throws(() => approveLockedHistoryChange(tx, lock, lock.version + 1, true), StockHistoryLockedError);
  assert.throws(() => approveLockedHistoryChange(tx, lock, lock.version, false), StockHistoryLockedError);
  approveLockedHistoryChange(tx, lock, lock.version, true);
  await assertStockLedgerMutation(tx, { ...old, id: "reversal", reversalOfTransactionId: "approved" }, "create");
});
test("locks do not transfer to a different owner, currency or portfolio", async () => {
  const { lock } = await fixture();
  for (const replacement of [{ entityId: "other" }, { currency: "USD" }, { portfolioId: "other" }]) {
    const other = { ...holding, ...replacement, id: "other-holding" };
    const projected = projectLockedStockLedger([other], [approved], [lock]);
    assert.notEqual(projected.find(r => r.id === "approved")?.appliedHoldingId, "other-holding");
  }
});
test("statement imports retain locked cost, units and purchase date but accept quotes", async () => {
  const { tx } = await fixture();
  const incoming = { ...holding, id: "imported", quantity: 100.01, purchaseValue: 10000.5,
    purchaseDate: "2026-01-01", currentValue: 20002, marketPrice: 200 };
  await assertLockedStockImport(tx, { id: "portfolio", tenantId: "tenant", type: "DIRECT_EQUITY",
    entityId: "owner", currency: "INR" }, [incoming], [holding]);
  assert.equal(incoming.quantity, 100);
  assert.equal(incoming.purchaseValue, 10000);
  assert.equal(incoming.purchaseDate, "2020-01-01");
  assert.equal(incoming.currentValue, 20000);
});
test("statement imports reject missing positions, identity changes and material differences", async () => {
  const portfolio = { id: "portfolio", tenantId: "tenant", type: "DIRECT_EQUITY", entityId: "owner", currency: "INR" };
  for (const incoming of [[], [{ ...holding, isin: "OTHER" }],
    [{ ...holding, quantity: 120 }], [{ ...holding, purchaseValue: 12000 }]]) {
    const { tx } = await fixture();
    await assert.rejects(assertLockedStockImport(tx, portfolio, incoming, [holding]), StockHistoryLockedError);
  }
});
test("later lock versions retain the full supersession chain", async () => {
  const { tx, lock } = await fixture();
  const next = { ...approved, id: "new-approved", correctionOfTransactionId: "approved" };
  const nextLock = await saveStockHistoryLock(tx, "tenant", "actor", holding, [old, approved, next], lock);
  assert.equal(nextLock.version, 2);
  assert.deepEqual(new Set(nextLock.retiredTransactionIds), new Set(["original", "approved"]));
  assert.deepEqual(selectCurrentLedgerVersions(projectLockedStockLedger([holding], [old, approved], [nextLock]))
    .map(r => r.id), ["new-approved"]);
});
