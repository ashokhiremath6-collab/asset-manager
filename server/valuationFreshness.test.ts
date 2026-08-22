import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyValuationSource,
  isValuationDateStale,
  latestValuationDate,
} from "./valuationFreshness";

test("valuation source distinguishes cached, mixed, and statement fallback", () => {
  assert.equal(classifyValuationSource(2, 2), "cached");
  assert.equal(classifyValuationSource(1, 2), "mixed");
  assert.equal(classifyValuationSource(0, 2), "statement");
  assert.equal(classifyValuationSource(0, 0), undefined);
});

test("valuation freshness keeps weekend closing data usable but flags old data", () => {
  const monday = new Date("2026-08-24T09:00:00.000Z").getTime();
  assert.equal(isValuationDateStale("2026-08-21", monday), false);
  assert.equal(isValuationDateStale("2026-08-18", monday), true);
  assert.equal(isValuationDateStale(null, monday), true);
});

test("latest valuation date handles ISO and AMFI date formats", () => {
  assert.equal(
    latestValuationDate(["20-Aug-2026", "2026-08-21", null]),
    "2026-08-21",
  );
});