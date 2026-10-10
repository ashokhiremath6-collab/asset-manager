import assert from "node:assert/strict";
import test from "node:test";
import {
  loadStockHistoryLocks, projectLockedStockLedger, assertStockLedgerMutation,
  assertLockedStockPositionChange, assertLockedStockImport, permitLockedStockTrade,
  approveLockedHistoryChange, StockHistoryLockedError,
} from "./stock-history-locks";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { reviewedStockProtectionScope as scope } from "./reviewed-stock-history-protection";

const transaction = () => ({
  execute: async () => {},
  select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }),
});
test("approved locks exist without a new import or database write and are tenant-scoped", async () => {
  const tx = transaction();
  const locks = await loadStockHistoryLocks(tx, scope.tenantId);
  assert.equal(locks.length, 5);
  assert.deepEqual(locks.map(l => l.transactions.reduce((q, r) => q + r.quantity, 0)), [540, 37352, 2850, 102300, 2500]);
  assert.deepEqual(await loadStockHistoryLocks(tx, "another-tenant"), []);
});
test("protected financial edits, reversals, stale openings and duplicate broker imports are blocked", async () => {
  const tx = transaction();
  const locks = await loadStockHistoryLocks(tx, scope.tenantId);
  for (const lock of locks) {
    const saved = lock.transactions[0];
    await assert.rejects(assertStockLedgerMutation(tx, saved, "update"), StockHistoryLockedError);
    await assert.rejects(assertStockLedgerMutation(tx, saved, "delete"), StockHistoryLockedError);
    await assert.rejects(assertStockLedgerMutation(tx, {
      ...saved, id: "unapproved-reversal", reversalOfTransactionId: saved.id,
    }, "create"), StockHistoryLockedError);
    const holding = { ...lock.baseline, ...lock, id: lock.positionId };
    await assert.rejects(assertLockedStockPositionChange(tx, scope.tenantId, holding,
      { purchaseDate: "2024-04-01", quantity: 1 }), StockHistoryLockedError);
    await assertLockedStockPositionChange(tx, scope.tenantId, holding, { currentValue: 999999 });
    const originals = [...lock.transactions, ...lock.retiredTransactionIds.map(id => ({
      ...saved, id, amount: 1, quantity: 999999,
    }))];
    const projected = projectLockedStockLedger([holding], originals, [lock]);
    assert.deepEqual(selectCurrentLedgerVersions(projected).map(r => r.id), lock.transactions.map(r => r.id));
    const portfolio = { id: lock.portfolioId, tenantId: lock.tenantId,
      entityId: lock.entityId, type: "DIRECT_EQUITY" };
    await assert.rejects(assertLockedStockImport(tx, portfolio,
      [{ ...holding, quantity: holding.quantity + 100 }],
      locks.map(l => ({ ...l.baseline, ...l, id: l.positionId }))), StockHistoryLockedError);
    const quote = { ...holding, currentValue: 999999, marketPrice: 500 };
    const sameOwner = locks.filter(l => l.entityId === lock.entityId && l.positionId !== lock.positionId)
      .map(l => ({ ...l.baseline, ...l, id: l.positionId }));
    await assertLockedStockImport(tx, portfolio, [quote, ...sameOwner], [holding, ...sameOwner]);
    assert.equal(quote.marketPrice, 500);
  }
  const seal = locks[0];
  const broker = { ...seal.transactions[0], id: "new-import-copy", appliedHoldingId: null,
    contractNoteImportId: "new-note", isin: seal.baseline.reviewedEvidenceIsin };
  await assert.rejects(assertStockLedgerMutation(tx, broker, "create"), StockHistoryLockedError);
  const sealHolding = { ...seal.baseline, ...seal, id: seal.positionId };
  assert.ok(projectLockedStockLedger([sealHolding], [broker], [seal])[0].reconciliationLockExcluded);
});
test("genuine later trades remain allowed; changing old history requires explicit approval", async () => {
  const tx = transaction();
  const locks = await loadStockHistoryLocks(tx, scope.tenantId);
  for (const lock of locks) {
    const holding = { ...lock.baseline, ...lock, id: lock.positionId };
    const later = { ...lock.transactions[0], id: "later-buy", tradeDate: "2026-10-11",
      correctionOfTransactionId: null, quantity: 10, amount: 8000 };
    assert.equal(await permitLockedStockTrade(tx, scope.tenantId, holding, later.tradeDate), true);
    await assertStockLedgerMutation(tx, later, "create");
    assert.ok(selectCurrentLedgerVersions(projectLockedStockLedger([holding], [later], [lock]))
      .some(r => r.id === later.id));
    assert.throws(() => approveLockedHistoryChange(tx, lock, lock.version, false), StockHistoryLockedError);
    approveLockedHistoryChange(tx, lock, lock.version, true);
    await assertStockLedgerMutation(tx, lock.transactions[0], "update");
  }
});
