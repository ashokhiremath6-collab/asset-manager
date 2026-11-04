import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPeriodPerformanceReport } from "./period-performance";
import { selectPmsPeriodRows, summarizePmsPeriodRows } from "../client/src/lib/pms-period-view";
import { estimatedDashboardBridgeInput } from "./estimated-dashboard-bridge";
import { buildDatedInrBridge } from "./dated-inr-bridge";
import { withDashboardBridgeClosing } from "@shared/dashboard-bridge-closing";

const portfolio = (id: string, entityId = "owner-a", currency = "INR") => ({
  id, name: `Fund ${id}`, type: "PMS", entityId, currency,
});
const snap = (id: string, portfolioId: string, asOfDate: string, totalValue: number) => ({
  id, portfolioId, asOfDate, totalValue, createdAt: new Date("2026-10-01"),
});
const report = (extra: Partial<Parameters<typeof buildPeriodPerformanceReport>[0]> = {}) =>
  buildPeriodPerformanceReport({
    startDate: "2026-04-01", endDate: "2026-09-30",
    portfolios: [portfolio("a")],
    snapshots: [snap("open", "a", "2026-03-31", 100), snap("close", "a", "2026-09-30", 110)],
    pmsCashFlows: [], tradeTransactions: [], getHoldings: async () => [],
    matchesEntity: () => true, entities: [{ id: "owner-a", name: "Owner A" }],
    ...extra,
  });

test("nearest PMS statement mode uses actual dates and includes only their cash-flow window", async () => {
  const result = await report({
    startDate: "2026-04-03", endDate: "2026-09-28", nearestPmsStatements: true,
    pmsStatementThroughDate: "2026-10-01",
    snapshots: [snap("open", "a", "2026-03-31", 100), snap("close", "a", "2026-09-30", 165)],
    pmsCashFlows: [
      { portfolioId: "a", date: "2026-03-30", type: "INVESTMENT", amount: 999 },
      { portfolioId: "a", date: "2026-09-29", type: "INVESTMENT", amount: 50 },
      { portfolioId: "a", date: "2026-10-01", type: "INVESTMENT", amount: 999 },
    ],
  });
  const row = result.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValuationDate, "2026-03-31");
  assert.equal(row.endValuationDate, "2026-09-30");
  assert.deepEqual(row.flows, [{ date: "2026-09-29", amount: -50 }]);
  assert.equal(row.gain, 15);
  assert.ok(Number.isFinite(row.irrPct));
});

test("nearest PMS mode rejects a single statement and permits disclosed long gaps", async () => {
  const single = await report({ nearestPmsStatements: true,
    snapshots: [snap("only", "a", "2026-09-30", 110)] });
  assert.equal(single.investments[0].status, "unavailable");
  assert.match(single.investments[0].reasons.join(" "), /both dates resolve/);
  const old = await report({ nearestPmsStatements: true,
    snapshots: [snap("old", "a", "2022-04-30", 100), snap("new", "a", "2026-09-30", 110)],
    startDate: "2023-01-01" });
  assert.equal(old.investments[0].startValuationDate, "2022-04-30");
  assert.equal(old.investments[0].status, "ok");
});

test("October bridge retains same-month PMS opening while period XIRR remains unavailable", async () => {
  const snapshots = [snap("monthly", "a", "2026-09-30", 70.9e7)];
  const original = JSON.stringify(snapshots);
  const options = {
    startDate: "2026-10-19", endDate: "2026-10-21",
    nearestPmsStatements: true, pmsStatementThroughDate: "2026-10-21", snapshots,
  };
  const result = await report({
    ...options, requireExactPmsBoundaries: true, allowEstimatedPmsBoundaries: true,
  });
  const row = result.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 70.9e7);
  assert.equal(row.endValue, 70.9e7);
  assert.equal(row.startValuationDate, "2026-09-30");
  assert.equal(row.endValuationDate, "2026-09-30");
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.irrPct, null);
  const projected = estimatedDashboardBridgeInput(result, new Map());
  const sheet = await buildDatedInrBridge(projected, async () => {
    throw new Error("INR bridge must not request FX");
  });
  const closing = withDashboardBridgeClosing(sheet, {
    totalValue: 70.9e7, typeBreakdown: { PMS: 70.9e7 },
  }, "2026-10-21");
  assert.equal(closing.total.startValue, 70.9e7);
  assert.equal(closing.total.endValue, 70.9e7);
  assert.equal(closing.total.change, 0);
  assert.equal(closing.classes[0].change, 0);
  const updatedClosing = withDashboardBridgeClosing(sheet, {
    totalValue: 71e7, typeBreakdown: { PMS: 71e7 },
  }, "2026-10-21");
  assert.equal(updatedClosing.total.change, 0.1e7);
  const strict = await report(options);
  assert.equal(strict.investments[0].status, "unavailable");
  assert.equal(strict.investments[0].irrPct, null);
  assert.equal(JSON.stringify(snapshots), original);
});

