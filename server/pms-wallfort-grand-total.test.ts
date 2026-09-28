import { test } from "node:test";
import assert from "node:assert/strict";
import { extractWallfortGrandTotal } from "./pms-wallfort-grand-total";
import { classifyPmsStatement, validatePmsValuation } from "./pms-statement-semantics";

const fullReport = `WALLFORT FUND MANAGEMENT LLP
Detailed Portfolio Report
Total : 11,240,527.35 11,139,798.25 -100,729.10 58.22 %
Total : 3,610,390.38 3,623,758.80 13,368.42 18.94 %
Total : 4,301,400.13 4,301,400.13 0.00 22.48 %
Page: 1 of 2
Total : 67,923.04 67,923.04 0.36 %
Grand Total : 19,220,240.90 19,132,880.22 100.00 %
Investment Summary
Total Cost of Investment 17,998,900
Page: 2 of 2`;

test("complete Wallfort totals supply an implied, negative holdings gain, not invested capital", () => {
  const totals = extractWallfortGrandTotal(fullReport, 2);
  assert.deepEqual(totals, {
    holdingsCost: 19220240.90,
    currentValue: 19132880.22,
    unrealizedGain: -87360.68,
  });
  const evidence = classifyPmsStatement({ statementKind: "holdings", ...totals });
  assert.equal(evidence.initialInvestment, null);
  assert.equal(validatePmsValuation(evidence, totals!.currentValue), null);
});

test("missing pages, changed totals, and ambiguous grand totals cannot establish valuation", () => {
  assert.equal(extractWallfortGrandTotal(fullReport.replace("Page: 2 of 2", ""), 2), null);
  assert.equal(extractWallfortGrandTotal(fullReport.replace("19,132,880.22", "19,132,880.23"), 2), null);
  assert.equal(extractWallfortGrandTotal(fullReport + "\nGrand Total : 19,220,240.90 19,132,880.22 100.00 %", 2), null);
  assert.equal(extractWallfortGrandTotal(fullReport.replace("WALLFORT FUND MANAGEMENT LLP", "OTHER MANAGER"), 2), null);
});