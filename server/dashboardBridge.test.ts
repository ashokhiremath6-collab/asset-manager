import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDashboardBridge,
  DASHBOARD_ASSET_CLASS_LABELS,
  dashboardAssetClassLabel,
} from "@shared/dashboard-bridge";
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
  assert.equal(DASHBOARD_ASSET_CLASS_LABELS.SHORT_TERM_FUNDS, "Short-Term Funds");
  assert.equal(dashboardAssetClassLabel("Short Term Funds"), "Short-Term Funds");
  assert.equal(report.assetClasses[0].totalDelta, 25);
  assert.equal(report.totals?.currency, "INR");
  assert.equal(report.currencyTotals.length, 2);
  assert.equal(report.complete, true);
  assert.match(report.warnings[0], /not added together/);
});

test("excluded historical classes remain visible and expandable", () => {
  const report = buildDashboardBridge({
    startDate: "2026-08-23", endDate: "2026-08-29", openingDate: "2026-08-22",
    investments: [], assetClasses: [], totals: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "IIFL", reason: "No dated history" }],
  });
  assert.equal(report.assetClasses[0].assetClass, "IIFL");
  assert.equal(report.assetClasses[0].complete, false);
  assert.equal(report.assetClasses[0].details[0].status, "unavailable");
  assert.equal(report.assetClasses[0].startValue, null);
  assert.equal(report.complete, false);
});

test("every historically supported asset class is linked with its details", () => {
  const supported = Object.keys(DASHBOARD_ASSET_CLASS_LABELS);
  const report = buildDashboardBridge({
    startDate: "2026-03-31",
    endDate: "2026-06-30",
    openingDate: "2026-03-30",
    investments: supported.map((assetClass, index) => ({
      key: `row-${assetClass}`,
      name: `${assetClass} position`,
      assetClass,
      currency: "INR",
      entityId: "owner",
      entityName: "Owner",
      accountId: `account-${index}`,
      accountName: `Account ${index}`,
      status: "ok" as const,
      reasons: [],
      startValue: 100,
      endValue: 110,
      startValuationDate: "2026-03-30",
      endValuationDate: "2026-06-30",
      invested: 0,
      withdrawn: 0,
      gain: 10,
      irrPct: null,
      flows: [],
    })),
    assetClasses: supported.map((assetClass) => ({
      assetClass,
      currency: "INR",
      startValue: 100,
      endValue: 110,
      invested: 0,
      withdrawn: 0,
      gain: 10,
      irrPct: null,
      investmentCount: 1,
      excludedCount: 0,
      complete: true,
    })),
    totals: [],
    excludedAssetClasses: [],
    warnings: [],
  });

  assert.equal(report.assetClasses.length, Object.keys(DASHBOARD_ASSET_CLASS_LABELS).length);
  for (const assetClass of supported) {
    const label = DASHBOARD_ASSET_CLASS_LABELS[assetClass];
    const linked = report.assetClasses.find((row) => row.assetClass === label);
    assert.ok(linked, `${label} is linked`);
    assert.equal(linked.details.length, 1);
    assert.equal(linked.details[0].name, `${assetClass} position`);
  }
  assert.equal(report.assetClasses.find((row) => row.assetClass === "IIFL")?.details[0].status, "ok");
});