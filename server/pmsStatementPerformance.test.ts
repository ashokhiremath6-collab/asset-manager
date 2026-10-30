import { test } from "node:test";
import assert from "node:assert/strict";
import { calculatePmsStatementPerformance } from "./pms-statement-performance";
import { calculateXIRR } from "@shared/xirr";
import { calculateCombinedPmsXirr, selectPmsDisplayReturn, summarizePmsReturns } from "@shared/pms-xirr";

const opening = { id: "initial", date: "2018-05-31", type: "INVESTMENT", amount: 3500000, description: "Initial investment" };
test("missing history in one PMS never hides another fund's reported XIRR", () => {
  const reported = { latestValue: 100, irr: null, calculationStatus: "incomplete",
    latestReported: { valuePct: 21.39, date: "2026-09-02", label: "Statement XIRR" } };
  const calculated = { latestValue: 100, calculationStatus: "ok", calculatedXirrPct: 19.25,
    latestReported: { valuePct: 18.68, date: "2026-07-31", label: "Statement since-inception return" } };
  assert.equal(selectPmsDisplayReturn(reported).value, 21.39);
  assert.equal(selectPmsDisplayReturn(calculated).value, 19.25);
  assert.equal(selectPmsDisplayReturn({ ...calculated, calculationStatus: "incomplete" }).value, 18.68);
  const result = summarizePmsReturns([reported, calculated, { latestValue: 100, calculationStatus: "incomplete" }]);
  assert.equal(result.label, "Combined calculated XIRR");
  assert.equal(result.includedPortfolios, 0);
  assert.equal(result.xirr, null);
  assert.match(result.reason!, /Complete cash-flow history/);
  for (const valuePct of [0, -5]) {
    assert.equal(selectPmsDisplayReturn({ ...reported, latestReported: { ...reported.latestReported, valuePct } }).value, valuePct);
  }
  assert.equal(selectPmsDisplayReturn({ irr: 12 }).value, 12, "legacy payloads retain recorded returns");
  assert.equal(selectPmsDisplayReturn({ calculationStatus: "incomplete", irr: 12 }).value, null, "do not invent a verified return from a stale calculated alias");
});
test("only mandates explicitly awaiting the first statement are excluded from combined performance", () => {
  const supported = { name: "Established PMS", entityName: "Owner", latestValue: 110,
    calculationStatus: "ok", calculationCurrency: "INR", calculationAsOfDate: "2026-01-01",
    xirrCashFlows: [{ date: "2025-01-01", amount: -100 }, { date: "2026-01-01", amount: 110 }] };
  const pending = { name: "New PMS", entityName: "Owner", latestValue: 500, contributionOnly: true,
    calculationStatus: "incomplete", calculationCurrency: "INR" };
  const setup = { name: "Empty registration", latestValue: null, setupRequired: true };
  const baseline = summarizePmsReturns([supported]);
  const result = summarizePmsReturns([supported, pending, setup]);
  assert.equal(result.xirr, baseline.xirr);
  assert.equal(result.includedPortfolios, 1);
  assert.equal(result.excludedPortfolios, 2);
  assert.equal(result.label, "Partial combined calculated XIRR");
  assert.match(result.exclusionNote!, /New PMS \(Owner\).*Empty registration.*first statement/);
  assert.equal(summarizePmsReturns([pending, setup]).xirr, null);
  assert.match(summarizePmsReturns([pending, setup]).reason!, /No PMS has a first statement/);
  const incomplete = { ...supported, name: "Existing history gap", calculationStatus: "incomplete" };
  assert.equal(summarizePmsReturns([supported, incomplete, pending]).xirr, null,
    "a pre-existing history gap must not be silently excluded");
  assert.equal(summarizePmsReturns([supported, { ...supported, calculationCurrency: "USD" }, pending]).xirr, null);
  const arrived = { ...supported, name: pending.name, latestValue: 550 };
  const restored = summarizePmsReturns([supported, arrived]);
  assert.equal(restored.excludedPortfolios, 0);
  assert.equal(restored.exclusionNote, null);
  assert.equal(restored.label, "Combined calculated XIRR");
});

const withdrawal = { id: "withdrawal", date: "2021-06-15", type: "WITHDRAWAL", amount: 100000, description: "Withdrawal" };
const topup = { id: "topup", date: "2023-03-10", type: "INVESTMENT", amount: 500000, description: "Additional capital" };
const flows = [opening, withdrawal, topup];
const entry = (id: string, date: string, value: number, evidence?: any, rSI: number | null = null) => ({
  latest: { id, asOfDate: date, totalValue: value, sourceName: "PMS Statement", createdAt: `${date}T10:00:00Z`, rSI },
  holdings: [{ currentValue: value, rawRowJson: { isPmsMandate: true, capitalEvidence: { cashFlowEvidence: evidence } } }],
});
const july = entry("july", "2026-07-31", 13920478, { flows, droppedRows: 0 }, 18.68);
const august = entry("august", "2026-08-31", 14637929.50);
const run = (entries = [july, august], ledger: any[] = flows) =>
  calculatePmsStatementPerformance({ entries, flows: ledger, purchaseDate: "2018-05-31", currency: "INR" });
