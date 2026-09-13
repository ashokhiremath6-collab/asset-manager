import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeNonnegativeFiniteNumber,
  normalizePrivateInvestmentPricing,
  reconcilePrivateInvestmentEdit,
  calculatePrivateInvestmentMetrics,
  isManualPrivateInvestmentSource,
} from "@shared/private-investment-domain";

test("explicit investment total edits persist through unit normalization and reload", () => {
  const before = { quantity: 30, avgCost: 10, marketPrice: 10, amountInvested: 300, currentValuation: 300 };
  const changes = reconcilePrivateInvestmentEdit(before, { amountInvested: 2500000 });
  const after = normalizePrivateInvestmentPricing({ ...before, ...changes });
  assert.equal(after.amountInvested, 2500000);
  assert.equal(after.quantity, 30);
  assert.equal(after.currentValuation, 300);
  assert.equal(normalizePrivateInvestmentPricing(after).amountInvested, 2500000);
  assert.equal(before.avgCost, 10);
  assert.equal(normalizePrivateInvestmentPricing({ ...before, ...reconcilePrivateInvestmentEdit(before, {
    ...before, amountInvested: 2500000,
  }) }).amountInvested, 2500000, "full editor payload ignores unchanged unit fields");
});

test("total edits preserve zero, clear missing prices, and reject conflicting simultaneous edits", () => {
  const before = { quantity: 30, avgCost: 10, marketPrice: 10, amountInvested: 300, currentValuation: 300 };
  assert.equal(reconcilePrivateInvestmentEdit(before, { amountInvested: 0 }).avgCost, 0);
  assert.equal(reconcilePrivateInvestmentEdit(before, { amountInvested: null }).avgCost, null);
  assert.equal(reconcilePrivateInvestmentEdit({ ...before, quantity: 0 }, { amountInvested: 2500000 }).avgCost, null);
  assert.equal(reconcilePrivateInvestmentEdit(before, { currentValuation: 600 }).marketPrice, 20);
  assert.throws(() => reconcilePrivateInvestmentEdit(before, { quantity: 40, amountInvested: 2500000 }), /does not match/);
  assert.equal(normalizePrivateInvestmentPricing({ ...before, ...reconcilePrivateInvestmentEdit(before, { quantity: 40 }) }).amountInvested, 400);
});

test("private investment complete unit pairs derive both totals", () => {
  assert.deepEqual(normalizePrivateInvestmentPricing({
    quantity: 10,
    avgCost: 12.5,
    marketPrice: 18,
    amountInvested: 999,
    currentValuation: 999,
  }), {
    quantity: 10,
    avgCost: 12.5,
    marketPrice: 18,
    amountInvested: 125,
    currentValuation: 180,
  });
});

test("private investment incomplete pairs preserve explicit legacy totals", () => {
  assert.deepEqual(normalizePrivateInvestmentPricing({
    quantity: 10,
    avgCost: null,
    marketPrice: undefined,
    amountInvested: 400,
    currentValuation: 550,
  }), {
    quantity: 10,
    avgCost: null,
    marketPrice: undefined,
    amountInvested: 400,
    currentValuation: 550,
  });
});

test("zero quantity and prices are valid and derive zero totals", () => {
  assert.deepEqual(normalizePrivateInvestmentPricing({
    quantity: "0",
    avgCost: 0,
    marketPrice: "25",
    amountInvested: 9,
    currentValuation: 9,
  }), {
    quantity: 0,
    avgCost: 0,
    marketPrice: 25,
    amountInvested: 0,
    currentValuation: 0,
  });
});

test("negative and non-finite numeric inputs are rejected", () => {
  assert.throws(() => normalizeNonnegativeFiniteNumber(-1, "quantity"), /must not be negative/);
  assert.throws(() => normalizeNonnegativeFiniteNumber(Infinity, "marketPrice"), /finite number/);
  assert.throws(() => normalizeNonnegativeFiniteNumber("not a number", "avgCost"), /finite number/);
});

test("private investment metrics calculate MOIC and annualized IRR from effective values", () => {
  const metrics = calculatePrivateInvestmentMetrics({
    amountInvested: 100,
    currentValuation: 121,
    investmentDate: "2024-01-01",
    status: "Active",
  }, new Date("2025-01-01T00:00:00Z"));
  assert.equal(metrics.moic, 1.21);
  assert.equal(metrics.irr, 20.95);
});

test("exited metrics use realized proceeds instead of stale valuation, including a zero-proceeds loss", () => {
  const common = {
    amountInvested: 100,
    currentValuation: 999,
    investmentDate: "2024-01-01",
    exitDate: "2025-01-01",
    status: "Exited",
  };
  assert.deepEqual(
    calculatePrivateInvestmentMetrics({ ...common, exitAmount: 150 }, new Date("2026-01-01T00:00:00Z")),
    { moic: 1.5, irr: 49.88 },
  );
  assert.deepEqual(
    calculatePrivateInvestmentMetrics({ ...common, exitAmount: 0 }, new Date("2026-01-01T00:00:00Z")),
    { moic: 0, irr: -100 },
  );
  // Older exited records without proceeds continue to use their stored value.
  assert.equal(calculatePrivateInvestmentMetrics(common, new Date("2026-01-01T00:00:00Z")).moic, 9.99);
});

test("exit proceeds are normalized and invalid values are rejected", () => {
  assert.equal(normalizePrivateInvestmentPricing({ exitAmount: "0" }).exitAmount, 0);
  assert.throws(() => normalizePrivateInvestmentPricing({ exitAmount: -1 }), /must not be negative/);
  assert.throws(() => normalizePrivateInvestmentPricing({ exitAmount: "Infinity" }), /finite number/);
});

test("only an explicit Manual source is protected from import refreshes", () => {
  assert.equal(isManualPrivateInvestmentSource("Manual"), true);
  assert.equal(isManualPrivateInvestmentSource(" manual "), true);
  assert.equal(isManualPrivateInvestmentSource("Import"), false);
  assert.equal(isManualPrivateInvestmentSource(null), false);
});