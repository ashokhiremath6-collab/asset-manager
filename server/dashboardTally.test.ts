import assert from "node:assert/strict";
import test from "node:test";
import { buildDashboardTally, projectDashboardPortfolioBreakdown, resolveDashboardFxRate, type DashboardValuationContribution } from "@shared/dashboard-tally";

const row = (overrides: Partial<DashboardValuationContribution> = {}): DashboardValuationContribution => ({
  id: "statement:one",
  name: "Account one",
  assetClass: "Direct Equity",
  sourceFamily: "statement",
  currency: "INR",
  fxRate: 1,
  statementDate: "2026-08-29",
  statementTotal: 100,
  rowTotal: 100,
  sourceTotal: 100,
  marketAdjustment: 5,
  finalValue: 105,
  rowCount: 2,
  entityValuesInr: { Family: 105 },
  ...overrides,
});

test("historical snapshot FX ignores every current cache value", () => {
  assert.equal(resolveDashboardFxRate("USD", true, 83.25), null);
  assert.equal(resolveDashboardFxRate("USD", true, 99.75), null);
  assert.equal(resolveDashboardFxRate("USD", true, 99.75, 82.1), 82.1);
  assert.equal(resolveDashboardFxRate("INR", true, 999), 1);
});

test("zero FX unavailable rows never leak native value into class, entity, or grand totals", () => {
  const result = buildDashboardTally([row({
    currency: "USD",
    fxRate: 0,
    sourceTotal: 100,
    rowTotal: 100,
    marketAdjustment: 0,
    finalValue: 100,
    entityValuesInr: { Family: 0 },
    availability: "unavailable",
  })], 0);
  assert.equal(result.totalValue, 0);
  assert.equal(result.typeBreakdown["Direct Equity"], 0);
  assert.equal(result.entityBreakdown.Family, 0);
  assert.equal(result.assetClasses[0].dashboardValueInr, 0);
});

test("one contribution drives class, entity, portfolio, and grand totals", () => {
  const result = buildDashboardTally([row()], 105);
  assert.equal(result.status, "tallied");
  assert.equal(result.totalValue, 105);
  assert.deepEqual(result.typeBreakdown, { "Direct Equity": 105 });
  assert.deepEqual(result.entityBreakdown, { Family: 105 });
  assert.equal(result.classVarianceInr, 0);
  assert.equal(result.portfolioVarianceInr, 0);
  assert.equal(result.entityVarianceInr, 0);
  assert.equal(result.assetClasses[0].status, "adjusted");
  assert.equal(result.assetClasses[0].sourceValueInr + result.assetClasses[0].adjustmentInr, 105);
});

test("statement header versus holding rows is an explicit review variance", () => {
  const result = buildDashboardTally([row({ statementTotal: 100, rowTotal: 97 })], 105);
  assert.equal(result.status, "review");
  assert.equal(result.assetClasses[0].statementRowVarianceInr, -3);
  assert.equal(result.assetClasses[0].accounts[0].status, "review");
});

test("filtered source rows tally without pretending a full statement header is comparable", () => {
  const result = buildDashboardTally([row({
    sourceFamily: "source_rows",
    statementTotal: null,
    rowTotal: 40,
    sourceTotal: 40,
    marketAdjustment: 2,
    finalValue: 42,
    entityValuesInr: { Branch: 42 },
  })], 42);
  assert.equal(result.status, "tallied");
  assert.equal(result.assetClasses[0].accounts[0].statementRowVarianceInr, null);
});

test("multiple currencies conserve native totals through the supplied FX rates", () => {
  const result = buildDashboardTally([
    row({ id: "inr", finalValue: 100, marketAdjustment: 0, entityValuesInr: { Family: 100 } }),
    row({
      id: "usd", name: "US account", assetClass: "LRS", currency: "USD", fxRate: 80,
      statementTotal: 2, rowTotal: 2, sourceTotal: 2, marketAdjustment: 1, finalValue: 3,
      entityValuesInr: { Family: 240 },
    }),
  ], 340);
  assert.equal(result.status, "tallied");
  assert.equal(result.totalValue, 340);
  assert.equal(result.typeBreakdown.LRS, 240);
});

test("duplicate contributions and displayed portfolio drift block a tallied status", () => {
  const result = buildDashboardTally([row(), row()], 200);
  assert.equal(result.status, "review");
  assert.deepEqual(result.duplicateIds, ["statement:one"]);
  assert.equal(result.portfolioVarianceInr, 10);
  assert.ok(result.reviewReasons.some((reason) => reason.includes("duplicate")));
  assert.ok(result.reviewReasons.some((reason) => reason.includes("Portfolio breakdown")));
});

test("displayed portfolio rows are projected from the exact canonical contributions", () => {
  const contributions = [
    row({
      id: "art-one", assetClass: "Alternatives — Art", finalValue: 40, marketAdjustment: -60,
      entityValuesInr: { Family: 40 },
      portfolioGroup: { key: "alt:art", name: "Alternatives — Art", type: "ALTERNATIVES", snapshotDate: "2026-08-29", currency: "INR", market: "India", fxRate: 1 },
    }),
    row({
      id: "art-two", assetClass: "Alternatives — Art", finalValue: 60, marketAdjustment: -40,
      entityValuesInr: { Family: 60 },
      portfolioGroup: { key: "alt:art", name: "Alternatives — Art", type: "ALTERNATIVES", snapshotDate: "2026-08-29", currency: "INR", market: "India", fxRate: 1 },
    }),
    row({
      id: "debt", assetClass: "Debt Funds", statementTotal: null, rowTotal: 25, sourceTotal: 25,
      finalValue: 25, marketAdjustment: 0, entityValuesInr: { Family: 25 },
      portfolioGroup: { key: "debt", name: "Debt Funds", type: "DEBT_FUND", snapshotDate: null, currency: "INR", market: "India", fxRate: 1 },
    }),
  ];
  const projected = projectDashboardPortfolioBreakdown(contributions);
  assert.deepEqual(projected.map((entry) => [entry.name, entry.valueInr]), [
    ["Alternatives — Art", 100],
    ["Debt Funds", 25],
  ]);
  const projectedTotal = projected.reduce((sum, entry) => sum + entry.valueInr, 0);
  assert.equal(buildDashboardTally(contributions, projectedTotal).portfolioVarianceInr, 0);
});

test("historical foreign-currency rows stay visibly unavailable without an INR conversion", () => {
  const projected = projectDashboardPortfolioBreakdown([
    row({
      id: "usd-history",
      name: "Historical USD account",
      assetClass: "LRS",
      currency: "USD",
      fxRate: 0,
      finalValue: 125,
      availability: "unavailable",
      unavailableReason: "No dated USD/INR FX evidence",
      entityValuesInr: {},
      portfolioGroup: {
        key: "usd-history",
        name: "Historical USD account",
        type: "FOREIGN_STOCKS",
        snapshotDate: "2026-06-30",
        currency: "USD",
        market: "International",
        fxRate: 0,
      },
    }),
  ]);

  assert.equal(projected.length, 1);
  assert.equal(projected[0].id, "usd-history");
  assert.equal(projected[0].valueInr, 0);
  assert.equal(projected[0].fxRate, 0);
  assert.equal(projected[0].availability, "unavailable");
  assert.match(projected[0].unavailableReason || "", /dated USD\/INR FX/);
});