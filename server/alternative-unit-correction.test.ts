import { test } from "node:test";
import { strict as assert } from "node:assert";
import { alternativeUnitCorrection } from "./alternative-unit-correction";

test("corrects AIF denomination without changing wealth or source evidence", () => {
  const source = { quantity: 1, purchaseValue: 10000000, currentValue: 10000000 };
  const changes = alternativeUnitCorrection(source, 10000);
  assert.deepEqual(changes, { quantity: 10000, avgCost: 1000, marketPrice: 1000 });
  assert.deepEqual(Object.keys(changes).sort(), ["avgCost", "marketPrice", "quantity"]);
  assert.equal(source.quantity, 1);
  assert.equal(source.purchaseValue, 10000000);
});

test("preserves gains and zero valuation", () => {
  assert.deepEqual(alternativeUnitCorrection({ purchaseValue: 100, currentValue: 125 }, 10),
    { quantity: 10, avgCost: 10, marketPrice: 12.5 });
  assert.equal(alternativeUnitCorrection({ purchaseValue: 100, currentValue: 0 }, 10).marketPrice, 0);
});

test("rejects invalid quantities and missing or negative totals", () => {
  for (const units of [0, -1, NaN, Infinity, null, "10000"]) {
    assert.throws(() => alternativeUnitCorrection({ purchaseValue: 100, currentValue: 100 }, units));
  }
  for (const cost of [null, undefined, -1, NaN]) {
    assert.throws(() => alternativeUnitCorrection({ purchaseValue: cost, currentValue: 100 }, 10));
  }
});
