import assert from "node:assert/strict";
import test from "node:test";
import { computeLiveHoldingMetrics } from "./live-holding-metrics";

test("live repricing recalculates gain and uses dated acquisition evidence for XIRR", () => {
  const metrics = computeLiveHoldingMetrics({
    quantity: 1,
    livePrice: 84,
    purchaseValue: 100,
    purchaseDate: "2025-01-01",
    terminalDate: "2026-01-01",
  });

  assert.equal(metrics.currentValue, 84);
  assert.equal(metrics.gainValue, -16);
  assert.equal(metrics.gainPct, -16);
  assert.ok(Math.abs(metrics.irr! - (-16)) < 0.01);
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

test("quantity-reconciled ledger cash flows produce live XIRR", () => {
  const metrics = computeLiveHoldingMetrics({
    quantity: 5,
    livePrice: 130,
    purchaseValue: 500,
    purchaseDate: null,
    terminalDate: "2026-01-01",
    cashFlows: [
      { date: new Date("2024-01-01T00:00:00.000Z"), amount: -1000 },
      { date: new Date("2025-01-01T00:00:00.000Z"), amount: 600 },
    ],
  });
  assert.ok(metrics.irr != null);
  assert.ok(metrics.irr! > 10 && metrics.irr! < 20);
});