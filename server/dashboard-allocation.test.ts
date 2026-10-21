import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDashboardAllocation, dashboardAllocationBucket } from "../shared/dashboard-allocation";

test("both allocation charts use the exact Dashboard amounts and separate denominators", () => {
  const result = buildDashboardAllocation({
    "Direct Equity": 25, PMS: 70, "Mutual Funds": 22, "Equity ETFs": 1,
    "Private Equity": 6, "Promoter Investments": 19,
    "Debt Funds": 10, "Fixed Income": 5, "Short Term Funds": 5,
    "Alternatives — Debentures": 3, "Real Estate": 104,
    LRS: 31, IIFL: 28, "Bank Cash": 13, "Private Investments": 15,
    "Alternatives — Commodity": 1, "Insurance Investments": 1,
  }, 359);
  assert.equal(result.total, 359);
  assert.equal(result.excludingRealEstateTotal, 255);
  assert.deepEqual(result.included, [
    { name: "Equity", value: 143 }, { name: "Debt", value: 23 },
    { name: "Others", value: 89 }, { name: "Real Estate", value: 104 },
  ]);
  assert.equal(result.excluded.length, 3);
  assert.equal(result.excluded.reduce((sum, row) => sum + row.value, 0), result.excludingRealEstateTotal);
  assert.equal(result.included.reduce((sum, row) => sum + row.value / result.total * 100, 0), 100);
});

test("unknown and mixed classes are not guessed as equity; commodity bonds are not plain debt", () => {
  for (const name of ["LRS", "IIFL", "Private Investments", "Bank Cash", "Alternatives — Commodity", "New class"]) {
    assert.equal(dashboardAllocationBucket(name), "Others");
  }
  assert.equal(dashboardAllocationBucket("Short-Term Funds"), "Debt");
});

test("empty and real-estate-only views do not invent non-property amounts", () => {
  assert.equal(buildDashboardAllocation({}, 0).total, 0);
  assert.equal(buildDashboardAllocation({ "Real Estate": 100 }, 100).excludingRealEstateTotal, 0);
});

test("nonfinite, negative or mismatched totals fail visibly instead of balancing them", () => {
  assert.throws(() => buildDashboardAllocation({ PMS: 50 }, 100), /do not match/);
  assert.throws(() => buildDashboardAllocation({ PMS: NaN }, 0), /unavailable/);
  assert.throws(() => buildDashboardAllocation({ PMS: -10 }, -10), /negative/);
});
