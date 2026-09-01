import assert from "node:assert/strict";
import test from "node:test";
import { buildDashboardBridge, effectiveAppendOnlyRows, projectLiveReconciliationClass, unsupportedCurrentAssetClasses, unsupportedPortfolioClosingEvidence } from "@shared/dashboard-bridge";
import { currentIstIsoDate } from "@shared/ist-date";

test("India business date does not depend on the runtime timezone", () => {
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:29:59Z")), "2026-08-29");
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:30:00Z")), "2026-08-30");
  assert.equal(currentIstIsoDate(new Date("2026-08-29T18:30:00Z"), -6), "2026-08-24");
});

test("live reconciliation keeps covered opening evidence and carries only the uncovered balance", () => {
  const projected = projectLiveReconciliationClass({
    liveClosing: 1_000,
    dashboardSourceOpening: 950,
    coveredOpening: 700,
    coveredCurrent: 760,
    invested: 50,
    withdrawn: 10,
  });
  assert.equal(projected.carriedUnchanged, 240);
  assert.equal(projected.opening, 940);
  assert.equal(projected.totalDelta, 60);
  assert.equal(projected.gain, 20);
  assert.equal(projected.opening + projected.invested - projected.withdrawn + projected.gain, projected.closing);
  assert.equal(projected.method, "dated-plus-uncovered-carry");
});

test("live reconciliation carries the canonical dashboard source when dated opening evidence is missing", () => {
  const projected = projectLiveReconciliationClass({
    liveClosing: 500,
    dashboardSourceOpening: 460,
    invested: 0,
    withdrawn: 0,
  });
  assert.equal(projected.opening, 460);
  assert.equal(projected.gain, 40);
  assert.equal(projected.opening + projected.invested - projected.withdrawn + projected.gain, projected.closing);
  assert.equal(projected.method, "dashboard-source");
});

test("live reconciliation remains unavailable when no opening evidence exists", () => {
  const projected = projectLiveReconciliationClass({
    liveClosing: 500,
    dashboardSourceOpening: null,
  });
  assert.equal(projected.opening, null);
  assert.equal(projected.gain, null);
});

