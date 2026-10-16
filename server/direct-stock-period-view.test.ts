import { test } from "node:test";
import assert from "node:assert/strict";
import { mapDirectStockDatedRows, directStockDatedGroupXirr, isValidDirectStockDatedViewDate } from "../client/src/lib/direct-stock-dated-view";
import { calculateXIRR } from "@shared/xirr";

const period = { from: "2025-04-01", to: "2026-04-01" };
const investment = {
  key: "owner|stock", name: "Example", currency: "INR", entityId: "owner",
  status: "ok", reasons: [], quantityStatus: "verified", closingQuantity: 10,
  startValue: 100, endValue: 120, irrPct: 20, flows: [],
  endValuationDate: period.to, performance: { xirrPct: 999, xirrFlows: [] },
};
const map = (rows: any[]) => mapDirectStockDatedRows(rows, ["owner"], false, "alphabetical", period);

test("period rows use period returns, not lifetime performance, and combine actual boundary flows", () => {
  const rows = map([investment]);
  assert.equal(rows[0].irr, 20);
  assert.equal(rows[0].historicalPerformance.xirrFlows[0].date, period.from);
  assert.ok(Math.abs(directStockDatedGroupXirr(rows, true)["all-holdings"].value! - 20) < 1e-8);
  assert.match(directStockDatedGroupXirr(rows, true)["all-holdings"].description, /opening values/);
  assert.equal(mapDirectStockDatedRows([investment], null, false, "alphabetical")[0].irr, 999);
});

test("full exits stay in period returns and their sale proceeds replace the closing value", () => {
  const sale = { date: "2025-10-01", amount: 110 };
  const rows = map([{ ...investment, closingQuantity: 0, endValue: 0, flows: [sale] }]);
  assert.equal(rows.length, 1);
  assert.equal(mapDirectStockDatedRows([{ ...investment, closingQuantity: 0 }], null, false, "alphabetical").length, 0);
  const expected = calculateXIRR([
    { date: new Date(`${period.from}T00:00:00Z`), amount: -100 },
    { date: new Date(`${sale.date}T00:00:00Z`), amount: 110 },
    { date: new Date(`${period.to}T00:00:00Z`), amount: 0 },
  ])! * 100;
  assert.equal(directStockDatedGroupXirr(rows, true)["all-holdings"].value, expected);
});

test("owner scope, missing evidence and currency separation remain enforced", () => {
  assert.equal(map([{ ...investment, entityId: "other" }]).length, 0);
  const missing = map([investment, { ...investment, key: "missing", status: "unavailable", reasons: ["Missing price"], irrPct: null }]);
  const partial = directStockDatedGroupXirr(missing, true)["all-holdings"];
  assert.ok(Math.abs(partial.value! - 20) < 1e-8);
  assert.equal(partial.includedCount, 1);
  assert.equal(partial.excludedCount, 1);
  assert.equal(partial.complete, false);
  assert.match(partial.description, /Partial return/);
  const mixed = map([investment, { ...investment, key: "usd", currency: "USD" }]);
  assert.equal(directStockDatedGroupXirr(mixed, true)["all-holdings"].value, null);
});

test("period dates may precede April 2026, but impossible and future dates stay invalid", () => {
  assert.equal(isValidDirectStockDatedViewDate(period.from, period.to, "1900-01-01"), true);
  assert.equal(isValidDirectStockDatedViewDate("2025-02-30", period.to, "1900-01-01"), false);
  assert.equal(isValidDirectStockDatedViewDate("2027-04-01", period.to, "1900-01-01"), false);
});
