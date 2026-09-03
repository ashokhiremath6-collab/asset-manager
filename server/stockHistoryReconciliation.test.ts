import assert from "node:assert/strict";
import test from "node:test";
import {
  isEditableStockHistoryRow,
  reconcileStockHistory,
  sameStockHistoryVersion,
} from "@shared/stock-history-reconciliation";

test("paired DBS settlement legs stay immutable while quantity and income rows remain editable", () => {
  assert.equal(isEditableStockHistoryRow({ action: "BUY", legKind: "SECURITY" }), true);
  assert.equal(isEditableStockHistoryRow({ action: "BUY", legKind: "CASH" }), false);
  assert.equal(isEditableStockHistoryRow({ action: "DIVIDEND", legKind: "CASH" }), true);
  assert.equal(isEditableStockHistoryRow({ action: "FX_OUT", legKind: "FX" }), false);
});

test("full stock history reconciles only when buys less sells equal current units", () => {
  assert.equal(reconcileStockHistory([
    { action: "BUY", quantity: 63_800 },
    { action: "BUY", quantity: 37_352 },
    { action: "BUY", quantity: 850 },
    { action: "SELL", quantity: 37_352 },
    { action: "SELL", quantity: 27_298 },
  ], 37_352).reconciled, true);

  const incomplete = reconcileStockHistory([
    { action: "BUY", quantity: 37_352 },
    { action: "BUY", quantity: 850 },
    { action: "SELL", quantity: 37_352 },
    { action: "SELL", quantity: 27_298 },
  ], 37_352);
  assert.equal(incomplete.reconciled, false);
  assert.equal(incomplete.difference, -63_800);
});

test("dividend payouts do not change unit reconciliation", () => {
  const result = reconcileStockHistory([
    { action: "BUY", quantity: 100 },
    { action: "DIVIDEND", quantity: 0 },
    { action: "SELL", quantity: 40 },
  ], 60);
  assert.equal(result.reconciled, true);
  assert.equal(result.netQuantity, 60);
});

test("confirmation rejects a stale or incomplete active-ledger version", () => {
  assert.equal(sameStockHistoryVersion(["a", "b"], ["b", "a"]), true);
  assert.equal(sameStockHistoryVersion(["a"], ["a", "b"]), false);
  assert.equal(sameStockHistoryVersion(["a", "a"], ["a"]), true);
});