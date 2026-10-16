import test from "node:test";
import assert from "node:assert/strict";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "../shared/period-report";
import { connectLrsPortfolioEstimate } from "./lrs-portfolio-estimate";
import { buildAlternativesHistory } from "./alternatives-dated-history";
import { connectAlternativesBridge } from "./alternatives-bridge";
import { buildPortfolioPeriodEstimate, portfolioMonthWindow } from "./portfolio-period-estimate";

const today = "2026-10-16", from = "2026-03-31", to = "2026-09-30";
const window = portfolioMonthWindow("2026-04-01", "2026-10-01", today);
const historical = (changes: Partial<PeriodInvestmentRow> = {}): PeriodInvestmentRow => ({
  key: "legacy", name: "Fixture fund", assetClass: "FOREIGN_STOCKS", currency: "USD",
  entityId: "owner", entityName: "Owner", accountId: "dbs", accountName: "DBS",
  status: "unavailable", reasons: ["No opening statement."], startValue: null, endValue: null,
  startValuationDate: null, endValuationDate: null,
  invested: 0, withdrawn: 0, gain: null, irrPct: null, flows: [], ...changes,
});
const current = (changes = {}) => ({
  id: "current", name: "Fixture fund", portfolioId: "dbs", portfolioName: "DBS",
  entityId: "owner", entityName: "Owner", currency: "USD",
  currentValue: 200, nativeCurrentValue: 200, valuationDate: today, ...changes,
});
const report = (rows: PeriodInvestmentRow[] = []): DashboardBridgeInput => ({
  startDate: "2026-04-01", openingDate: from, endDate: to, investments: rows,
  assetClasses: [], totals: [], warnings: [], excludedAssetClasses: [],
});
const fx = async (currency: string, date: string) => ({
  status: "available" as const, rateToInr: currency === "USD" ? 90 : 1, date,
});
const estimate = (input: DashboardBridgeInput) => buildPortfolioPeriodEstimate(input, window, fx);

test("LRS and InvITs enter the black-box total once, without altering saved inputs", async () => {
  const other = historical({ key: "other", name: "Other classes", assetClass: "REAL_ESTATE",
    currency: "INR", status: "ok", reasons: [], startValue: 3_348_500_000, endValue: 3_348_500_000,
    startValuationDate: from, endValuationDate: to });
  const input = report([other, historical(), historical({ key: "superseded", accountId: "old-wr" })]);
  const inventory = [current({ nativeCurrentValue: 333_500_000 / 90 })];
  const original = JSON.stringify(inventory);
  connectLrsPortfolioEstimate(input, inventory, today, id => id === "owner");
  const alternatives = buildAlternativesHistory({
    from, to, today, bridgeAsOf: true, allowRegisterEstimates: true,
    portfolios: [{ id: "invit", name: "Fixture InvIT", entityId: "owner", currency: "INR" }],
    snapshots: [{ id: "mark", portfolioId: "invit", asOfDate: "2026-08-31", totalValue: 26_900_000 }],
    cashFlows: [], ownerNames: new Map([["owner", "Owner"]]),
  });
  connectAlternativesBridge(input, alternatives, id => id === "owner");
  const result = await estimate(input);
  assert.equal(result.closingValue, 3_708_900_000);
  assert.equal(result.openingValue, 3_708_900_000);
  assert.equal(result.registerEstimatedCount, 2);
  assert.equal(result.includedCount, 3);
  assert.equal(result.excludedCount, 0);
  assert.equal(JSON.stringify(inventory), original);
  assert.ok(result.irrPct != null);
  assert.equal(input.investments.filter(row => row.assetClass === "FOREIGN_STOCKS").length, 1);
});

test("both supported dated marks outrank a different current LRS value", async () => {
  const input = report([historical({ status: "ok", reasons: [], startValue: 100, endValue: 150,
    startValuationDate: from, endValuationDate: to })]);
  connectLrsPortfolioEstimate(input, [current({ nativeCurrentValue: 999 })], today, () => true);
  const result = await estimate(input);
  assert.equal(result.openingValue, 9000);
  assert.equal(result.closingValue, 13500);
  assert.equal(result.registerEstimatedCount, 0);
});

test("canonical dated closing survives absent opening and seeds the labelled assumption", async () => {
  const input = report([historical()]);
  connectLrsPortfolioEstimate(input, [current({ valuationDate: to })], today, () => true);
  assert.equal(input.investments[0].endValuationDate, to);
  const result = await estimate(input);
  assert.equal(result.closingValue, 18000);
  assert.equal(result.openingValue, 18000);
  assert.match(result.issues.join(" "), /unchanged-value assumption/);
});

