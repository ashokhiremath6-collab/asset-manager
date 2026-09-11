import { strict as assert } from "node:assert";
import { test } from "node:test";
import { alternativePurchaseSummary } from "./alternative-purchase-summary";

test("restores saved purchase evidence even when no cash-flow ledger exists", () => {
  const result = alternativePurchaseSummary([{ purchaseValue: 100, quantity: 2, avgCost: 50 }], null, 125);
  assert.equal(result.purchaseValue, 100);
  assert.equal(result.gainValue, 25);
  assert.equal(result.gainPct, 25);
  assert.equal(result.purchaseDate, null);
  assert.equal(result.quantity, 2);
  assert.equal(result.avgCost, 50);
});

test("keeps saved dates, missing evidence and zero costs distinct", () => {
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 100, purchaseDate: "2020-01-01" }], "2021-01-01", 125).purchaseDate, "2021-01-01");
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 100, purchaseDate: "2020-01-01" }], null, 125).purchaseDate, "2020-01-01");
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 100 }, { purchaseValue: null }], null, 125).purchaseValue, null);
  assert.equal(alternativePurchaseSummary([], null, 125).purchaseValue, null);
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 0 }], null, 125).purchaseValue, 0);
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 0 }], null, 125).gainPct, null);
  assert.equal(alternativePurchaseSummary([{ purchaseValue: 100 }], null, null).gainValue, null);
});

test("aggregates complete cost evidence but never fabricates a combined purchase date", () => {
  const result = alternativePurchaseSummary([
    { purchaseValue: 100, purchaseDate: "2020-01-01" },
    { purchaseValue: 200, purchaseDate: "2021-01-01" },
  ], null, 270);
  assert.equal(result.purchaseValue, 300);
  assert.equal(result.gainValue, -30);
  assert.equal(result.gainPct, -10);
  assert.equal(result.purchaseDate, null);
  assert.equal(result.quantity, null);
});