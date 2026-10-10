import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reviewedArtemisScope as scope, reviewedArtemisHistoryProtection as approved,
  projectReviewedArtemisTrades } from "./reviewed-artemis-history";
import { loadStockHistoryLocks, projectLockedStockLedger, lockableStockHistory } from "./stock-history-locks";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const tx = { select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }) };
const original = { ...scope, ...approved.transactions[0], currency: "INR",
  name: "Artemis Medical Services Ltd.", appliedHoldingId: null };

test("approved purchase links once, preserves source cash and date, and reconciles to 2500 shares", async () => {
  const linked = projectReviewedArtemisTrades([original], scope.tenantId);
  assert.equal(original.appliedHoldingId, null);
  assert.equal(original.name, "Artemis Medical Services Ltd.");
  assert.equal(linked[0].reviewedOriginalName, original.name);
  assert.equal(linked[0].name, "Artemis Medicare Services Ltd.");
  assert.equal(linked[0].appliedHoldingId, scope.positionId);
  assert.equal(linked[0].amount, 809250);
  assert.equal(linked[0].tradeDate, "2021-05-12");
  assert.deepEqual(projectReviewedArtemisTrades(linked, scope.tenantId), linked);
  const lock = (await loadStockHistoryLocks(tx, scope.tenantId)).find(row => row.positionId === scope.positionId)!;
  const holding = { ...scope, ...approved.baseline, id: scope.positionId, currency: "INR", currentValue: 900000 };
  const projected = projectLockedStockLedger([holding], linked, [lock]);
  const active = selectCurrentLedgerVersions(projected);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, original.id);
  assert.equal(lockableStockHistory(holding, projected).canLock, true);
  const report = buildDirectEquityCompleteHistory({ holdings: [holding], ledgerRows: projected, terminalDate: "2026-10-10" });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.currentQuantity, 2500);
  assert.equal(position.xirrPct == null, false);
  const successor = { ...holding, id: "later-snapshot", positionId: scope.positionId };
  const later = projectLockedStockLedger([successor], linked, [lock]);
  assert.equal(selectCurrentLedgerVersions(later)[0].appliedHoldingId, successor.id);
});

test("association is scoped and never links conflicting financial evidence", () => {
  assert.deepEqual(projectReviewedArtemisTrades([original], "another-tenant"), [original]);
  for (const change of [{ entityId: "another-owner" }, { amount: 809251 },
    { quantity: 2501 }, { tradeDate: "2021-05-13" }, { appliedHoldingId: "another-position" }]) {
    const row = { ...original, ...change };
    assert.deepEqual(projectReviewedArtemisTrades([row], scope.tenantId), [row]);
  }
  const storage = readFileSync(new URL("./storage.ts", import.meta.url), "utf8");
  assert.match(storage, /return projectReviewedArtemisTrades\(projectReviewedCholaTrades\(projectReviewedIrbTrades\(projectManualEvidenceLinks/);
});
