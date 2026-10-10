import assert from "node:assert/strict";
import test from "node:test";
import { loadStockHistoryLocks, projectLockedStockLedger, lockableStockHistory } from "./stock-history-locks";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { reviewedStockProtectionScope as scope } from "./reviewed-stock-history-protection";
import { reviewedShivalikHistoryProtection as approved } from "./reviewed-shivalik-history-protection";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

test("approved broker fills reconcile once, preserve settlement cash, and follow the same position into later snapshots", async () => {
  const tx = { select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }) };
  const lock = (await loadStockHistoryLocks(tx, scope.tenantId))
    .find(l => l.positionId === approved.positionId)!;
  const holding = { ...scope, ...approved.baseline, entityId: approved.entityId,
    id: approved.positionId, currentValue: 2968560 };
  const manual = { ...scope, entityId: approved.entityId, id: approved.retiredTransactionIds[0],
    appliedHoldingId: "0104fdd8-3a62-4319-ba1a-9b3c65b77974",
    name: holding.companyName, action: "BUY", tradeDate: "2026-07-17",
    quantity: 2850, price: Math.fround(716.71), amount: Math.fround(2042623.5),
    entryMode: "HISTORY_ONLY" };
  const originals = [manual, ...lock.transactions.map(r => ({ ...r,
    appliedHoldingId: null, price: Math.fround(r.price), amount: Math.fround(r.amount) }))];
  const before = structuredClone(originals);
  for (const current of [holding, { ...holding, id: "later-statement-row", positionId: holding.id }]) {
    const projected = projectLockedStockLedger([current], originals, [lock]);
    const active = selectCurrentLedgerVersions(projected);
    assert.equal(active.length, 39);
    assert.equal(active.reduce((q, r) => q + r.quantity, 0), 2850);
    assert.equal(Math.round(active.reduce((q, r) => q + r.amount, 0) * 100), 204260959);
    assert.ok(active.every(r => r.appliedHoldingId === current.id));
    assert.equal(lockableStockHistory(current, projected).canLock, true);
    assert.equal(projected.find(r => r.id === manual.id)?.reconciliationLockExcluded, true);
    const report = buildDirectEquityCompleteHistory({
      holdings: [current], ledgerRows: projected, terminalDate: "2026-10-10",
    });
    assert.equal(report.currencies[0].securities.length, 1);
    const security = report.currencies[0].securities[0];
    assert.equal(security.quantityReconciliation.status, "MATCHED");
    assert.equal(security.quantityReconciliation.ledgerQuantity, 2850);
    assert.equal(Math.round(-security.flows.filter(f => f.amount < 0)
      .reduce((q, f) => q + f.amount, 0) * 100), 204260959);
    assert.equal(security.currentCycleStartDate, "2026-07-17");
    assert.ok(Number.isFinite(security.xirrPct));
    assert.equal(report.currencies[0].consolidated.xirrCoverage?.excludedPositionCount, 0);
    assert.deepEqual(projectLockedStockLedger([current], projected, [lock]), projected);
  }
  assert.deepEqual(originals, before);
});
