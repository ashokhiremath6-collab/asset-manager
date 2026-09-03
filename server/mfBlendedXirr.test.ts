import assert from "node:assert/strict";
import test from "node:test";
import { calculateBlendedMfXirr } from "@shared/mf-xirr";

test("blended mutual-fund XIRR is weighted by current holding value", () => {
  const result = calculateBlendedMfXirr([
    { irr: 10, currentValue: 100 },
    { irr: 20, currentValue: 300 },
  ]);
  assert.equal(result.xirr, 17.5);
  assert.equal(result.includedHoldings, 2);
});

test("blended mutual-fund XIRR excludes unavailable and non-positive valuations", () => {
  const result = calculateBlendedMfXirr([
    { irr: null, currentValue: 500 },
    { irr: 30, currentValue: 0 },
    { irr: 12, currentValue: 200 },
  ]);
  assert.equal(result.xirr, 12);
  assert.equal(result.includedHoldings, 1);
});