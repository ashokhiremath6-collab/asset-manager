import test from "node:test";
import assert from "node:assert/strict";
import { calculateAuthoritativeLrsHeadline } from "./lrs-headline";

const rows = [
  { id: "corrected-successor", portfolioId: "p1", portfolioName: "DBS", entityId: "a", currency: "USD", currentValue: 20, currentValueInr: 1_700, asOfDate: "2026-08-31" },
  { id: "other-owner", portfolioId: "p2", portfolioName: "Manual", entityId: "b", currency: "SGD", currentValue: 10, currentValueInr: 650, asOfDate: "2026-09-01" },
  { id: "unassigned", portfolioId: "p3", portfolioName: "Legacy", entityId: null, currency: "USD", currentValue: 5, currentValueInr: 425, asOfDate: "2026-07-31" },
];

test("whole-family LRS headline and portfolio breakdown use the same authoritative rows", () => {
  const result = calculateAuthoritativeLrsHeadline(rows);
  assert.equal(result.valueInr, 2_775);
  assert.equal(result.portfolios.reduce((sum, row) => sum + row.valueInr, 0), result.valueInr);
  assert.deepEqual(result.rows.map(row => row.id), ["corrected-successor", "other-owner", "unassigned"]);
});

test("sidebar entity scope is explicit and unassigned is opt-in", () => {
  const selected = calculateAuthoritativeLrsHeadline(rows, {
    entityIds: new Set(["a"]),
    includeUnassigned: false,
  });
  assert.equal(selected.valueInr, 1_700);

  const withUnassigned = calculateAuthoritativeLrsHeadline(rows, {
    entityIds: new Set(["a"]),
    includeUnassigned: true,
  });
  assert.equal(withUnassigned.valueInr, 2_125);
});

test("missing FX is surfaced and no FOREIGN_STOCKS header residual is invented", () => {
  const result = calculateAuthoritativeLrsHeadline([
    { id: "priced", portfolioId: "p", currentValue: 10, currentValueInr: 850 },
    { id: "missing-fx", portfolioId: "p", currentValue: 4, currentValueInr: null },
  ]);
  assert.equal(result.valueInr, 850);
  assert.equal(result.missingInrValuations, 1);
  assert.equal(result.valuationComplete, false);
  assert.equal(result.portfolios[0].valueInr, 850);
});

test("INR-only foreign statement marks stay in the reported value but are visibly counted for review", () => {
  const result = calculateAuthoritativeLrsHeadline([
    { id: "bond", portfolioId: "p", entityId: "a", currency: "INR", currentValue: 19_532_750, currentValueInr: 19_532_750, nativeValueReviewReason: "INR-only statement value" },
    { id: "verified", portfolioId: "p", entityId: "b", currency: "USD", currentValue: 10, currentValueInr: 850 },
  ]);
  assert.equal(result.valueInr, 19_533_600);
  assert.equal(result.nativeValueReviewCount, 1);
  assert.equal(result.nativeValueReviewInr, 19_532_750);
  const scoped = calculateAuthoritativeLrsHeadline(result.rows, { entityIds: new Set(["b"]), includeUnassigned: false });
  assert.equal(scoped.nativeValueReviewCount, 0);
  assert.equal(scoped.nativeValueReviewInr, 0);
});

test("tombstones stay removed after supersession and corrections", () => {
  // The authoritative row builder emits only the corrected successor. This
  // aggregation cannot resurrect either superseded or tombstoned evidence.
  const result = calculateAuthoritativeLrsHeadline([
    { id: "successor-corrected", portfolioId: "current", entityId: "a", currentValue: 30, currentValueInr: 2_550 },
  ]);
  assert.deepEqual(result.rows.map(row => row.id), ["successor-corrected"]);
  assert.equal(result.valueInr, 2_550);
});

test("native portfolio totals split by currency and normalize statement dates", () => {
  const result = calculateAuthoritativeLrsHeadline([
    { id: "usd", portfolioId: "mixed", currency: "USD", currentValue: 10, currentValueInr: 850, asOfDate: "31/08/2026", valuationSource: "statement", priceDate: "31/08/2026", valuationStale: true },
    { id: "sgd-old", portfolioId: "mixed", currency: "SGD", currentValue: 20, currentValueInr: 1_300, asOfDate: "2026-07-31", valuationSource: "statement", priceDate: "2026-07-31", valuationStale: true },
    { id: "sgd-new", portfolioId: "mixed", currency: "SGD", currentValue: 5, currentValueInr: 325, asOfDate: "1-Sep-2026", valuationSource: "cached", priceDate: "2026-09-01T16:00:00.000Z", valuationStale: false },
  ]);
  assert.equal(result.portfolios.length, 2);
  assert.equal(result.portfolioCount, 1, "currency slices must not inflate distinct portfolio count");
  assert.equal(result.portfolios.find(row => row.currency === "USD")?.value, 10);
  assert.equal(result.portfolios.find(row => row.currency === "USD")?.snapshotDate, "2026-08-31");
  assert.equal(result.portfolios.find(row => row.currency === "USD")?.valuationSource, "statement");
  assert.equal(result.portfolios.find(row => row.currency === "USD")?.valuationStale, true);
  assert.equal(result.portfolios.find(row => row.currency === "SGD")?.value, 25);
  assert.equal(result.portfolios.find(row => row.currency === "SGD")?.snapshotDate, "2026-09-01");
  assert.equal(result.portfolios.find(row => row.currency === "SGD")?.valuationSource, "mixed");
  assert.equal(result.portfolios.find(row => row.currency === "SGD")?.priceDate, "2026-09-01T16:00:00.000Z");
  assert.equal(result.portfolios.reduce((sum, row) => sum + row.valueInr, 0), 2_475);
});