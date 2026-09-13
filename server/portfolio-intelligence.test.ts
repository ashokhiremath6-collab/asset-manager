import { test } from "node:test";
import assert from "node:assert/strict";
import { answerPortfolioQuestion, validateIntelligenceIntent } from "./portfolio-intelligence";
import type { PeriodInvestmentRow } from "../shared/period-report";
import type { PeriodPerformanceReport } from "./period-performance";

const row = (name: string, value = 110, extra: Partial<PeriodInvestmentRow> = {}): PeriodInvestmentRow => ({
  key: name, name, accountId: "account", accountName: "Stocks 2", currency: "INR",
  assetClass: "DIRECT_EQUITY", entityId: "owner", entityName: "Owner",
  status: "ok", reasons: [], startValue: 100, endValue: value, invested: 0, withdrawn: 0,
  startValuationDate: "2025-01-01", endValuationDate: "2026-01-01", gain: value - 100, irrPct: value - 100, flows: [], ...extra,
});
const report = (rows: PeriodInvestmentRow[]): PeriodPerformanceReport => ({
  startDate: "2025-01-02", openingDate: "2025-01-01", endDate: "2026-01-01",
  investments: rows, totals: [], assetClasses: [], warnings: [], excludedAssetClasses: [],
});
const intent = (extra: Record<string, unknown> = {}) => validateIntelligenceIntent({ action: "xirr", ...extra }, "2026-01-01");

test("trailing months clamp month end and use correct report opening boundary", () => {
  const result = validateIntelligenceIntent({ action: "xirr", months: 6 }, "2026-08-31");
  assert.equal(result.start, "2026-03-01"); // Opening valuation 28 February.
  assert.equal(result.end, "2026-08-31");
  assert.equal(intent({ months: 18 }).start, "2024-07-02");
  assert.throws(() => intent({ endDate: "2026-02-01" }));
  assert.throws(() => intent({ startDate: "2025-02-30" }));
  assert.throws(() => intent({ count: 10000 }));
  assert.throws(() => intent({ action: "delete" }));
});

test("named account uses combined cash flows rather than averaging returns", () => {
  const result = answerPortfolioQuestion("Stocks 2", intent({ target: "Stocks 2" }), report([
    row("First", 200), row("Second", 150, { startValue: 200 }),
  ]));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].opening, 300);
  assert.ok(Math.abs(result.rows[0].xirr! - 16.6667) < 0.001);
  assert.equal(result.rows[0].href, "/period-performance");
});

test("partial account history does not become a partial-coverage XIRR", () => {
  const result = answerPortfolioQuestion("Stocks 2", intent({ target: "Stocks 2" }), report([
    row("First"), row("Second", 1000, { status: "unavailable", reasons: ["No opening price"] }),
  ]));
  assert.equal(result.rows[0].xirr, null);
  assert.equal(result.rows[0].opening, null);
  assert.ok(result.rows[0].reasons.includes("No opening price"));
});

test("ambiguous and missing names require clarification instead of guessing", () => {
  const data = report([row("Wallfort Alpha", 120, { accountName: "Wallfort Alpha" }),
    row("Wallfort Beta", 110, { accountName: "Wallfort Beta" })]);
  const result = answerPortfolioQuestion("Wallfort", intent({ target: "Wallfort" }), data);
  assert.match(result.answer, /Please specify/);
  assert.equal(result.rows.length, 0);
  assert.match(answerPortfolioQuestion("Missing", intent({ target: "Missing" }), data).answer, /No matching/);
});

test("best and worst four equity fund rankings exclude unclassified and missing-history funds", () => {
  const funds = Array.from({ length: 9 }, (_, i) => row(`Fund ${i}`, 100 + i, { assetClass: "MUTUAL_FUND" }));
  funds.push(row("Debt fund", 400, { assetClass: "MUTUAL_FUND" }));
  funds.push(row("Missing fund", 500, { assetClass: "MUTUAL_FUND", status: "unavailable" }));
  const names = new Set([...Array.from({ length: 9 }, (_, i) => `fund${i}`), "missingfund"]);
  const result = answerPortfolioQuestion("Rank funds", intent({ action: "rank", equityFundsOnly: true, assetClass: "MUTUAL_FUND" }), report(funds), names);
  assert.equal(result.rows.filter(r => r.rank).length, 8);
  assert.equal(result.rows[0].name, "Fund 8");
  assert.equal(result.rows[4].name, "Fund 0");
  assert.equal(result.rows.some(r => r.name === "Debt fund"), false);
  assert.equal(result.rows.find(r => r.name === "Missing fund")?.xirr, null);
});

test("different currencies are never blended", () => {
  const result = answerPortfolioQuestion("All", intent(), report([row("Rupees"), row("Dollars", 120, { currency: "USD" })]));
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map(r => r.currency), ["INR", "USD"]);
});