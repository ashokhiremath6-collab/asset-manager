import { test } from "node:test";
import assert from "node:assert/strict";
import { pmsStatementValuationDate } from "./pms-statement-date";
import { calculatePmsStatementPerformance, buildPmsXirrReview } from "./pms-statement-performance";
import { summarizePmsReturns } from "@shared/pms-xirr";
import { reviewPmsXirr } from "@shared/pms-xirr-review";

const statement = (date: string, value = 120, sourceName = "PMS Statement") => ({
  latest: { asOfDate: date, totalValue: value, sourceName, rSI: 22 }, holdings: [],
});
const opening = { id: "opening", date: "2025-08-31", amount: 100, type: "INVESTMENT" };
const inputs = (name: string, date: string) => ({
  entries: [statement(date)], flows: [opening], currency: "INR",
  purchaseDate: opening.date, reportingFundName: name,
});
test("report dates map to previous month-end while month-end boundaries remain unchanged", () => {
  for (const [source, expected] of [["2026-09-02", "2026-08-31"], ["2026-09-06", "2026-08-31"],
    ["2026-08-31", "2026-08-31"], ["2026-01-02", "2025-12-31"], ["2024-03-02", "2024-02-29"]]) {
    assert.equal(pmsStatementValuationDate(statement(source).latest, "Fund").date, expected);
  }
  assert.equal(pmsStatementValuationDate(statement("2026-09-02").latest).date, "2026-09-02");
  assert.equal(pmsStatementValuationDate(statement("not-a-date").latest, "Fund").date, null);
});
test("Clearview exception is explicit, named and restricted to the approved report", () => {
  const result = pmsStatementValuationDate(statement("2026-08-26").latest, "Clearview Capital PMS");
  assert.equal(result.date, "2026-08-31");
  assert.equal(result.sourceDate, "2026-08-26");
  assert.match(result.assumption!, /assumed unchanged/);
  assert.equal(pmsStatementValuationDate(statement("2026-08-26").latest, "Different fund").date, "2026-07-31");
  assert.equal(pmsStatementValuationDate(statement("2026-10-26").latest, "Clearview Capital PMS").date, "2026-09-30");
});
test("interim corpus snapshots and September contributions cannot inflate August ending value", () => {
  const input = inputs("Fund", "2026-09-02");
  input.entries.push(statement("2026-09-16", 170, "Manual corpus addition"));
  input.flows.push({ id: "later", date: "2026-09-16", amount: 50, type: "INVESTMENT" });
  const before = JSON.stringify(input);
  const result = calculatePmsStatementPerformance(input);
  assert.equal(result.asOfDate, "2026-08-31");
  assert.equal(result.sourceStatementDate, "2026-09-02");
  assert.equal(result.currentValue, 120);
  assert.equal(result.afterValuationFlowCount, 1);
  assert.deepEqual(result.xirrCashFlows, [{ date: "2025-08-31", amount: -100 }, { date: "2026-08-31", amount: 120 }]);
  assert.ok(Math.abs(result.calculatedPostTaxXirr! - 0.2) < 1e-10);
  assert.equal(JSON.stringify(input), before, "original statements and ledger remain unchanged");
  assert.equal(result.latestReported?.date, "2026-09-02", "reported return keeps its original source date");
});
test("same period chooses one latest source, with no duplicate ending valuations", () => {
  const input = inputs("Fund", "2026-08-31");
  input.entries.push(statement("2026-09-02", 130), statement("2026-09-06", 140));
  const review = buildPmsXirrReview(input);
  assert.equal(review.length, 1);
  assert.equal(review[0].sourceStatementDate, "2026-09-06");
  assert.equal(review[0].currentValue, 140);
  assert.equal(review[0].xirrCashFlows.filter(f => f.amount > 0).length, 1);
});
test("headline, group totals and review combine the assumed month-end flows", () => {
  const funds = [inputs("First", "2026-09-06"), inputs("Second", "2026-08-31"),
    inputs("Clearview Capital PMS", "2026-08-26")];
  const rows = funds.map(input => {
    const result = calculatePmsStatementPerformance(input);
    return { ...result, id: input.reportingFundName, name: input.reportingFundName, entityName: "Owner",
      latestValue: result.currentValue, calculationAsOfDate: result.asOfDate, xirrReview: buildPmsXirrReview(input) };
  });
  assert.ok(Math.abs(summarizePmsReturns(rows).xirr! - 20) < 1e-8);
  assert.ok(Math.abs(reviewPmsXirr(rows).xirr! - 20) < 1e-8);
  rows[0].calculationStatus = "incomplete";
  assert.equal(summarizePmsReturns(rows).xirr, null, "never restore a weighted-average fallback");
});
test("different supported month-ends calculate without moving valuations or actual flows", () => {
  const funds = [inputs("August fund", "2026-09-06"), inputs("September fund", "2026-09-30")];
  const rows = funds.map(input => {
    const result = calculatePmsStatementPerformance(input);
    return { ...result, id: input.reportingFundName, name: input.reportingFundName, entityName: "Owner",
      latestValue: result.currentValue, calculationAsOfDate: result.asOfDate, xirrReview: buildPmsXirrReview(input) };
  });
  const before = JSON.stringify(rows);
  const summary = summarizePmsReturns(rows);
  const review = reviewPmsXirr(rows);
  assert.ok(summary.xirr != null && Number.isFinite(summary.xirr));
  assert.ok(summary.xirr! < 20 && summary.xirr! > 18);
  assert.equal(review.xirr, summary.xirr, "working must reproduce the headline");
  assert.equal(review.includedPortfolios, 2);
  assert.deepEqual(review.positions.map(p => p.evidence?.date), ["2026-08-31", "2026-09-30"]);
  assert.match(summary.description, /2026-08-31 to 2026-09-30/);
  assert.equal(JSON.stringify(rows), before, "no history or valuations are rewritten");
  assert.equal(reviewPmsXirr(rows, "2026-09-30").xirr, null, "an explicit historical date still needs evidence for every fund");
});
test("date assumptions do not bypass opening or extracted-flow safeguards", () => {
  const input = inputs("Fund", "2026-09-06");
  input.flows = [{ ...opening, date: "2025-09-15" }];
  assert.equal(calculatePmsStatementPerformance(input).missingOpeningInvestment, true);
  assert.equal(calculatePmsStatementPerformance(input).calculatedPostTaxXirr, null);
});
test("minor opening-date discrepancies calculate with a remark and unchanged ledger dates", () => {
  const input = inputs("Fund", "2026-09-06");
  input.entries[0].latest.totalValue = 110;
  input.flows = [{ ...opening, date: "2025-09-01" }];
  const before = JSON.stringify(input);
  const result = calculatePmsStatementPerformance(input);
  assert.equal(result.calculationStatus, "ok");
  assert.equal(result.missingOpeningInvestment, false);
  assert.equal(result.calculationWarnings.length, 1);
  assert.match(result.calculationWarnings[0], /2025-08-31.*2025-09-01.*recorded contribution date/);
  assert.equal(result.xirrCashFlows?.[0].date, "2025-09-01");
  assert.equal(buildPmsXirrReview(input)[0].calculationWarnings?.length, 1);
  assert.equal(JSON.stringify(input), before);
});
test("small date discrepancies with material impact remain blocked", () => {
  const input = inputs("Fund", "2025-09-30");
  input.flows = [{ ...opening, date: "2025-09-01" }];
  const result = calculatePmsStatementPerformance(input);
  assert.equal(result.calculationStatus, "incomplete");
  assert.equal(result.calculationWarnings.length, 0);
});
test("missing opening money and invalid entries remain blockers", () => {
  const input = inputs("Fund", "2026-09-06");
  input.flows = [];
  assert.equal(calculatePmsStatementPerformance(input).calculationStatus, "incomplete");
  input.flows = [{ ...opening, date: "2025-09-01", amount: -100 }];
  assert.equal(calculatePmsStatementPerformance(input).calculationStatus, "incomplete");
});