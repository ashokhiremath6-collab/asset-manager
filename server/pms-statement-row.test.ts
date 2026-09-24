import assert from "node:assert/strict";
import { test } from "node:test";
import { pmsEffectiveStatementValue, pmsStatementCostAndGain } from "./pms-statement-row";

test("historical PMS report shows retained holdings cost, not original contributed capital", () => {
  const value = 142403471.63;
  const cost = 157912313.27;
  const result = pmsStatementCostAndGain(
    { capitalEvidence: { holdingsCost: cost } }, 166768992, value, true,
  );
  assert.equal(result.holdingsCost, cost);
  assert.ok(Math.abs(result.gainValue! - (value - cost)) < 0.001);
  assert.ok(result.gainPct! < 0);
});

test("reports without cost evidence keep capital as a distinct fallback; invalid evidence is ignored", () => {
  assert.deepEqual(pmsStatementCostAndGain(null, 100, 120, true),
    { holdingsCost: null, gainValue: 20, gainPct: 20 });
  assert.equal(pmsStatementCostAndGain({ capitalEvidence: { holdingsCost: -5 } }, 100, 120, true).holdingsCost, null);
  assert.equal(pmsStatementCostAndGain({ capitalEvidence: { holdingsCost: 90 } }, 100, 120, false).holdingsCost, null);
});

test("single-owner value corrections adjust the statement headline without discarding its residual", () => {
  const holding = { currentValue: 115, correction: {
    correctedFields: ["currentValue"],
    sourceValues: { currentValue: 100 },
  } };
  assert.equal(pmsEffectiveStatementValue({
    latest: { totalValue: 110 }, holdings: [holding],
  }), 125);
  assert.equal(pmsEffectiveStatementValue({
    latest: { totalValue: 110 }, holdings: [holding], partial: true,
  }), 115);
  assert.equal(pmsEffectiveStatementValue({
    latest: { totalValue: 110 }, holdings: [holding], authoritativeValue: 200,
  }), 200);
});