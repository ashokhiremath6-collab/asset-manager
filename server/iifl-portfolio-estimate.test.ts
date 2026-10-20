import test from "node:test";
import assert from "node:assert/strict";
import { connectIiflPortfolioStatements, readIiflStatementPositions } from "./iifl-portfolio-estimate";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import type { IiflHistoricalReport } from "./iifl-historical-report-parser";
const owners = new Map([["a", "Fixture A"], ["b", "Fixture B"]]);
const source = (owner: string, date: string, value: number, tenantId = "tenant") => ({
  id: `${owner}:${date}`, tenantId, entityId: owner, reportDate: date,
  report: { reportDate: date, portfolioTotal: value,
    holdings: [{ name: "Fixture", marketValue: value, identifier: null, category: "Debt",
      quantity: null, holdingCost: null, priceDate: date }],
    transactions: [], cashFlows: [], cashFlowCoverage: "not_provided", warnings: [],
    periodFrom: null, periodTo: null } as IiflHistoricalReport,
});
const report = (): DashboardBridgeInput => ({
  startDate: "2026-04-01", openingDate: "2026-03-31", endDate: "2026-09-30",
  investments: [], assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
});
test("history positions use nearest monthly reports with actual dates, scoped owners and no invented returns", () => {
  const saved = [source("a", "2026-08-31", 100), source("a", "2026-09-30", 120),
    source("b", "2026-08-31", 900), source("a", "2026-10-31", 999),
    source("a", "2026-08-31", 999, "other-tenant")];
  const rows = readIiflStatementPositions(saved, "tenant", "2026-10-20", owners,
    "2026-09-01", "2026-10-20", id => id === "a");
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.deepEqual([row.startValue, row.endValue], [100, 120]);
  assert.deepEqual([row.startValuationDate, row.endValuationDate], ["2026-08-31", "2026-09-30"]);
  assert.equal(row.endValue! - row.startValue!, 20);
  assert.equal(row.statementAccount, true);
  assert.equal(row.irrPct, null);
  assert.equal(row.gain, null);
  assert.deepEqual(row.flows, []);
  const same = readIiflStatementPositions(saved, "tenant", "2026-10-20", owners,
    "2026-09-29", "2026-10-20", id => id === "a")[0];
  assert.equal(same.status, "ok"); // Same statement is a valid unchanged position, not a two-date return.
  assert.equal(same.startValue, same.endValue);
  assert.equal(same.irrPct, null);
  assert.deepEqual(readIiflStatementPositions(saved, "tenant", "2026-10-20", owners,
    "2026-09-01", "2026-10-20", () => false), []);
});
test("monthly account reports supply April opening and September closing without holding-name links", () => {
  const target = report();
  connectIiflPortfolioStatements(target, [source("a", "2026-03-31", 100),
    source("a", "2026-09-30", 130), source("b", "2026-04-30", 200),
    source("b", "2026-09-30", 210)], "tenant", "2026-10-15", owners, () => true);
  assert.equal(target.investments.length, 2);
  assert.deepEqual(target.investments.map(row => [row.startValue, row.endValue]), [[100, 130], [200, 210]]);
  assert.equal(target.investments[1].startValuationDate, "2026-04-30");
  assert.match(target.investments[1].reasons.join(" "), /Nearest saved/);
  assert.deepEqual(target.investments[0].flows, []);
});
test("statement account replaces its owner's IIFL rows only, preserving Promoter and other owners", () => {
  const target = report();
  const fixture = { ...source("a", "2026-03-31", 100) };
  connectIiflPortfolioStatements(target, [fixture], "tenant", "2026-10-15", owners, () => true);
  const row = target.investments[0];
  target.investments = [{ ...row, key: "old-a" }, { ...row, key: "b", entityId: "b" },
    { ...row, key: "promoter", assetClass: "PROMOTER" }];
  connectIiflPortfolioStatements(target, [fixture], "tenant", "2026-10-15", owners, () => true);
  assert.deepEqual(target.investments.map(row => row.key), ["b", "promoter", "iifl-statement-account:a"]);
});
test("tenant, selected owner and future-date guards apply before selecting reports", () => {
  const target = report();
  connectIiflPortfolioStatements(target, [source("a", "2026-03-31", 100, "foreign"),
    source("b", "2026-03-31", 200), source("a", "2026-12-31", 150)],
  "tenant", "2026-10-15", owners, id => id === "a");
  assert.deepEqual(target.investments, []);
});
test("printed account totals retain disclosed residuals and conflicting same-day reports fail closed", () => {
  const target = report(), statement = source("a", "2026-03-31", 100);
  statement.report.holdings[0].marketValue = 90;
  connectIiflPortfolioStatements(target, [statement], "tenant", "2026-10-15", owners, () => true);
  assert.equal(target.investments[0].startValue, 100);
  assert.match(target.investments[0].reasons.join(" "), /printed account total/);
  const conflicting = source("a", "2026-03-31", 120);
  connectIiflPortfolioStatements(target, [statement, conflicting], "tenant", "2026-10-15", owners, () => true);
  assert.equal(target.investments[0].startValue, null);
  assert.equal(target.investments[0].status, "unavailable");
});
