import { test } from "node:test";
import assert from "node:assert/strict";
import { alternativeValuationResult, mergeAlternativeValuation } from "./alternative-valuation-extraction";

test("non-PMS labels never discard an Alternatives valuation; harmless numeric/date formats normalise", () => {
  const result = alternativeValuationResult({
    isPmsDocument: false, fundName: "Emerging India Credit Opportunities Fund I Class A1",
    asOfDate: "30/09/2026", currentValue: "₹1,77,00,000.25", holdingsCost: null,
  });
  assert.equal(result.currentValue, 17700000.25);
  assert.equal(result.asOfDate, "2026-09-30");
  assert.equal(result.invested, null);
  assert.deepEqual(result.capitalFlows, []);
  assert.deepEqual(result.errors, []);
});
test("missing and ambiguous fields ask focused questions without erasing independent evidence", () => {
  const result = alternativeValuationResult({ asOfDate: "2026-09-30", currentValue: null,
    holdingsCost: 12345678.25, holdingsCostLabel: "Acquisition cost", rSI: 12.5, errors: ["Two share classes have different total NAVs."] });
  assert.equal(result.asOfDate, "2026-09-30");
  assert.equal(result.invested, 12345678.25);
  assert.equal(result.currentValue, null);
  assert.equal(result.irrPct, null);
  assert.equal(result.rSI, 12.5);
  assert.match(result.errors.join(" "), /share classes.*total investment value/s);
});
test("vision fills a missing NAV while preserving readable source fields", () => {
  const result = alternativeValuationResult(mergeAlternativeValuation(
    { asOfDate: "2026-09-30", currentValue: null, holdingsCost: 20000000, holdingsCostLabel: "Purchase cost" },
    { asOfDate: "2026-09-30", currentValue: 17700000 },
  ));
  assert.equal(result.currentValue, 17700000);
  assert.equal(result.invested, 20000000);
  assert.deepEqual(result.errors, []);
});
test("equivalent grouping and date formats are not material conflicts", () => {
  const result = alternativeValuationResult(mergeAlternativeValuation(
    { asOfDate: "30/09/2026", currentValue: "1,77,00,000" },
    { asOfDate: "2026-09-30", currentValue: 17700000 },
  ));
  assert.equal(result.currentValue, 17700000);
  assert.equal(result.asOfDate, "2026-09-30");
  assert.deepEqual(result.errors, []);
});
test("conflicting readings require confirmation rather than a silent overwrite", () => {
  const result = alternativeValuationResult(mergeAlternativeValuation(
    { asOfDate: "2026-09-30", currentValue: 17700000 },
    { asOfDate: "2026-10-31", currentValue: 18000000 },
  ));
  assert.equal(result.currentValue, null);
  assert.equal(result.asOfDate, null);
  assert.match(result.errors.join(" "), /17700000 versus 18000000/);
});
test("unsupported amount strings and impossible dates are not guessed; explicit zero remains zero", () => {
  assert.equal(alternativeValuationResult({ currentValue: "12 crore" }).currentValue, null);
  assert.equal(alternativeValuationResult({ asOfDate: "31/02/2026" }).asOfDate, null);
  assert.equal(alternativeValuationResult({ currentValue: 0 }).currentValue, 0);
});
test("remaining capital cannot overwrite holding cost even when proposed by the reader", () => {
  for (const label of [undefined, "Closing Balance Amount", "Remaining Principal", "Capital Cost"]) {
    assert.equal(alternativeValuationResult({ holdingsCost: 15484847.73, holdingsCostLabel: label }).invested, null);
  }
});
