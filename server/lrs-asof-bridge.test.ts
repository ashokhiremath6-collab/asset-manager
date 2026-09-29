import test from "node:test";
import assert from "node:assert/strict";
import { buildLrsAsOfBridge } from "./lrs-asof-bridge";
import { buildDatedInrBridge } from "./dated-inr-bridge";
import { aggregatePeriodRows } from "@shared/period-report";

const portfolio = { id: "dbs-equity", name: "DBS Equities", entityId: "owner" };
const snapshot = (id: string, date: string, imported = `${date}T12:00:00Z`) => ({
  id, portfolioId: portfolio.id, asOfDate: date,
  sourceName: `DBS Investment Statement:${id}`, createdAt: new Date(imported),
});
const holding = (value: number, code = "ABC UW") => ({
  companyName: "ABC Corp", ticker: code, quantity: 10, currency: "INR",
  currentValue: value * 90,
  rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: value,
    securityCode: code, ISIN: "US0000000001" },
});
const source = snapshot("may", "2026-05-31");
const next = snapshot("june", "2026-06-30");
const make = (options: {
  from?: string; to?: string; snapshots?: Array<ReturnType<typeof snapshot>>;
  getHoldings?: (id: string) => Promise<readonly ReturnType<typeof holding>[]>;
  valueHolding?: (_portfolio: typeof portfolio, holding: ReturnType<typeof holding>, date: string) =>
    Promise<{ marketValue: number; priceDate: string } | null>;
} = {}) => buildLrsAsOfBridge({
  portfolios: [portfolio], snapshots: options.snapshots || [source, next],
  from: options.from || "2026-06-01", to: options.to || "2026-06-20",
  getHoldings: options.getHoldings || (async id => [holding(id === "june" ? 110 : 100)]),
  valueHolding: options.valueHolding,
});

test("each between-statement date uses latest uploaded positions and a statement mark when no public quote exists", async () => {
  const result = await make({ snapshots: [source] });
  const row = result.investments[0];
  assert.deepEqual(result.portfolioIds, [portfolio.id]);
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 100);
  assert.equal(row.endValue, 100);
  assert.equal(row.startValuationDate, "2026-05-31");
  assert.equal(row.endPositionDate, "2026-05-31");
  assert.equal(row.valuationEstimated, true);
  const aggregate = aggregatePeriodRows(result.investments, "FOREIGN_STOCKS", "USD", "2026-06-01", "2026-06-20");
  const inr = await buildDatedInrBridge({
    startDate: "2026-06-01", openingDate: "2026-06-01", endDate: "2026-06-20",
    investments: result.investments, assetClasses: [aggregate],
    totals: [{ ...aggregate, assetClass: "ALL" }], excludedAssetClasses: [], warnings: [],
  }, async (_, date) => ({ status: "available", currency: "USD", requestedDate: date,
    date, rateToInr: date === "2026-06-01" ? 84 : 85, source: "test" }));
  assert.equal(inr.total.startValue, 8400);
  assert.equal(inr.total.endValue, 8500);
  assert.equal(inr.total.change, 100);
  assert.equal(inr.classes[0].rows[0].startFx.requestedDate, "2026-06-01");
  assert.equal(inr.classes[0].rows[0].startValuationDate, "2026-05-31");
});

test("a dated public price overrides the statement mark; an older or failing quote does not", async () => {
  const priced = await make({ valueHolding: async (_, holding, date) =>
    ({ marketValue: holding.quantity * 12, priceDate: date }) });
  assert.equal(priced.investments[0].startValue, 120);
  assert.equal(priced.investments[0].endValue, 120);
  assert.equal(priced.investments[0].endValuationDate, "2026-06-20");
  const older = await make({ valueHolding: async () =>
    ({ marketValue: 999, priceDate: "2026-04-01" }) });
  assert.equal(older.investments[0].endValue, 100);
  const failed = await make({ valueHolding: async () => { throw new Error("quote offline"); } });
  assert.equal(failed.investments[0].endValue, 100);
});

test("the newest uploaded statement supersedes the earlier position at and after its report date", async () => {
  const result = await make({ from: "2026-06-20", to: "2026-07-05" });
  assert.equal(result.investments[0].startValue, 100);
  assert.equal(result.investments[0].endValue, 110);
  assert.equal(result.investments[0].endPositionDate, "2026-06-30");
  assert.equal(result.investments[0].endValuationDate, "2026-06-30");
  const corrected = await make({
    from: "2026-06-30", to: "2026-07-05",
    snapshots: [source, next, snapshot("june-correction", "2026-06-30", "2026-07-09T12:00:00Z")],
    getHoldings: async id => [holding(id === "june-correction" ? 115 : 100)],
  });
  assert.equal(corrected.investments[0].startValue, 115);
});

test("cash holds its latest native statement balance and a removed holding becomes zero on the next statement", async () => {
  const cash = { companyName: "USD Cash", quantity: 1, currency: "INR", accountId: "A1",
    currentValue: 9000, rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: 100,
      statementClassification: "Cash" } };
  const carried = await buildLrsAsOfBridge({
    portfolios: [portfolio], snapshots: [source], from: "2026-06-01", to: "2026-06-20",
    getHoldings: async () => [cash],
  });
  assert.equal(carried.investments[0].endValue, 100);
  const removed = await make({
    from: "2026-06-20", to: "2026-06-30",
    getHoldings: async id => id === "may" ? [holding(100)] : [],
  });
  assert.equal(removed.investments[0].startValue, 100);
  assert.equal(removed.investments[0].endValue, 0);
});

test("a position before its first statement is not backfilled from a later upload", async () => {
  const result = await make({ from: "2026-05-15", to: "2026-06-20" });
  assert.equal(result.investments[0].startValue, null);
  assert.equal(result.investments[0].endValue, 100);
  assert.equal(result.investments[0].status, "unavailable");
  const aggregate = aggregatePeriodRows(result.investments, "FOREIGN_STOCKS", "USD", "2026-05-15", "2026-06-20");
  const inr = await buildDatedInrBridge({
    startDate: "2026-05-15", openingDate: "2026-05-15", endDate: "2026-06-20",
    investments: result.investments, assetClasses: [aggregate],
    totals: [{ ...aggregate, assetClass: "ALL" }], excludedAssetClasses: [], warnings: [],
  }, async (_, date) => ({ status: "available", currency: "USD", requestedDate: date,
    date, rateToInr: 85, source: "test" }));
  assert.equal(inr.total.startValue, null);
  assert.equal(inr.total.endValue, 8500);
  assert.equal(inr.total.startComplete, false);
  assert.equal(inr.total.endComplete, true);
});

test("reclassification across DBS sections keeps only the most recent position at each date", async () => {
  const other = { ...portfolio, id: "other", name: "DBS Other" };
  const result = await buildLrsAsOfBridge({
    portfolios: [portfolio, other],
    snapshots: [source, { ...next, portfolioId: other.id }],
    from: "2026-06-01", to: "2026-07-05",
    getHoldings: async id => [holding(id === "june" ? 110 : 100)],
  });
  assert.equal(result.investments.reduce((sum, row) => sum + (row.startValue || 0), 0), 100);
  assert.equal(result.investments.reduce((sum, row) => sum + (row.endValue || 0), 0), 110);
  assert.ok(result.investments.every(row => row.startValue != null && row.endValue != null));
});