import assert from "node:assert/strict";
import test from "node:test";
import { buildInsightValuationBasis, insightValuationContext } from "@shared/ai-insight-valuation";

test("AI basis reconciles every Dashboard asset class to 370 crore without summing overlapping subsets", () => {
  const classes = {
    "Real Estate": 104, PMS: 71, LRS: 33, IIFL: 28, "Direct Equity": 26,
    "Mutual Funds": 22, "Promoter Investments": 20, "Private Investments": 15,
    "Bank Cash": 13, "Debt Funds": 10, "Private Equity": 6, "Short Term Funds": 5,
    "Fixed Income": 4, "Insurance Investments": 1, "Alternatives — Other": 12,
  };
  const dashboard = {
    totalValue: 370e7,
    typeBreakdown: Object.fromEntries(Object.entries(classes).map(([name, value]) => [name, value * 1e7])),
    portfolioBreakdown: [{ name: "Already counted", valueInr: 33e7, value: 999, currency: "USD" }],
    topPositions: [{ name: "Partial foreign position", currentValue: 200000, currency: "USD" }],
  };
  const basis = buildInsightValuationBasis(dashboard, "2026-10-20", "Selected entities");
  assert.equal(basis.totalValueInr, 370e7);
  assert.equal(basis.assetClasses.reduce((sum, row) => sum + row.valueInr, 0), basis.totalValueInr);
  assert.ok(Math.abs(basis.assetClasses.reduce((sum, row) => sum + row.allocationPct!, 0) - 100) < 1e-10);
  assert.equal(basis.assetClasses.find(row => row.name === "Real Estate")!.allocationPct, 104 / 370 * 100);
  assert.notEqual(basis.totalValueInr, 311.8e7);
  const context = insightValuationContext(basis, dashboard);
  assert.match(context, /"totalValueInr":3700000000/);
  assert.match(context, /"valueInr":null/); // No guessed FX for the native-only top position.
  assert.doesNotMatch(context, /"currentValue":200000|"value":999/);
});

test("scoped totals, negative cash and zero allocations retain the exact canonical values", () => {
  const basis = buildInsightValuationBasis({
    totalValue: 250, valuationComplete: false,
    typeBreakdown: { "Direct Equity": 300, "Bank Cash": -50, "Real Estate": 0 },
  }, "2026-10-20", "Selected entities");
  assert.equal(basis.totalValueInr, 250);
  assert.equal(basis.valuationComplete, false);
  assert.deepEqual(basis.assetClasses.map(row => row.allocationPct), [120, -20, 0]);
});

test("inconsistent or non-finite Dashboard figures stop generation, never create a balancing asset", () => {
  assert.throws(() => buildInsightValuationBasis({
    totalValue: 370e7, typeBreakdown: { PMS: 311.8e7 },
  }, "2026-10-20", "All entities"), /do not reconcile/);
  assert.throws(() => buildInsightValuationBasis({
    totalValue: NaN, typeBreakdown: {},
  }, "2026-10-20", "All entities"), /unavailable amounts/);
  assert.throws(() => buildInsightValuationBasis({
    totalValue: 1, typeBreakdown: { Cash: Infinity },
  }, "2026-10-20", "All entities"), /unavailable amounts/);
});
