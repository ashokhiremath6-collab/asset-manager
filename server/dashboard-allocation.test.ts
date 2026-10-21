import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDashboardAllocation, dashboardAllocationBucket, splitLrsAllocation } from "../shared/dashboard-allocation";

test("both allocation charts use the exact Dashboard amounts and separate denominators", () => {
  const result = buildDashboardAllocation({
    "Direct Equity": 25, PMS: 70, "Mutual Funds": 22, "Equity ETFs": 1,
    "Private Equity": 6, "Promoter Investments": 19,
    "Debt Funds": 10, "Fixed Income": 5, "Short Term Funds": 5,
    "Alternatives — Debentures": 3, "Real Estate": 104,
    LRS: 31, IIFL: 28, "Bank Cash": 13, "Private Investments": 15,
    "Alternatives — Commodity": 1, "Insurance Investments": 1,
  }, 359, { equity: 21, debt: 6, eln: 4 });
  assert.equal(result.total, 359);
  assert.equal(result.excludingRealEstateTotal, 255);
  assert.deepEqual(result.included, [
    { name: "Equity", value: 207 }, { name: "Debt", value: 29 },
    { name: "Others", value: 19 }, { name: "Real Estate", value: 104 },
  ]);
  assert.equal(result.excluded.length, 3);
  assert.equal(result.excluded.reduce((sum, row) => sum + row.value, 0), result.excludingRealEstateTotal);
  assert.ok(Math.abs(result.included.reduce((sum, row) => sum + row.value / result.total * 100, 0) - 100) < 1e-10);
  assert.deepEqual(result.othersClasses, ["Alternatives — Commodity", "Bank Cash", "Insurance Investments", "LRS — ELNs"]);
});

test("unknown and mixed classes are not guessed as equity; commodity bonds are not plain debt", () => {
  for (const name of ["Bank Cash", "Alternatives — Commodity", "New class"]) {
    assert.equal(dashboardAllocationBucket(name), "Others");
  }
  assert.equal(dashboardAllocationBucket("Short-Term Funds"), "Debt");
  assert.equal(dashboardAllocationBucket("IIFL"), "Equity");
  assert.equal(dashboardAllocationBucket("Private Investments"), "Equity");
});

test("LRS splits current INR positions, not native amounts or portfolio names", () => {
  const result = splitLrsAllocation([
    { investmentType: "ORDINARY SHARES", currentValueInr: 150 },
    { investmentType: "MUTUAL FUNDS", currentValueInr: 50 },
    { investmentType: "BONDS & DEBENTURES", currentValueInr: 30 },
    { name: "Floating Rate Note, Issuer: Example", currentValueInr: 10 },
    { investmentType: "ELN (FIXED COUPON RATE)", currentValueInr: 20 },
    { name: "Equity Linked Note (Other)", currentValueInr: 5 },
    { investmentType: "ORDINARY SHARES", currentValueInr: null },
    { investmentType: "ORDINARY SHARES", currentValueInr: 0 },
  ]);
  assert.deepEqual(result, { equity: 200, debt: 40, eln: 25 });
  const chart = buildDashboardAllocation({ LRS: 265, IIFL: 100, "Private Investments": 50 }, 415, result);
  assert.deepEqual(chart.included.slice(0, 3), [
    { name: "Equity", value: 350 }, { name: "Debt", value: 40 }, { name: "Others", value: 25 },
  ]);
  assert.throws(() => buildDashboardAllocation({ LRS: 266 }, 266, result), /same Dashboard valuation basis/);
  assert.throws(() => buildDashboardAllocation({ LRS: 265 }, 265), /same Dashboard valuation basis/);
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
