import assert from "node:assert/strict";
import test from "node:test";
import { applyHoldingCorrectionOverlay, canLegacyDirectHoldingUpdate, validateHoldingChanges } from "./holding-corrections";

test("holding correction overlays compose without changing source evidence", () => {
  const source = Object.freeze({ id: "h1", quantity: 10, currentValue: 100, rawRowJson: { original: true } });
  const effective = applyHoldingCorrectionOverlay(source, [
    { afterValues: { quantity: 12 } },
    { afterValues: { currentValue: 144 } },
  ]);
  assert.deepEqual(source, { id: "h1", quantity: 10, currentValue: 100, rawRowJson: { original: true } });
  assert.deepEqual(effective, { id: "h1", quantity: 12, currentValue: 144, rawRowJson: { original: true } });
});

test("delta corrections survive unrelated later source updates", () => {
  // Imports may refresh source metadata after a correction. A delta must alter
  // only the reviewed field, rather than restoring an old complete source row.
  const refreshedSource = { id: "h1", quantity: 10, currentValue: 105, marketPrice: 10.5 };
  const effective = applyHoldingCorrectionOverlay(refreshedSource, [
    { afterValues: { quantity: 12 } },
  ]);
  assert.deepEqual(effective, { id: "h1", quantity: 12, currentValue: 105, marketPrice: 10.5 });
});

test("holding corrections reject source and unknown fields", () => {
  assert.throws(
    () => validateHoldingChanges(["quantity", "currentValue"], { rawRowJson: { forged: true } }),
    /not editable/,
  );
  assert.throws(
    () => validateHoldingChanges(["quantity"], {}),
    /At least one/,
  );
  assert.deepEqual(validateHoldingChanges(["quantity"], { quantity: 2.5 }), { quantity: 2.5 });
  assert.throws(
    () => validateHoldingChanges(["quantity"], { quantity: -1 }),
    /must not be negative/,
  );
  assert.throws(
    () => validateHoldingChanges(["purchaseDate"], { purchaseDate: "not-a-date" }),
    /valid YYYY-MM-DD/,
  );
});

test("corrected effective values are the inputs an aggregate must total", () => {
  const rows = [
    applyHoldingCorrectionOverlay({ id: "a", currentValue: 100 }, [{ afterValues: { currentValue: 150 } }]),
    applyHoldingCorrectionOverlay({ id: "b", currentValue: 200 }, []),
  ];
  assert.equal(rows.reduce((total, row) => total + Number(row.currentValue || 0), 0), 350);
});

test("legacy source-backed updates are rejected while explicit manual rows remain compatible", () => {
  assert.equal(canLegacyDirectHoldingUpdate("equity_line", { source: "Wealth Register Report" }), false);
  assert.equal(canLegacyDirectHoldingUpdate("real_estate", { source: "Import (PDF)" }), false);
  assert.equal(canLegacyDirectHoldingUpdate("equity_line", { source: "manual" }), true);
  assert.equal(canLegacyDirectHoldingUpdate("real_estate", { source: null }), false);
  // Legacy families without a provenance flag are intentionally conservative.
  assert.equal(canLegacyDirectHoldingUpdate("debt_fund", { source: "manual" }), false);
});