import test from "node:test";
import assert from "node:assert/strict";
import { COMBINED_STOCK_GROUP, sliceStockGroup, stockGroupHistory } from "../client/src/lib/stock-group-view";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const holding = (id: string, cost: number, value: number, category = "Stocks 1", currency = "INR") => ({
  id, companyName: id, entityId: "owner", entityName: "Owner", portfolioId: "book",
  workingHistoryKey: id, currency, quantity: 10, purchaseValue: cost, currentValue: value,
  terminalDate: "2026-01-01", stockCategory: { id: category, name: category },
});
const history = (holdings: ReturnType<typeof holding>[]) => buildDirectEquityCompleteHistory({
  holdings, terminalDate: "2026-01-01",
  ledgerRows: holdings.map(h => ({
    id: `buy-${h.id}`, portfolioId: "book", entityId: h.entityId, appliedHoldingId: h.id,
    name: h.companyName, currency: h.currency, quantity: 10, action: "BUY",
    amount: h.purchaseValue, tradeDate: "2025-01-01",
  })),
});

test("combined selection sums split allocations once and excludes unrelated/unassigned holdings", () => {
  const full = holding("a", 100, 110);
  const split = { ...full, stockCategoryAllocations: [
    { id: "one", name: "Stocks 1", quantity: 4 },
    { id: "two", name: "Stocks 2", quantity: 3 },
    { id: "three", name: "Stocks 3", quantity: 3 },
  ] };
  assert.equal(sliceStockGroup(split, COMBINED_STOCK_GROUP)?.quantity, 10);
  assert.equal(sliceStockGroup(split, "one")?.currentValue, 44);
  assert.equal(sliceStockGroup(holding("other", 100, 110, "Other"), COMBINED_STOCK_GROUP), null);
  assert.equal(sliceStockGroup({ ...full, stockCategory: null }, COMBINED_STOCK_GROUP), null);
  assert.equal(sliceStockGroup(full, "all"), full);
});

test("combined selection includes Stocks India 1, 2 and 3 as well as their short names", () => {
  const names = ["Stocks India 1", "Stocks India 2", "Stocks India 3", "Stocks 1", "Stocks 2", "Stocks 3", "  STOCKS  INDIA  2  "];
  for (const name of names) {
    const selected = sliceStockGroup(holding(name, 100, 110, name), COMBINED_STOCK_GROUP);
    assert.equal(selected?.quantity, 10, name);
    assert.equal(selected?.currentValue, 110, name);
  }
  for (const name of ["Stocks India 4", "Stocks 12", "Stocks India 10", "Algorithm", "VH HDFC"]) {
    assert.equal(sliceStockGroup(holding(name, 100, 110, name), COMBINED_STOCK_GROUP), null, name);
  }
});

test("combined Stocks India view sums only the three selected strategies into one holding", () => {
  const full = holding("split", 100, 110);
  const split = { ...full, stockCategoryAllocations: [
    { id: "one", name: "Stocks India 1", quantity: 2 },
    { id: "two", name: "Stocks India 2", quantity: 3 },
    { id: "three", name: "Stocks India 3", quantity: 4 },
    { id: "other", name: "Algorithm", quantity: 1 },
  ] };
  const selected = sliceStockGroup(split, COMBINED_STOCK_GROUP)!;
  assert.equal(selected.quantity, 9);
  assert.equal(selected.purchaseValue, 90);
  assert.equal(selected.currentValue, 99);
  assert.deepEqual(selected.stockCategoryAllocations, split.stockCategoryAllocations,
    "retain complete allocation evidence for editing; only displayed quantities and values are sliced");
  assert.equal(split.quantity, 10, "the original holding is unchanged");
  assert.equal(sliceStockGroup(split, "two")?.quantity, 3, "individual filters remain unchanged");
});

test("combined XIRR uses dated amounts rather than averaging component returns", () => {
  const holdings = [holding("a", 100, 110), holding("b", 900, 1350, "Stocks 2")];
  const report = history(holdings);
  const combined = stockGroupHistory(report, holdings).currencies[0].consolidated.xirrPct!;
  assert.ok(Math.abs(combined - 46) < 0.001);
  assert.ok(Math.abs(stockGroupHistory(report, [holdings[0]]).currencies[0].consolidated.xirrPct! - 10) < 0.001);
  assert.equal(stockGroupHistory(report, [...holdings, holdings[0]]).currencies[0].consolidated.xirrPct, combined);
});

test("partial allocations stay unavailable but combining the full allocation permits XIRR", () => {
  const h = holding("a", 100, 110);
  const split = { ...h, stockCategoryAllocations: [
    { id: "one", name: "Stocks 1", quantity: 4 }, { id: "two", name: "Stocks 2", quantity: 6 },
  ] };
  const report = history([h]);
  const partial = stockGroupHistory(report, [sliceStockGroup(split, "one")!]);
  assert.equal(partial.currencies[0].consolidated.xirrPct, null);
  assert.match(partial.currencies[0].securities[0].reconciliation.warnings[0], /Allocation-specific/);
  assert.ok(stockGroupHistory(report, [sliceStockGroup(split, COMBINED_STOCK_GROUP)!]).currencies[0].consolidated.xirrPct != null);
});

test("missing history, wrong owner, stale valuation and incomplete history fail closed", () => {
  const h = holding("a", 100, 110);
  const report = history([h]);
  for (const altered of [{ ...h, id: "missing" }, { ...h, entityId: "other" }, { ...h, currentValue: 120 }]) {
    assert.equal(stockGroupHistory(report, [altered]).currencies[0].consolidated.xirrPct, null);
  }
  report.currencies[0].securities[0].xirrPct = null;
  assert.equal(stockGroupHistory(report, [h]).currencies[0].consolidated.xirrPct, null);
});

test("currencies remain separate and an empty selection has no invented return", () => {
  const holdings = [holding("a", 100, 110), holding("b", 100, 150, "Stocks 3", "USD")];
  const report = history(holdings);
  assert.deepEqual(stockGroupHistory(report, holdings).currencies.map(c => c.currency), ["INR", "USD"]);
  assert.deepEqual(stockGroupHistory(report, []).currencies, []);
});