test("live reconciliation rejects non-finite accounting inputs", () => {
  assert.throws(() => projectLiveReconciliationClass({
    liveClosing: Number.NaN,
    dashboardSourceOpening: 100,
  }), /liveClosing must be a finite number/);
  assert.throws(() => projectLiveReconciliationClass({
    liveClosing: 100,
    dashboardSourceOpening: "90" as unknown as number,
  }), /dashboardSourceOpening must be a finite number/);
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

test("external source events drive the aggregate identity while trades remain informational", () => {
  const report = buildDashboardBridge({
    startDate: "2026-04-01", endDate: "2026-04-30", openingDate: "2026-03-31",
    investments: [],
    assetClasses: [{
      assetClass: "DIRECT_EQUITY", currency: "INR", startValue: 100, endValue: 145,
      invested: 30, withdrawn: 5, gain: 20, irrPct: null, investmentCount: 1,
      excludedCount: 0, complete: true,
    }],
    totals: [{
      assetClass: "ALL", currency: "INR", startValue: 100, endValue: 145,
      invested: 30, withdrawn: 5, gain: 20, irrPct: null, investmentCount: 1,
      excludedCount: 0, complete: true,
    }],
    externalCashEvents: [
      { id: "i", entityId: "e", eventType: "FRESH_INFUSION", eventDate: "2026-04-02", amount: 20, currency: "INR" },
      { id: "s", entityId: "e", eventType: "HOUSEHOLD_SPENDING", eventDate: "2026-04-30", amount: 8, currency: "INR" },
      { id: "t", entityId: "e", eventType: "TAX", eventDate: "2026-04-20", amount: 2, currency: "INR" },
      { id: "oi", entityId: "e", eventType: "OTHER_INFLOW", eventDate: "2026-04-21", amount: 4, currency: "INR" },
      { id: "oo", entityId: "e", eventType: "OTHER_OUTFLOW", eventDate: "2026-04-22", amount: 1, currency: "INR" },
    ],
    propertyImprovements: [{
      id: "p", entityId: "e", propertyId: "home", improvementDate: "2026-04-10",
      amount: 12, currency: "INR", description: "Renovation",
    }],
    excludedAssetClasses: [], warnings: [],
  });
  const total = report.currencyTotals[0];
  assert.equal(total.freshInfusions, 20);
  assert.equal(total.householdSpending, 8);
  assert.equal(total.taxes, 2);
  assert.equal(total.otherInflows, 4);
  assert.equal(total.otherOutflows, 1);
  assert.equal(total.changeInValue, 32);
  assert.equal(total.opening + total.freshInfusions + total.otherInflows - total.householdSpending - total.taxes - total.otherOutflows + total.changeInValue, total.closing);
  assert.equal(total.informationalPurchases, 30);
  assert.equal(total.informationalSales, 5);
  assert.equal(report.informationalActivity.propertyImprovements[0].amount, 12);
  assert.equal(report.assetClasses[0].opening, 100);
  assert.equal(report.assetClasses[0].gain, 20);
  assert.equal(report.assetClasses[0].closing, 145);
});

test("append-only correction chains expose only a live non-reversal leaf", () => {
  const original = { id: "original", supersedesId: null, entryKind: "ORIGINAL", amount: 10 };
  const correction = { id: "correction", supersedesId: "original", entryKind: "CORRECTION", amount: 12 };
  assert.deepEqual(effectiveAppendOnlyRows([original, correction]), [correction]);
  const reversal = { id: "reversal", supersedesId: "correction", entryKind: "REVERSAL", amount: 12 };
  assert.deepEqual(effectiveAppendOnlyRows([original, correction, reversal]), []);
});

test("supplemental Bank Cash and Art use dated boundaries while missing valuations stay unavailable", () => {
  const row = (key: string, assetClass: string, status: "ok" | "unavailable", startValue: number | null, endValue: number | null) => ({
    key, name: key, assetClass, currency: "INR", entityId: "entity", entityName: "Entity",
    accountId: key, accountName: key, status, reasons: status === "ok" ? [] : ["Missing exact dated valuation evidence."],
    startValue, endValue, startValuationDate: startValue == null ? null : "2026-03-31",
    endValuationDate: endValue == null ? null : "2026-04-30",
    invested: 0, withdrawn: 0, gain: status === "ok" ? endValue! - startValue! : null, irrPct: null, flows: [],
  });
  const report = buildDashboardBridge({
    startDate: "2026-04-01", endDate: "2026-04-30", openingDate: "2026-03-31",
    investments: [], assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
    supplementalRows: [
      row("bank", "BANK_CASH", "ok", 100, 130),
      row("art", "ALTERNATIVES::Art", "ok", 50, 70),
      row("missing-alt", "ALTERNATIVES::Art", "unavailable", null, null),
      row("property", "REAL_ESTATE", "unavailable", null, null),
    ],
  });
  const bank = report.assetClasses.find((asset) => asset.assetClass === "Bank Cash")!;
  const art = report.assetClasses.find((asset) => asset.assetClass === "Alternatives — Art")!;
  const property = report.assetClasses.find((asset) => asset.assetClass === "Real Estate")!;
  assert.equal(bank.opening, 100);
  assert.equal(art.details[0].closing, 70);
  assert.equal(art.complete, false);
  assert.equal(art.totalDelta, null);
  assert.equal(property.details[0].status, "unavailable");
  assert.match(property.details[0].reasons[0], /exact dated valuation evidence/);
  const total = report.currencyTotals[0];
  assert.equal(total.complete, false);
  assert.equal(total.opening, null);
  assert.equal(total.closing, null);
  assert.equal(total.changeInValue, null);
  assert.equal(total.informationalPurchases, 0);
});

test("alternative category variants share one canonical dashboard class", () => {
  const row = (key: string, assetClass: string) => ({
    key, name: key, assetClass, currency: "INR", entityId: "entity", entityName: "Entity",
    accountId: key, accountName: key, status: "ok" as const, reasons: [],
    startValue: 10, endValue: 12, startValuationDate: "2026-03-31", endValuationDate: "2026-04-30",
    invested: 0, withdrawn: 0, gain: 2, irrPct: null, flows: [],
  });
  const report = buildDashboardBridge({
    startDate: "2026-04-01", endDate: "2026-04-30", openingDate: "2026-03-31",
    investments: [], assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
    supplementalRows: [
      row("one", "ALTERNATIVES::Commodity"),
      row("two", "ALTERNATIVES:: commodity "),
    ],
  });
  const alternatives = report.assetClasses.filter((asset) => asset.assetClass === "Alternatives — Commodity");
  assert.equal(alternatives.length, 1);
  assert.equal(alternatives[0].investmentCount, 2);
  assert.equal(alternatives[0].opening, 20);
  assert.equal(alternatives[0].closing, 24);
});

test("current-only holdings become authoritative unavailable coverage rows", () => {
  const excluded = unsupportedCurrentAssetClasses([
    { assetClass: "PRIVATE_INVESTMENT", count: 2 },
    { assetClass: "PRIVATE_EQUITY", count: 0 },
    { assetClass: "INSURANCE_INVESTMENT", count: 1 },
  ]);
  assert.deepEqual(excluded.map((row) => row.assetClass), ["PRIVATE_INVESTMENT", "INSURANCE_INVESTMENT"]);

  const report = buildDashboardBridge({
    startDate: "2026-04-01", endDate: "2026-04-30", openingDate: "2026-03-31",
    investments: [], assetClasses: [], totals: [], warnings: [],
    excludedAssetClasses: excluded,
  });
  assert.deepEqual(
    report.assetClasses.map((row) => row.assetClass),
    ["Private Investments", "Insurance Investments"],
  );
  assert.ok(report.assetClasses.every((row) => row.complete === false && row.totalDelta === null));
  assert.equal(report.currencyTotals[0].complete, false);
});

test("current-only record evidence retains names, counts, and known closing values", () => {
  const report = buildDashboardBridge({
    startDate: "2026-08-23", endDate: "2026-08-29", openingDate: "2026-08-22",
    investments: [], assetClasses: [], totals: [], warnings: [], excludedAssetClasses: [],
    supplementalRows: [{
      key: "debt-fund:1", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
      entityId: null, entityName: null, accountId: "debt-fund:1", accountName: "Liquid Fund",
      status: "unavailable", reasons: ["Opening valuation unavailable"],
      startValue: null, endValue: null, knownCurrentValue: 1_500_000, startValuationDate: null, endValuationDate: null,
      invested: 0, withdrawn: 0, gain: null, irrPct: null, flows: [],
    }],
  });
  const debt = report.assetClasses[0] as any;
  assert.equal(debt.recordCount, 1);
  assert.equal(debt.knownOpening, null);
  assert.equal(debt.knownClosing, null);
  assert.equal(debt.knownCurrentValue, 1_500_000);
  assert.equal(debt.details[0].endValue, null);
  assert.equal(debt.details[0].knownCurrentValue, 1_500_000);
  assert.equal(debt.details[0].name, "Liquid Fund");
  assert.equal(debt.complete, false);
  assert.equal(report.currencyTotals[0].complete, false);
});

test("unsupported portfolio never claims a dated closing without eligible evidence", () => {
  const missing = unsupportedPortfolioClosingEvidence(null);
  assert.equal(missing.endValue, null);
  assert.equal(missing.endValuationDate, null);
  assert.match(missing.reason, /No exact dated opening or closing/);

  const valueless = unsupportedPortfolioClosingEvidence({
    totalValue: null,
    valuationDate: "2026-08-29",
  });
  assert.equal(valueless.endValue, null);
  assert.match(valueless.reason, /No exact dated opening or closing/);
});

test("an excluded supported class suppresses numeric INR aggregate values", () => {
  const report = buildDashboardBridge({
    startDate: "2026-04-01", endDate: "2026-04-30", openingDate: "2026-03-31",
    investments: [], assetClasses: [], warnings: [],
    totals: [{ assetClass: "ALL", currency: "INR", startValue: 100, endValue: 120, invested: 0, withdrawn: 0, gain: 20, irrPct: null, investmentCount: 1, excludedCount: 0, complete: true }],
    excludedAssetClasses: [{ assetClass: "REAL_ESTATE", reason: "No exact dated valuation" }],
  });
  assert.equal(report.totals?.complete, false);
  assert.equal(report.totals?.startValue, null);
  assert.equal(report.totals?.endValue, null);
  assert.equal(report.totals?.gain, null);
  assert.equal(report.totals?.totalDelta, null);
  assert.equal(report.currencyTotals[0].coveredOpening, 100);
  assert.equal(report.currencyTotals[0].coveredClosing, 120);
  assert.equal(report.currencyTotals[0].coveredNetChange, 20);
  assert.equal(report.currencyTotals[0].coveredInformationalPurchases, 0);
});