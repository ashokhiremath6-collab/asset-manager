import assert from "node:assert/strict";
import test from "node:test";
import { reviewedStockHistoryPosition } from "./stock-history-position-review";
const holding = { quantity: 11650, purchaseValue: 9575076.30, marketPrice: 1005.70 };
const review = { confirm: true, expectedQuantity: 11650, expectedPurchaseValue: 9575076.30,
  quantity: 8600, purchaseValue: 7093016.80, reason: "Replace duplicate purchase using broker ledger" };
test("reviewed replacement changes units, remaining cost and mark together without mutating source evidence", () => {
  const original = structuredClone(holding);
  const result = reviewedStockHistoryPosition(holding, review, 8600);
  assert.equal(result.quantity, 8600);
  assert.equal(result.purchaseValue, 7093016.8);
  assert.equal(result.currentValue, 8649020);
  assert.equal(result.avgCost, 7093016.8 / 8600);
  assert.deepEqual(holding, original);
});
test("unapproved, stale, invalid and non-reconciled replacements fail before any write", () => {
  for (const changes of [{ confirm: false }, { reason: "" }, { expectedQuantity: 8600 },
    { expectedPurchaseValue: 1 }, { quantity: -1 }, { quantity: NaN }, { purchaseValue: -1 }])
    assert.throws(() => reviewedStockHistoryPosition(holding, { ...review, ...changes }, 8600));
  assert.throws(() => reviewedStockHistoryPosition(holding, review, 11650), /Net transactions/);
});
