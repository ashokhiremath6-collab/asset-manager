import { test } from "node:test";
import assert from "node:assert/strict";
import { extractAlteriaValuation } from "./alternative-statement-parser";

const summary = `Alteria Capital Fund II - Scheme I
Account Statement as of : 30-Sep-26
Investment Summary
Amount Drawn : 2,00,00,000.00
Principal Redeemed : 1,47,86,737.27
Gross XIRR : 15.62%
Net XIRR : 10.47%
Gross NAV : 131.30
Net NAV : 74.83
Class of Units : A1
Unit Balance : 52,132.63
Drawdown Summary
Unit Balance : 200000`;

test("Alteria SOA uses remaining units times net NAV, not gross NAV or drawn capital", () => {
  const result = extractAlteriaValuation(summary)!;
  assert.equal(result.asOfDate, "2026-09-30");
  assert.equal(result.currentValue, 3901084.70);
  assert.equal(result.irrPct, 10.47);
  assert.equal(result.rSI, null);
  assert.equal(result.invested, null);
  assert.deepEqual(result.capitalFlows, []);
  assert.match(result.errors[0], /remaining units/);
});
test("missing net NAV is unavailable, never zero or gross NAV fallback", () => {
  assert.equal(extractAlteriaValuation(summary.replace("Net NAV : 74.83", ""))!.currentValue, null);
  assert.equal(extractAlteriaValuation(summary.replace("30-Sep-26", "31-Feb-26"))!.asOfDate, null);
  assert.equal(extractAlteriaValuation("Unrelated fund"), null);
});
test("explicit zero and four-digit years remain valid", () => {
  const result = extractAlteriaValuation(summary.replace("30-Sep-26", "30-Sep-2026").replace("Unit Balance : 52,132.63", "Unit Balance : 0"))!;
  assert.equal(result.currentValue, 0);
  assert.equal(result.asOfDate, "2026-09-30");
});
