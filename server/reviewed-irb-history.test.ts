import assert from "node:assert/strict";
import test from "node:test";
import { irbScope as scope, reviewedIrbHistoryProtection as approved,
  projectReviewedIrbHolding, projectReviewedIrbTrades } from "./reviewed-irb-history";
import { loadStockHistoryLocks, projectLockedStockLedger, assertStockLedgerMutation,
  assertStoredStockHoldingWrite, assertLockedStockImport, lockableStockHistory,
  permitLockedStockTrade, assertLockedStockPositionChange } from "./stock-history-locks";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

const tx = () => ({
  execute: async () => {},
  select: () => ({ from: () => ({
    where: () => ({ orderBy: async () => [] }),
    innerJoin: () => ({ where: async () => [{ portfolio: { id: scope.portfolioId,
      type: "ALTERNATIVES", tenantId: scope.tenantId } }] }),
  }) }),
});
const source = { ...approved.baseline, id: scope.positionId, snapshotId: scope.snapshotId,
  entityId: scope.entityId, quantity: 1, avgCost: 6195338, marketPrice: 6473544,
  purchaseDate: null, currentValue: 6473544, isin: null };
const originals = approved.transactions.map((row, index) => ({
  ...row, tenantId: scope.tenantId, portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  portfolioType: "DIRECT_EQUITY",
  entityId: index < 18 ? "385d6231-c13c-476c-85b1-5e5035137e62" : scope.entityId,
  appliedHoldingId: null,
}));

test("approved IRB links 28 fills once to the existing Alternatives holding without changing cash, dates or value", async () => {
  const before = structuredClone(originals);
  const holding = { ...projectReviewedIrbHolding(source, scope.tenantId),
    portfolioId: scope.portfolioId, currency: "INR" };
  assert.equal(holding.quantity, 102300);
  assert.equal(holding.purchaseValue, 6195338);
  assert.equal(holding.currentValue, 6473544);
  assert.equal(holding.isin, scope.isin);
  assert.equal(holding.reviewedStockHistory, true);
  const projected = projectReviewedIrbTrades(originals, scope.tenantId);
  assert.equal(projected.length, 28);
  assert.equal(projected.reduce((n, row) => n + row.quantity, 0), 102300);
  assert.ok(projected.every(row => row.entityId === scope.entityId && row.portfolioId === scope.portfolioId));
  assert.deepEqual(projected.map(row => [row.id,row.amount,row.tradeDate]),
    originals.map(row => [row.id,row.amount,row.tradeDate]));
  assert.deepEqual(projectReviewedIrbTrades(projected, scope.tenantId), projected);
  const locks = await loadStockHistoryLocks(tx(), scope.tenantId);
  const lock = locks.find(row => row.positionId === scope.positionId)!;
  assert.equal(lock.portfolioId, scope.portfolioId);
  assert.equal(lock.transactions.length, 28);
  const linked = projectLockedStockLedger([holding], projected, [lock]);
  assert.equal(selectCurrentLedgerVersions(linked).length, 28);
  assert.equal(lockableStockHistory(holding, linked).canLock, true);
  assert.deepEqual(originals, before);
  assert.deepEqual(projectReviewedIrbTrades(originals, "another-tenant"), originals);
  assert.equal(projectReviewedIrbHolding(source, "another-tenant").quantity, 1);
});

test("a genuine new trade is additive; overlapping backdated evidence cannot replace the approved IRB baseline", async () => {
  const connection = tx();
  const holding = { ...projectReviewedIrbHolding(source, scope.tenantId),
    portfolioId: scope.portfolioId, currency: "INR" };
  await assert.rejects(permitLockedStockTrade(connection, scope.tenantId, holding, "2026-05-27"), /predates protected history/);
  assert.equal(await permitLockedStockTrade(connection, scope.tenantId, holding, "2026-10-11"), true);
  await assertStoredStockHoldingWrite(connection, source, { quantity: 102400 });
  await assert.rejects(assertLockedStockPositionChange(tx(), scope.tenantId, holding,
    { quantity: 1 }), /protected|Protected/);
  const lock = (await loadStockHistoryLocks(connection, scope.tenantId))
    .find(row => row.positionId === scope.positionId)!;
  const added = { ...originals[0], id: "new-trade", portfolioId: scope.portfolioId,
    entityId: scope.entityId, quantity: 100, amount: 6500, tradeDate: "2026-10-11",
    appliedHoldingId: scope.positionId };
  const result = projectLockedStockLedger([holding], [...projectReviewedIrbTrades(originals, scope.tenantId), added], [lock]);
  assert.equal(result.reduce((total, row) => total + row.quantity, 0), 102400);
  assert.deepEqual(result.slice(0,28).map(row => [row.id,row.amount,row.tradeDate]),
    originals.map(row => [row.id,row.amount,row.tradeDate]));
  const laterSource = projectReviewedIrbHolding({ ...source, quantity: 102400,
    purchaseValue: 6201838, currentValue: 6656000 }, scope.tenantId);
  assert.equal(laterSource.quantity, 102400);
  assert.equal(laterSource.purchaseValue, 6201838);
});

test("IRB history and existing Alternatives position reject destructive edits and duplicate stock imports", async () => {
  await assert.rejects(assertStockLedgerMutation(tx(), originals[0], "delete"), /protected history/);
  await assert.rejects(assertStoredStockHoldingWrite(tx(), source), /cannot be deleted/);
  await assert.rejects(assertStoredStockHoldingWrite(tx(), { ...source, quantity: 102300 }, { quantity: 1 }), /protected|Protected/);
  await assert.rejects(assertStockLedgerMutation(tx(), {
    ...originals[0], entityId: scope.entityId,
  }, "create"), /Alternatives/);
  await assert.rejects(assertLockedStockImport(tx(), {
    id: "another-portfolio", tenantId: scope.tenantId, type: "DIRECT_EQUITY",
  }, [{ entityId: scope.entityId, isin: scope.isin }], []), /duplicate/);
});