test("July dated history plus August closing value calculates August XIRR without inventing cash flows", () => {
  const result = run();
  const expected = calculateXIRR([
    ...flows.map(flow => ({ date: new Date(flow.date), amount: flow.type === "INVESTMENT" ? -flow.amount : flow.amount })),
    { date: new Date("2026-08-31"), amount: 14637929.50 },
  ]);
  assert.equal(result.calculatedPostTaxXirr, expected);
  assert.equal(result.asOfDate, "2026-08-31");
  assert.equal(result.xirrCashFlows?.length, 4);
  assert.equal(result.latestReported?.valuePct, 18.68);
  assert.equal(result.latestReported?.date, "2026-07-31");
  assert.equal(result.reportedXirr, null, "July's reported return is not relabelled as August XIRR");
  assert.ok(!result.xirrCashFlows?.some(flow => flow.amount === 13920478), "July's terminal value is not a cash movement");
});
test("an actual August movement is included; later movements wait for their valuation", () => {
  const ledger = [...flows, { id: "aug", date: "2026-08-10", type: "WITHDRAWAL", amount: 50000 },
    { id: "sep", date: "2026-09-01", type: "INVESTMENT", amount: 900000 }];
  const result = run(undefined, ledger);
  assert.equal(result.includedFlowCount, 4);
  assert.equal(result.afterValuationFlowCount, 1);
  assert.equal(result.xirrCashFlows?.filter(flow => flow.date === "2026-08-31").length, 1);
});
test("deselected or deleted July rows cannot silently produce complete August XIRR", () => {
  assert.equal(run(undefined, [opening, topup]).calculationStatus, "incomplete");
  assert.equal(run(undefined, [opening, topup]).missingExtractedFlows, 1);
  const reversed = [...flows, { id: "undo", date: withdrawal.date, type: "WITHDRAWAL", amount: withdrawal.amount, entryKind: "REVERSAL", supersedesId: withdrawal.id }];
  assert.equal(run(undefined, reversed).calculatedPostTaxXirr, null);
});
test("unreadable extraction blocks XIRR until a complete same-date statement is imported", () => {
  const partial = entry("partial", july.latest.asOfDate, 13920478, { flows, droppedRows: 1 });
  assert.equal(run([partial, august]).calculationStatus, "incomplete");
  const replacement = { ...july, latest: { ...july.latest, createdAt: "2026-09-01T12:00:00Z" } };
  assert.equal(run([partial, replacement, august]).calculationStatus, "ok");
});
test("backdated uploads and corpus projections do not replace the latest independent terminal value", () => {
  const laterUpload = { ...july, latest: { ...july.latest, createdAt: "2026-09-01T12:00:00Z" } };
  const projection = entry("projection", "2026-09-01", 15537929.5);
  projection.latest.sourceName = "Manual PMS corpus";
  assert.equal(run([laterUpload, august, projection]).asOfDate, "2026-08-31");
});
test("an explicit ledger correction replaces the earlier flow, including its corrected date", () => {
  const ledger = [...flows, { ...opening, id: "corrected", date: "2018-06-01", entryKind: "CORRECTION", supersedesId: opening.id }];
  const result = run(undefined, ledger);
  assert.equal(result.calculationStatus, "ok");
  assert.equal(result.xirrCashFlows?.filter(flow => flow.amount === -3500000).length, 1);
  assert.equal(result.xirrCashFlows?.find(flow => flow.amount === -3500000)?.date, "2018-06-01");
});
test("combined PMS XIRR uses actual pooled flows and refuses mixed currencies, missing history and missing terminal dates", () => {
  const result = run();
  const row = { calculationStatus: "ok", calculationCurrency: "INR", calculationAsOfDate: result.asOfDate, xirrCashFlows: result.xirrCashFlows };
  const combined = calculateCombinedPmsXirr([row, row]);
  assert.ok(Math.abs(combined.xirr! - result.calculatedPostTaxXirr! * 100) < 0.00001);
  assert.equal(calculateCombinedPmsXirr([row, { ...row, calculationCurrency: "USD" }]).xirr, null);
  assert.equal(calculateCombinedPmsXirr([row, { ...row, calculationStatus: "incomplete" }]).xirr, null);
  assert.equal(calculateCombinedPmsXirr([row, { ...row, calculationAsOfDate: null }]).xirr, null);
});