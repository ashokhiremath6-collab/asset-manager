import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolioPeriodEstimate, monthlyMarkSupported, portfolioMonthWindow, statementReportingMonthEnd } from "./portfolio-period-estimate";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "../shared/period-report";
import { readFileSync } from "node:fs";

const window = portfolioMonthWindow("2026-04-01", "2026-10-01", "2026-10-15");
const row = (patch: Partial<PeriodInvestmentRow> = {}): PeriodInvestmentRow => ({
  key: "one", name: "Fixture account", assetClass: "BANK_CASH", currency: "INR",
  entityId: "fixture", entityName: "Fixture", accountId: "account", accountName: "Account",
  status: "ok", reasons: [], startValue: 10_000_000, endValue: 10_000_000,
  startValuationDate: "2026-03-31", endValuationDate: "2026-09-30",
  invested: 999_000_000, withdrawn: 800_000_000, gain: 0, irrPct: 999,
  flows: [{ date: "2026-05-15", amount: 123_000_000 }], ...patch,
});
const report = (rows: PeriodInvestmentRow[]): DashboardBridgeInput => ({
  startDate: "2026-04-01", openingDate: window.openingDate, endDate: window.closingDate,
  investments: rows, assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
});
const noFx = async () => { throw new Error("INR does not need external FX"); };

test("six month schedule uses both month-end closes and six actual month lengths", () => {
  assert.equal(window.openingDate, "2026-03-31");
  assert.equal(window.closingDate, "2026-09-30");
  assert.deepEqual(window.withdrawals.map(r => r.date),
    ["2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30"]);
  assert.equal(window.withdrawalTotal, 18_000_000);
  assert.equal(portfolioMonthWindow("2024-02-01", "2024-03-01", "2026-10-15").withdrawals[0].date, "2024-02-29");
  for (const [start, end] of [["2026-04-02", "2026-10-01"], ["2026-13-01", "2027-01-01"],
    ["2026-04-01", "2026-04-01"], ["2026-10-01", "2026-04-01"], ["2026-04-01", "2026-11-01"]])
    assert.throws(() => portfolioMonthWindow(start, end, "2026-10-15"), /first of two months/);
});

test("a mid-month closing date uses that day and does not charge a future month-end expense", () => {
  const midMonth = portfolioMonthWindow("2026-04-01", "2026-10-15", "2026-10-16");
  assert.equal(midMonth.openingDate, "2026-03-31");
  assert.equal(midMonth.closingDate, "2026-10-15");
  assert.equal(midMonth.withdrawalTotal, 18_000_000);
  assert.equal(midMonth.withdrawals.at(-1)?.date, "2026-09-30");
  assert.equal(portfolioMonthWindow("2026-04-01", "2026-04-15", "2026-10-16").withdrawals.length, 0);
  assert.equal(portfolioMonthWindow("2026-04-01", "2026-04-30", "2026-10-16").withdrawals.length, 1);
  assert.throws(() => portfolioMonthWindow("2026-04-01", "2026-04-31", "2026-10-16"));
  assert.throws(() => portfolioMonthWindow("2026-04-01", "2026-10-17", "2026-10-16"));
});

test("XIRR ignores all internal flows and includes expenses exactly once", async () => {
  const result = await buildPortfolioPeriodEstimate(report([row({
    startValue: 100_000_000, endValue: 82_000_000,
  })]), window, noFx);
  assert.equal(result.complete, true);
  assert.ok(Math.abs(result.irrPct!) < 0.00001);
  assert.equal(result.gain, 0);
  assert.equal(result.closingValue, 82_000_000);
  const increased = await buildPortfolioPeriodEstimate(report([row({
    startValue: 100_000_000, endValue: 92_000_000,
  })]), window, noFx);
  assert.equal(increased.gain, 10_000_000);
  assert.ok(increased.irrPct! > 20 && increased.irrPct! < 25);
});

test("missing values, unsupported dates and excluded classes cannot produce a whole-portfolio rate", async () => {
  for (const patch of [{ endValue: null }, { endValuationDate: null },
    { endValuationDate: "invalid" }, { status: "unavailable" as const }]) {
    const result = await buildPortfolioPeriodEstimate(report([row(patch)]), window, noFx);
    assert.equal(result.complete, false);
    assert.equal(result.irrPct, null);
  }
  const excluded = report([row()]);
  excluded.excludedAssetClasses.push({ assetClass: "ART", reason: "No dated mark" });
  const partial = await buildPortfolioPeriodEstimate(excluded, window, noFx);
  assert.notEqual(partial.irrPct, null);
  assert.equal(partial.complete, false);
  assert.match(partial.issues.join(" "), /Partial portfolio estimate/);
  assert.equal((await buildPortfolioPeriodEstimate(report([]), window, noFx)).irrPct, null);
});

