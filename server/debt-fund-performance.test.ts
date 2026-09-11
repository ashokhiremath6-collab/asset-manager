import test from "node:test";
import assert from "node:assert/strict";
import { debtFundPerformance } from "./debt-fund-performance";

const fund = {
  investedAmount: 100, currentValue: 121, purchaseDate: "28-08-25",
  sourceAsOfDate: "28-Aug-2026", updatedAt: "2026-09-11T00:00:00Z",
};
test("one-time Debt Fund XIRR uses saved dates and statement cutoff, not today", () => {
  const result = debtFundPerformance(fund);
  assert.equal(result.calculationStatus, "ok");
  assert.ok(Math.abs(result.calculatedXirr! - 0.21) < 1e-7);
  assert.equal(result.asOfDate, "2026-08-28");
  assert.equal(result.basis, "One-time purchase");
  assert.equal(fund.purchaseDate, "28-08-25");
});
test("missing, malformed and non-positive holding inputs do not produce a return", () => {
  for (const change of [
    { purchaseDate: null }, { purchaseDate: "31-02-25" }, { purchaseDate: "2026-08-28" },
    { purchaseDate: "2027-08-28" }, { investedAmount: 0 }, { investedAmount: -1 },
    { currentValue: null }, { currentValue: NaN }, { sourceAsOfDate: "bad date" },
    { sourceAsOfDate: null, updatedAt: null },
  ]) assert.equal(debtFundPerformance({ ...fund, ...change }).calculatedXirr, null);
});
test("recorded flows replace the assumed purchase and preserve corrections", () => {
  const flows = [
    { id: "original", date: "2025-08-28", type: "INVESTMENT", amount: 200 },
    { id: "corrected", supersedesId: "original", entryKind: "CORRECTION", date: "2025-08-28", type: "INVESTMENT", amount: 110 },
  ];
  const result = debtFundPerformance(fund, flows);
  assert.equal(result.basis, "Recorded cash flows");
  assert.ok(Math.abs(result.calculatedXirr! - 0.1) < 1e-7);
  assert.equal(debtFundPerformance(fund, [{ date: "invalid", type: "INVESTMENT", amount: 100 }]).calculatedXirr, null);
  assert.equal(debtFundPerformance(fund, [{ date: "2026-01-01", type: "DIVIDEND", amount: 5 }]).calculatedXirr, null);
});
test("manual valuation is respected and an invalid valuation never falls back", () => {
  const result = debtFundPerformance(fund, [], [{ valuationDate: "2026-08-28", amount: 110 }]);
  assert.ok(Math.abs(result.calculatedXirr! - 0.1) < 1e-7);
  assert.equal(debtFundPerformance(fund, [], [{ valuationDate: "bad", amount: 110 }]).calculatedXirr, null);
});
test("known redemptions prevent the one-purchase assumption", () => {
  const result = debtFundPerformance(fund, [], [], true);
  assert.equal(result.calculatedXirr, null);
  assert.match(result.unavailableReason!, /redemptions/);
});