test("scope, superseded legacy observations and idempotence do not duplicate holdings", async () => {
  const input = report([historical(), historical({ key: "old", accountId: "old-wr" })]);
  const rows = [current(), current({ id: "foreign", entityId: "other" }),
    current({ id: "unassigned", entityId: null })];
  for (let i = 0; i < 2; i++) connectLrsPortfolioEstimate(input, rows, today, id => id === "owner");
  assert.equal(input.investments.length, 1);
  assert.equal((await estimate(input)).closingValue, 18000);
});

test("explicit fully exited history remains in opening and contributes zero closing", async () => {
  const exit = historical({ key: "exit", name: "Sold asset", status: "ok", reasons: [],
    startValue: 50, endValue: 0, startValuationDate: from, endValuationDate: to,
    withdrawn: 60, flows: [{ date: "2026-06-01", amount: 60 }] });
  const input = report([exit, historical()]);
  connectLrsPortfolioEstimate(input, [current()], today, () => true);
  const result = await estimate(input);
  assert.equal(result.openingValue, 22500);
  assert.equal(result.closingValue, 18000);
  assert.equal(result.includedCount, 2);
  // Internal sale receipts are not added to external assumed expenses.
  assert.equal(result.withdrawals.length, 6);
});

test("invalid native values, dates, currency reviews and ownership conflicts remain excluded", async () => {
  for (const changes of [
    { nativeCurrentValue: -1 }, { nativeCurrentValue: NaN },
    { valuationDate: "2027-01-01" }, { valuationDate: "not a date" },
    { currency: "invalid" }, { nativeValueReviewReason: "Currency requires review." },
  ]) {
    const input = report();
    connectLrsPortfolioEstimate(input, [current(changes)], today, () => true);
    const result = await estimate(input);
    assert.equal(result.closingValue, null, JSON.stringify(changes));
    assert.equal(result.excludedCount, 1);
  }
  const input = report([historical({ reasons: ["Entity attribution changed between statements."] })]);
  connectLrsPortfolioEstimate(input, [current()], today, () => true);
  assert.equal((await estimate(input)).excludedCount, 1);
});

test("native values use boundary FX, never the stored upload-day INR twice", async () => {
  const input = report();
  connectLrsPortfolioEstimate(input, [current({
    currency: "INR", currentValue: 999999, nativeCurrentValue: 200,
    rawRowJson: { nativeCurrency: "USD" },
  })], today, () => true);
  const dates: string[] = [];
  const result = await buildPortfolioPeriodEstimate(input, window, async (currency, date) => {
    assert.equal(currency, "USD"); dates.push(date);
    return { status: "available", rateToInr: date === from ? 80 : 90, date };
  });
  assert.equal(result.openingValue, 16000);
  assert.equal(result.closingValue, 18000);
  assert.deepEqual([...new Set(dates)].sort(), [from, to]);
});

test("multiple current accounts are retained separately instead of merging by name", async () => {
  const input = report([historical({ status: "ok", startValue: 12345, endValue: 12345,
    startValuationDate: from, endValuationDate: to })]);
  connectLrsPortfolioEstimate(input, [current(), current({ id: "account-two", nativeCurrentValue: 300 })],
    today, () => true);
  assert.equal(input.investments.length, 2);
  assert.equal((await estimate(input)).closingValue, 45000);
});

test("legacy investmentCurrency, not the stored INR label, denominates native amounts", async () => {
  const input = report();
  connectLrsPortfolioEstimate(input, [current({
    currency: "INR", currentValue: 999999,
    rawRowJson: { investmentCurrency: "USD" },
  })], today, () => true);
  assert.equal(input.investments[0].currency, "USD");
  assert.equal((await estimate(input)).closingValue, 18000);
});

test("approved INR-only estimates preserve saved INR without inventing native money or FX", async () => {
  const input = report();
  connectLrsPortfolioEstimate(input, [current({
    currency: "INR", currentValue: 50000000, currentValueInr: 50000000,
    nativeCurrentValue: null, rawRowJson: { investmentCurrency: "USD" },
    nativeValueReviewReason: "INR-only statement value; USD current value was not supplied. Verify against the source statement.",
  })], today, () => true);
  const result = await buildPortfolioPeriodEstimate(input, window, async () => {
    throw new Error("Must not convert an INR mark again");
  });
  assert.equal(result.openingValue, 50000000);
  assert.equal(result.closingValue, 50000000);
  assert.equal(result.registerEstimatedCount, 1);
  assert.match(result.issues.join(" "), /INR-only unchanged-value estimate/);
  assert.equal(result.valuationRows[0].entityName, "Owner");
});
