import assert from "node:assert/strict";
import test from "node:test";
import { computeLiveHoldingMetrics } from "./live-holding-metrics";

test("live repricing recalculates gain and clears statement-as-of XIRR", () => {
  const metrics = computeLiveHoldingMetrics({
    quantity: 1,
    livePrice: 84,
    purchaseValue: 100,
  });

  assert.equal(metrics.currentValue, 84);
  assert.equal(metrics.gainValue, -16);
  assert.equal(metrics.gainPct, -16);
  assert.equal(metrics.irr, null);
});

test("a recent live gain does not manufacture XIRR from one aggregate purchase date", () => {
  const metrics = computeLiveHoldingMetrics({
    quantity: 1,
    livePrice: 102.03,
    purchaseValue: 100,
  });

  assert.ok(metrics.gainPct! > 2 && metrics.gainPct! < 2.1);
  assert.equal(metrics.irr, null);
});

test("live repricing clears XIRR when purchase-date evidence is unavailable", () => {
  const metrics = computeLiveHoldingMetrics({
    quantity: 10,
    livePrice: 12,
    purchaseValue: 100,
  });

  assert.equal(metrics.gainPct, 20);
  assert.equal(metrics.irr, null);
});