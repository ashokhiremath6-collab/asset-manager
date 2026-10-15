import assert from "node:assert/strict";
import test from "node:test";
import { extractMastertrustSnapshot } from "./mastertrust-snapshot";
import { runPmsReadWithDeadline } from "./pms-reading-deadline";

const header = "Master Portfolio Services Ltd.\nPortfolio Snapshot\nPeriod 01-Apr-18 To 30-Sep-18\n";
const source = `${header}
Investment Approach - Master Trust India Growth Strategy
Portfolio Allocation
Total 3,484,767.24 3,339,247.91 100.00
Portfolio Summary
Active Date 31-May-2018
Portfolio Value at the beginning of Period/ Activation 3,500,000.00
Portfolio Value at the end of Period 3,339,247.91
1. Capital Inflow 3,500,000.00
2. Capital Outflow 9,824.90
12. Unrealised Gain/Loss (145,519.33)
\f${header}
Returns of Client Portfolio (TWRR Unitised) (4.33) (4.33)
\f${header}
Performance of the Investment Approach - XIRR
Investment Approach Xirr % Min. Max. Median
NOTES: As on 30-Sep-2018
\f`;

test("Mastertrust summary preserves dated closing values without inventing flows or XIRR", () => {
  const parsed = extractMastertrustSnapshot(source, 3);
  assert.equal(parsed.asOfDate, "2018-09-30");
  assert.equal(parsed.currentValue, 3339247.91);
  assert.equal(parsed.holdingsCost, 3484767.24);
  assert.equal(parsed.unrealizedGain, -145519.33);
  assert.equal(parsed.mastertrustSummary.activationDate, "2018-05-31");
  assert.equal(parsed.mastertrustSummary.reportedSinceInceptionTwrr, -4.33);
  assert.equal(parsed.initialInvestment, null, "opening value is not a dated initial transaction");
  assert.equal(parsed.irrPct, null);
  assert.equal(parsed.rSI, null, "TWRR must not be relabelled as XIRR");
  assert.deepEqual(parsed.capitalFlows, []);
  assert.deepEqual(parsed.mastertrustSummary.pagesReviewed, [1, 2, 3]);
});

test("partial pages, inconsistent dates, unreconciled totals and nonempty XIRR tables fail closed", () => {
  assert.equal(extractMastertrustSnapshot("Another manager", 1), null);
  assert.throws(() => extractMastertrustSnapshot(source, 2), /layout/);
  assert.throws(() => extractMastertrustSnapshot(source.replace("To 30-Sep-18", "To 31-Oct-18"), 3), /consistent/);
  assert.throws(() => extractMastertrustSnapshot(source.replace("3,484,767.24", "3,484,760.24"), 3), /reconcile/);
  assert.throws(() => extractMastertrustSnapshot(source.replace("Min. Max. Median", "Min. Max. Median\nStrategy 12.50"), 3), /unsupported/);
  assert.throws(() => extractMastertrustSnapshot(source + "\fExtra history", 4), /layout/);
});

test("populated investment-approach statistics do not block or become account XIRR", () => {
  const withPerformance = source
    .replace("(4.33) (4.33)", "16.41 (0.73) 21.02 16.41")
    .replace("Min. Max. Median", "Min. Max. Median\nMaster Trust India Growth Investment Approach 22.60 (2.37) 44.54 18.26");
  const parsed = extractMastertrustSnapshot(withPerformance, 3);
  assert.equal(parsed.mastertrustSummary.reportedPeriodTwrr, 16.41);
  assert.equal(parsed.mastertrustSummary.reportedSinceInceptionTwrr, 16.41,
    "the second column is 1-year TWRR, not since-inception TWRR");
  assert.deepEqual(parsed.mastertrustSummary.investmentApproachXirr,
    { reported: 22.6, minimum: -2.37, maximum: 44.54, median: 18.26 });
  assert.equal(parsed.irrPct, null);
  assert.equal(parsed.rSI, null);
  assert.equal(parsed.initialInvestment, null);
  assert.deepEqual(parsed.capitalFlows, []);
  assert.throws(() => extractMastertrustSnapshot(
    withPerformance.replace("44.54 18.26", "unreadable 18.26"), 3), /unsupported/);
  assert.throws(() => extractMastertrustSnapshot(
    withPerformance.replace("NOTES:", "Unknown Strategy 99.00\nNOTES:"), 3), /unsupported/);
  assert.throws(() => extractMastertrustSnapshot(
    withPerformance.replace("NOTES:", "Transaction Date 31-May-22 100.00\nNOTES:"), 3), /unsupported/);
});

test("a stalled reader is invoked once, aborted and releases the request at its deadline", async () => {
  let calls = 0;
  let signal: AbortSignal | undefined;
  await assert.rejects(runPmsReadWithDeadline(async current => {
    calls++; signal = current;
    return new Promise<never>(() => {});
  }, 20), /timed out.*Nothing was saved/);
  assert.equal(calls, 1);
  assert.equal(signal?.aborted, true);
  assert.equal(await runPmsReadWithDeadline(async () => "complete", 100), "complete");
});
