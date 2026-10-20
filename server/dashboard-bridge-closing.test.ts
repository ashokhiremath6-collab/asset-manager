import assert from "node:assert/strict";
import test from "node:test";
import { withDashboardBridgeClosing } from "@shared/dashboard-bridge-closing";

const today = "2026-10-20";
const boundary = (startValue: number | null, endValue: number | null, complete = true) => ({
  startValue, endValue, change: complete && startValue != null && endValue != null ? endValue - startValue : null,
  knownChange: null, startComplete: complete, endComplete: complete, complete,
});
const sheet = () => ({
  openingDate: "2026-09-01", endDate: today,
  classes: [
    { assetClass: "DIRECT_EQUITY", ...boundary(2876, 2370), rows: [{ key: "unchanged-evidence", endValue: 2370 }] },
    { assetClass: "MUTUAL_FUND", ...boundary(2754, 2180), rows: [] },
    { assetClass: "FOREIGN_STOCKS", ...boundary(3069, 3286), rows: [] },
  ],
  total: boundary(8699, 7836),
});

test("current closing and every class equal the same scoped dashboard values; opening/evidence are unchanged", () => {
  const input = sheet();
  const before = JSON.stringify(input);
  const dashboard = { totalValue: 8111, grandTotal: 8111, valuationComplete: true,
    typeBreakdown: { "Direct Equity": 2596, "Mutual Funds": 2229, LRS: 3286 } };
  const result = withDashboardBridgeClosing(input, dashboard, today);
  assert.equal(result.closingBasis, "dashboard");
  assert.equal(result.total.endValue, dashboard.totalValue);
  assert.equal(result.total.startValue, 8699);
  assert.equal(result.total.change, 8111 - 8699);
  assert.equal(result.classes.reduce((sum, row) => sum + row.endValue!, 0), result.total.endValue);
  assert.deepEqual(result.classes.map(row => row.endValue), [2596, 2229, 3286]);
  assert.deepEqual(result.classes[0].rows, input.classes[0].rows);
  assert.equal(JSON.stringify(input), before);
});

test("earlier dates never use current marks, even when they disagree materially", () => {
  const input = { ...sheet(), endDate: "2026-10-19" };
  assert.equal(withDashboardBridgeClosing(input, { totalValue: 100000, typeBreakdown: { "Direct Equity": 100000 } }, today), input);
});

test("all canonical classes, Alternatives categories, negative bank balances, zeros and native FX totals stay separate", () => {
  const types = {
    "Direct Equity": 2596, "Equity ETFs": 45, "Mutual Funds": 2229, "Debt Funds": 1005,
    "Short Term Funds": 543, "Fixed Income": 451, "Private Equity": 579, "Real Estate": 10434,
    "Insurance Investments": 7, "Private Investments": 1508,
    "Alternatives — Debentures": 340, "Alternatives — Jewellery": 59, "Alternatives — Invits": 269,
    "Alternatives — Commodity": 63, "Alternatives — Other": 390,
    "Promoter Investments": 2025, IIFL: 2811, "Bank Cash": -10, LRS: 3286,
  };
  const totalValue = Object.values(types).reduce((sum, value) => sum + value, 0);
  const result = withDashboardBridgeClosing(sheet(), { totalValue, typeBreakdown: types, valuationComplete: true }, today);
  assert.equal(result.total.endValue, totalValue);
  assert.equal(result.classes.length, Object.keys(types).length);
  assert.equal(result.classes.find(row => row.assetClass === "Bank Cash")!.endValue, -10);
  assert.equal(result.classes.find(row => row.assetClass === "FOREIGN_STOCKS")!.endValue, 3286); // Already INR; no second conversion.
  const newClass = result.classes.find(row => row.assetClass === "Private Equity")!;
  assert.equal(newClass.startValue, null);
  assert.equal(newClass.change, null);
  assert.equal(result.total.complete, false);
});

test("scoped sources and later dashboard refreshes replace prior closing values without leaking other entities", () => {
  const scoped = withDashboardBridgeClosing(sheet(), { totalValue: 100, typeBreakdown: { "Direct Equity": 100 }, valuationComplete: true }, today);
  assert.equal(scoped.total.endValue, 100);
  assert.deepEqual(scoped.classes.map(row => row.endValue), [100, 0, 0]);
  const refreshed = withDashboardBridgeClosing(scoped, { totalValue: 120, typeBreakdown: { "Direct Equity": 120 }, valuationComplete: true }, today);
  assert.equal(refreshed.total.endValue, 120);
  assert.equal(refreshed.classes[0].endValue, 120);
  assert.equal(refreshed.total.startValue, sheet().total.startValue);
});

test("incomplete opening evidence stays unavailable; inconsistent dashboard sources never create a balancing row", () => {
  const input = sheet();
  input.classes[0] = { ...input.classes[0], ...boundary(null, 2370, false) };
  const result = withDashboardBridgeClosing(input, { totalValue: 2596, typeBreakdown: { "Direct Equity": 2596 }, valuationComplete: false }, today);
  assert.equal(result.total.endValue, 2596);
  assert.equal(result.classes[0].startValue, null);
  assert.equal(result.classes[0].change, null);
  assert.equal(result.classes[1].endValue, null);
  assert.equal(result.total.complete, false);
  assert.equal(result.total.change, null);
  assert.equal(withDashboardBridgeClosing(input, { totalValue: 2596, typeBreakdown: { "Direct Equity": 1 } }, today), input);
  assert.equal(withDashboardBridgeClosing(input, { totalValue: 0, typeBreakdown: {} }, today), input);
});