test("PMS selected window uses actual opening and closing statements, not lifetime returns", async () => {
  const result = await report();
  const [row] = result.investments;
  assert.equal(row.status, "ok");
  assert.equal(row.startValuationDate, "2026-03-31");
  assert.equal(row.endValuationDate, "2026-09-30");
  assert.equal(row.startValue, 100);
  assert.equal(row.endValue, 110);
  assert.ok(row.irrPct! > 20 && row.irrPct! < 22);
  const [combined] = summarizePmsPeriodRows([row], result.openingDate, result.endDate);
  assert.ok(Math.abs(combined.irrPct! - row.irrPct!) < 1e-8);
});

test("PMS combined return uses real cash flows and keeps currencies separate", async () => {
  const result = await report({
    portfolios: [portfolio("a"), portfolio("b"), portfolio("c", "owner-b", "USD")],
    snapshots: [
      snap("ao", "a", "2026-03-31", 100), snap("ac", "a", "2026-09-30", 170),
      snap("bo", "b", "2026-03-31", 900), snap("bc", "b", "2026-09-30", 900),
      snap("co", "c", "2026-03-31", 100), snap("cc", "c", "2026-09-30", 110),
    ],
    pmsCashFlows: [{ portfolioId: "a", date: "2026-06-01", type: "INVESTMENT", amount: 50 },
      { portfolioId: "a", date: "2026-08-01", type: "DISTRIBUTION", amount: 5 }],
  });
  const rows = selectPmsPeriodRows(result.investments, "all", "");
  const totals = summarizePmsPeriodRows(rows, result.openingDate, result.endDate);
  assert.equal(totals.length, 2);
  const inr = totals.find(total => total.currency === "INR")!;
  assert.equal(inr.invested, 50);
  assert.equal(inr.withdrawn, 5);
  assert.equal(inr.startValue, 1000);
  assert.equal(inr.endValue, 1070);
  const usd = totals.find(total => total.currency === "USD")!;
  assert.equal(usd.startValue, 100);
  assert.equal(usd.endValue, 110);
  assert.notEqual(inr.irrPct, (rows[0].irrPct! + rows[1].irrPct!) / 2);
  const filtered = selectPmsPeriodRows(rows, "Owner A", "Fund a");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].accountId, "a");
});

test("Missing evidence stays unavailable while supported PMS rows retain a labelled partial estimate", async () => {
  const missing = await report({ snapshots: [snap("close", "a", "2026-09-30", 110)] });
  assert.equal(missing.investments[0].status, "unavailable");
  assert.equal(summarizePmsPeriodRows(missing.investments, missing.openingDate, missing.endDate)[0].irrPct, null);
  const gap = await report({
    snapshots: [snap("open", "a", "2026-03-31", 100), snap("close", "a", "2026-08-31", 110)],
    pmsCashFlows: [{ portfolioId: "a", date: "2026-09-05", amount: 20, type: "INVESTMENT" }],
  });
  assert.equal(gap.investments[0].status, "unavailable");
  assert.match(gap.investments[0].reasons.join(" "), /after its 2026-08-31 statement/);
  const valid = (await report()).investments[0];
  const [partial] = summarizePmsPeriodRows([valid, gap.investments[0]], gap.openingDate, gap.endDate);
  assert.equal(partial.complete, false);
  assert.ok(Number.isFinite(partial.irrPct));
  assert.equal(partial.excludedCount, 1);
  assert.equal(partial.startValue, valid.startValue);
  assert.equal(partial.endValue, valid.endValue);
  assert.equal(partial.statementWindowEstimated, true);
});

test("PMS differing statement windows produce a disclosed pooled estimate without changing records", async () => {
  const result = await report({
    nearestPmsStatements: true,
    portfolios: [portfolio("a"), portfolio("b")],
    snapshots: [
      snap("ao", "a", "2026-03-31", 100), snap("ac", "a", "2026-09-30", 110),
      snap("bo", "b", "2026-05-13", 900), snap("bc", "b", "2026-10-01", 950),
    ],
    pmsStatementThroughDate: "2026-10-15",
    pmsCashFlows: [{ portfolioId: "b", date: "2026-06-01", type: "DISTRIBUTION", amount: 5 }],
  });
  const before = JSON.stringify(result.investments);
  const [total] = summarizePmsPeriodRows(result.investments, result.openingDate, result.endDate);
  assert.equal(total.complete, true);
  assert.equal(total.statementWindowEstimated, true);
  assert.ok(Number.isFinite(total.irrPct));
  assert.equal(total.withdrawn, 5);
  assert.notEqual(total.irrPct, (result.investments[0].irrPct! + result.investments[1].irrPct!) / 2);
  assert.equal(JSON.stringify(result.investments), before);
  assert.equal(result.assetClasses[0].irrPct, total.irrPct);
  assert.equal(result.totals[0].irrPct, total.irrPct);
});

test("PMS re-import history combines statements across the same owner and fund", async () => {
  const result = await report({
    portfolios: [{ ...portfolio("a"), name: "Same fund" }, { ...portfolio("b"), name: "Same fund" }],
    snapshots: [snap("open", "a", "2026-03-31", 100), snap("close", "b", "2026-09-30", 110)],
  });
  assert.equal(result.investments.length, 1);
  assert.equal(result.investments[0].status, "ok");
});