test("independent boundary evidence works without investor cash-flow history", async () => {
  const result = await buildPortfolioPeriodEstimate(report([row({
    status: "unavailable", reasons: ["Missing investor cash-flow history"], boundaryValuesIndependent: true,
  })]), window, noFx);
  assert.equal(result.complete, true);
  assert.notEqual(result.irrPct, null);
});

test("approved opening may replace only opening coverage, never missing closing or FX", async () => {
  const approved = { total: 100_000_000, source: "Reviewed opening", sourceDate: "2026-04-06" };
  const covered = await buildPortfolioPeriodEstimate(report([row({ startValue: null })]), window, noFx, approved);
  assert.equal(covered.complete, true);
  assert.equal(covered.openingValue, approved.total);
  assert.equal((await buildPortfolioPeriodEstimate(report([row({ endValue: null })]), window, noFx, approved)).complete, false);
  const missingFx = async () => ({ status: "unavailable" as const, reason: "No dated FX", date: null, rateToInr: null, source: null });
  const foreign = await buildPortfolioPeriodEstimate(report([row({ currency: "USD" })]), window, missingFx as any);
  assert.equal(foreign.irrPct, null);
});

test("first-week statement normalisation preserves the disclosed source and rejects unbounded carry", async () => {
  assert.equal(statementReportingMonthEnd("2026-04-06"), "2026-03-31");
  assert.equal(statementReportingMonthEnd("2026-09-30"), "2026-09-30");
  assert.equal(statementReportingMonthEnd("2026-10-08"), "2026-10-08");
  assert.equal(monthlyMarkSupported("2026-10-06", "2026-09-30"), true);
  assert.equal(monthlyMarkSupported("2026-11-01", "2026-09-30"), false);
  const result = await buildPortfolioPeriodEstimate(report([row({
    startValuationDate: "2026-04-06", endValuationDate: "2026-10-01",
  })]), window, noFx);
  assert.equal(result.complete, true);
  assert.equal(result.valuationRows[0].startValuationDate, "2026-04-06");
  assert.equal(result.openingDate, "2026-03-31");
});

test("endpoint is tenant-scoped, read-only and does not use current dashboard totals", () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const endpoint = source.split('app.get("/api/dashboard/portfolio-estimate"')[1].split('app.post(')[0];
  assert.match(endpoint, /resolveActiveTenantId\(req, res\)/);
  assert.match(endpoint, /aprilOpeningBaselines\.tenantId, tenantId/);
  assert.match(endpoint, /!req\.query\.entityIds/);
  assert.match(endpoint, /window\.closingDate/);
  assert.doesNotMatch(endpoint, /\.insert\(|\.update\(|\.delete\(|getDashboard\(/);
  const panel = readFileSync(new URL("../client/src/components/PortfolioPeriodEstimate.tsx", import.meta.url), "utf8");
  assert.match(panel, /enabled: isOpen && submittedRange !== null/);
  assert.match(panel, /normalizedIds \?\? null/);
  assert.match(panel, /Partial estimated annualised XIRR/);
  assert.match(panel, /estimate\.irrPct != null/);
  assert.match(panel, /retry: false/);
});

test("dashboard estimates accept older statement dates across asset classes and retain source dates", async () => {
  for (const assetClass of ["DIRECT_EQUITY", "MUTUAL_FUND", "EQUITY_ETF", "DEBT_FUNDS",
    "SHORT_TERM_FUNDS", "PMS", "PRIVATE_EQUITY", "ALTERNATIVES", "PROMOTER", "IIFL",
    "FOREIGN_STOCKS", "FIXED_INCOME", "PRIVATE_INVESTMENTS", "INSURANCE_INVESTMENT", "REAL_ESTATE", "BANK_CASH"]) {
    const result = await buildPortfolioPeriodEstimate(report([row({
      assetClass, startValuationDate: "2025-12-31", endValuationDate: "2026-08-31",
    })]), window, noFx);
    assert.ok(Number.isFinite(result.irrPct), assetClass);
    assert.equal(result.valuationRows[0].startValuationDate, "2025-12-31");
    assert.match(result.issues.join(" "), /Large date gaps/);
  }
});

test("partial dashboard estimate uses a matched subset, never unrelated one-sided totals", async () => {
  const rows = [
    row({ key: "pair", startValue: 100_000_000, endValue: 82_000_000 }),
    row({ key: "open-only", startValue: 900_000_000, endValue: null }),
    row({ key: "close-only", startValue: null, endValue: 500_000_000 }),
  ];
  const before = JSON.stringify(rows);
  const result = await buildPortfolioPeriodEstimate(report(rows), window, noFx,
    { total: 1_000_000_000, source: "Reviewed opening", sourceDate: "2026-04-06" });
  assert.equal(result.complete, false);
  assert.equal(result.openingValue, 100_000_000);
  assert.equal(result.closingValue, 82_000_000);
  assert.equal(result.includedCount, 1);
  assert.equal(result.excludedCount, 2);
  assert.ok(Math.abs(result.irrPct!) < 0.00001);
  assert.equal(result.openingSource, null);
  assert.equal(JSON.stringify(rows), before);
});
