import assert from "node:assert/strict";
import test from "node:test";
import { calculateBlendedPmsXirr } from "@shared/pms-xirr";

test("blended PMS XIRR is weighted by current portfolio value", () => {
  const result = calculateBlendedPmsXirr([
    { latestValue: 30, irr: 10 },
    { latestValue: 70, irr: 20 },
  ]);
  assert.equal(result.xirr, 17);
  assert.equal(result.includedPortfolios, 2);
  assert.equal(result.coveredValue, 100);
});

test("blended PMS XIRR excludes unavailable and non-positive valuations", () => {
  const result = calculateBlendedPmsXirr([
    { latestValue: 50, irr: 12 },
    { latestValue: 25, irr: null },
    { latestValue: 0, irr: 30 },
    { latestValue: Number.NaN, irr: 15 },
  ]);
  assert.equal(result.xirr, 12);
  assert.equal(result.includedPortfolios, 1);
  assert.equal(result.coveredValue, 50);
});

test("blended PMS XIRR is unavailable when no valued portfolio has XIRR", () => {
  assert.equal(calculateBlendedPmsXirr([
    { latestValue: 100, irr: null },
    { latestValue: 0, irr: 10 },
  ]).xirr, null);
});