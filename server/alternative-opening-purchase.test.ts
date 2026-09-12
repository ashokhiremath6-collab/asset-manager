import assert from "node:assert/strict";
import test from "node:test";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";

const openingPurchase = { date: "2026-05-25", amount: 6195338 };
const distribution = { id: "corrected", date: "2026-08-01", amount: 156007.5, type: "DISTRIBUTION", entryKind: "CORRECTION", supersedesId: "original" };
const original = { id: "original", date: distribution.date, amount: distribution.amount, type: "INVESTMENT" };
const base = {
  currentValue: 6473544, terminalDate: "2026-08-04",
  expectedOpeningDate: openingPurchase.date, openingPurchase, includeCashFlows: true,
};

test("saved purchase and corrected distribution calculate without writing or counting the old investment", () => {
  const flows = [original, distribution];
  const before = JSON.stringify(flows);
  const result = calculatePmsXirrComparison({ ...base, flows });
  assert.equal(JSON.stringify(flows), before);
  assert.deepEqual(result.openingPurchaseUsed, openingPurchase);
  assert.equal(result.totalInvested, 6195338);
  assert.equal(result.totalReturned, 156007.5);
  assert.equal(result.includedFlowCount, 2);
  assert.equal(result.missingOpeningInvestment, false);
  assert.ok(result.calculatedPostTaxXirr! > .4 && result.calculatedPostTaxXirr! < .45);
  assert.equal(result.xirrCashFlows!.length, 3);
  assert.match(result.calculationBasis!, /no unrecorded intervening flows/);
});

test("an opening ledger investment takes precedence and is never counted twice", () => {
  const result = calculatePmsXirrComparison({ ...base, flows: [
    { date: openingPurchase.date, amount: openingPurchase.amount, type: "INVESTMENT" }, distribution,
  ] });
  assert.equal(result.openingPurchaseUsed, null);
  assert.equal(result.totalInvested, openingPurchase.amount);
  assert.equal(result.xirrCashFlows!.length, 3);
});

test("later contributions cannot be silently supplemented with snapshot purchase cost", () => {
  const result = calculatePmsXirrComparison({ ...base, flows: [original] });
  assert.equal(result.openingPurchaseUsed, null);
  assert.equal(result.calculatedXirr, null);
});

test("invalid, missing, zero or post-terminal purchase evidence cannot provide an opening", () => {
  for (const purchase of [null, { date: null, amount: 100 }, { date: "2026-02-31", amount: 100 },
    { date: "2026-09-01", amount: 100 }, { date: openingPurchase.date, amount: 0 },
    { date: openingPurchase.date, amount: NaN }]) {
    const result = calculatePmsXirrComparison({ ...base, openingPurchase: purchase, flows: [distribution] });
    assert.equal(result.openingPurchaseUsed, null);
    assert.equal(result.calculatedXirr, null);
  }
});

test("capital repayments and reversed investments require review, not reconstructed cost", () => {
  for (const flows of [
    [{ ...distribution, type: "PRINCIPAL_REPAYMENT" }],
    [original, { ...original, id: "reversed", entryKind: "REVERSAL", supersedesId: original.id }],
  ]) {
    assert.equal(calculatePmsXirrComparison({ ...base, flows }).openingPurchaseUsed, null);
  }
});

test("post-valuation income waits for a new valuation and generic PMS does not infer purchases", () => {
  const flows = [{ ...distribution, date: "2026-08-05" }];
  const result = calculatePmsXirrComparison({ ...base, flows });
  assert.equal(result.totalReturned, 0);
  assert.equal(result.afterValuationFlowCount, 1);
  assert.equal(result.xirrCashFlows!.length, 2);
  assert.equal(calculatePmsXirrComparison({ ...base, openingPurchase: null, flows }).calculatedXirr, null);
});