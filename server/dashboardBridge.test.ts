import assert from "node:assert/strict";
import test from "node:test";
import { buildDashboardBridge } from "@shared/dashboard-bridge";
import { currentIstIsoDate } from "@shared/ist-date";

test("India business date does not depend on the runtime timezone", () => {
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:29:59Z")), "2026-08-29");
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:30:00Z")), "2026-08-30");
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:30:00Z"), -6), "2026-08-24");
});

test("dashboard bridge derives deltas without persisting or combining currencies", () => {
  const report = buildDashboardBridge({
    startDate: "2026-08-23",
    endDate: "2026-08-29",
    openingDate: "2026-08-22",
    investments: [],
    assetClasses: [{
      assetClass: "DIRECT_EQUITY", currency: "INR", startValue: 100, endValue: 125,
      invested: 10, withdrawn: 0, gain: 15, irrPct: null, investmentCount: 1,
      excludedCount: 0, complete: true,
    }],
    totals: [
      { assetClass: "ALL", currency: "INR", startValue: 100, endValue: 125, invested: 10, withdrawn: 0, gain: 15, irrPct: null, investmentCount: 1, excludedCount: 0, complete: true },
      { assetClass: "ALL", currency: "USD", startValue: 5, endValue: 6, invested: 0, withdrawn: 0, gain: 1, irrPct: null, investmentCount: 1, excludedCount: 0, complete: true },
    ],
    excludedAssetClasses: [],
    warnings: [],
  });
  assert.equal(report.storagePolicy, "computed-on-demand");
  assert.equal(report.assetClasses[0].assetClass, "Direct Equity");
  assert.equal(report.assetClasses[0].totalDelta, 25);
  assert.equal(report.totals?.currency, "INR");
  assert.equal(report.currencyTotals.length, 2);
  assert.match(report.warnings[0], /not added together/);
});

test("excluded historical classes remain visible and expandable", () => {
  const report = buildDashboardBridge({
    startDate: "2026-08-23", endDate: "2026-08-29", openingDate: "2026-08-22",
    investments: [], assetClasses: [], totals: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "PROMOTER_IIFL_EQUITY_LINES", reason: "No dated history" }],
  });
  assert.equal(report.assetClasses[0].assetClass, "Promoter / IIFL");
  assert.equal(report.assetClasses[0].complete, false);
  assert.equal(report.assetClasses[0].details[0].status, "unavailable");
  assert.equal(report.assetClasses[0].startValue, null);
});