import assert from "node:assert/strict";
import test from "node:test";
import { benchmarkXirrColour, comparableBenchmarkXirr } from "@shared/asset-performance";

test("positive underperformance is red; negative outperformance is green; ties are neutral", () => {
  assert.equal(benchmarkXirrColour(12, 15), "text-red-600");
  assert.equal(benchmarkXirrColour(18, 15), "text-emerald-600");
  assert.equal(benchmarkXirrColour(-5, -10), "text-emerald-600");
  assert.equal(benchmarkXirrColour(15, 15), "text-foreground");
  assert.equal(benchmarkXirrColour(12, null), "text-foreground");
});
test("benchmark must cover identical cash flows and valuation date", () => {
  const benchmark = { name: "Test TRI", xirr: 15, matchedCashFlows: true, asOfDate: "2026-09-10" };
  assert.equal(comparableBenchmarkXirr({ asOfDate: "2026-09-10", benchmark }), 15);
  assert.equal(comparableBenchmarkXirr({ asOfDate: "2026-09-11", benchmark }), null);
  assert.equal(comparableBenchmarkXirr({ asOfDate: "2026-09-10", benchmark: { ...benchmark, matchedCashFlows: false } }), null);
  assert.equal(comparableBenchmarkXirr({ asOfDate: "2026-09-10", benchmark: { ...benchmark, xirr: NaN } }), null);
});