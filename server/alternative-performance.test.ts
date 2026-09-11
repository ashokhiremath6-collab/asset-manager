import test from "node:test";
import assert from "node:assert/strict";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { combineAlternativePerformance } from "../shared/alternative-performance";
import { snapshotDateToIso } from "../shared/snapshot-date";

const opening = { id: "opening", type: "INVESTMENT", amount: 100, date: "2025-01-01" };
function performance(flows: any[], value = 100) {
  const result = calculatePmsXirrComparison({
    flows, currentValue: value, terminalDate: snapshotDateToIso("01-Jan-2026"),
    reportedXirrPct: 30, includeCashFlows: true,
  });
  return { ...result, calculationStatus: result.calculatedPostTaxXirr == null ? "incomplete" : "ok", asOfDate: "2026-01-01" };
}
test("net payouts and remaining MTM value enter XIRR exactly once", () => {
  const result = performance([opening,
    { type: "INTEREST", date: "2026-01-01", amount: 8, grossAmount: 10 },
    { type: "DIVIDEND", date: "2026-01-01", amount: 2 },
    { type: "PRINCIPAL_REPAYMENT", date: "2026-01-01", amount: 20 },
  ], 85);
  assert.ok(Math.abs(result.calculatedPostTaxXirr! - 0.15) < 1e-7);
  assert.ok(Math.abs(result.calculatedXirr! - 0.17) < 1e-7);
  assert.equal(result.xirrCashFlows!.length, 5);
  assert.equal(result.xirrCashFlows!.at(-1)!.amount, 85);
});
test("reported return never supplies missing cash-flow coverage", () => {
  const result = performance([]);
  assert.equal(result.reportedXirr, 0.3);
  assert.equal(result.calculatedPostTaxXirr, null);
  assert.equal(combineAlternativePerformance([{ currency: "INR", performance: result }]).value, null);
});
test("receipts after valuation remain excluded, corrections replace rather than double count", () => {
  const result = performance([opening,
    { ...opening, id: "corrected", entryKind: "CORRECTION", supersedesId: opening.id, amount: 110 },
    { type: "INTEREST", date: "2026-02-01", amount: 100 },
  ], 121);
  assert.equal(result.afterValuationFlowCount, 1);
  assert.ok(Math.abs(result.calculatedPostTaxXirr! - 0.1) < 1e-7);
  assert.deepEqual(result.xirrCashFlows!.map(flow => flow.amount), [-110, 121]);
  assert.equal(performance([opening, { type: "INTEREST", date: "bad", amount: 10 }]).calculatedPostTaxXirr, null);
});
test("combined XIRR sums dated cash flows, not current-value-weighted percentages", () => {
  const a = { currency: "INR", performance: performance([opening], 200) };
  const b = { currency: "INR", performance: performance([opening], 100) };
  assert.ok(Math.abs(combineAlternativePerformance([a, b]).value! - 50) < 1e-6);
  assert.notEqual(combineAlternativePerformance([a, b]).value, (100 * 200 + 0 * 100) / 300);
});
test("mixed currencies, valuation dates and partial coverage explicitly fail closed", () => {
  const a = { currency: "INR", performance: performance([opening], 110) };
  assert.match(combineAlternativePerformance([a, { ...a, currency: "USD" }]).reason!, /currency/);
  assert.match(combineAlternativePerformance([a, { ...a, performance: { ...a.performance, asOfDate: "2026-02-01" } }]).reason!, /common valuation/);
  assert.match(combineAlternativePerformance([a, { ...a, performance: performance([]) }]).reason!, /1 of 2/);
});