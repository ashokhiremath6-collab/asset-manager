import test from "node:test";
import assert from "node:assert/strict";
import { compareCurrentStockRows } from "../shared/stock-current-comparison";

const current = { id: "h", companyName: "Stock", entityId: "owner", currency: "INR", quantity: 10,
  currentValue: 100, valuation: { asOfDate: "2026-09-21" } };
const row = { currentHoldingId: "h", name: "Stock", entityId: "owner", currency: "INR",
  closingQuantity: 10, endValue: 100, endValuationDate: "2026-09-21", status: "ok" };
test("same-date matching requires exact source, owner, units, value and quote date", () => {
  assert.equal(compareCurrentStockRows([current], [row]).matched, 1);
  for (const change of [{entityId:"other"}, {currency:"USD"}, {currentHoldingId:"old"},
    {closingQuantity:9}, {endValue:101}, {endValuationDate:"2026-09-20"}, {status:"unavailable",endValue:null}]) {
    assert.ok(compareCurrentStockRows([current], [{...row,...change}]).differences.length > 0);
  }
});
test("exits are not current discrepancies; unexplained positive rows and missing marks are", () => {
  assert.equal(compareCurrentStockRows([], [{...row,closingQuantity:0,endValue:0}]).differences.length, 0);
  assert.equal(compareCurrentStockRows([], [row]).differences.length, 1);
  assert.equal(compareCurrentStockRows([{...current,currentValue:null}], [row]).matched, 0);
});
test("historical dates and filtered subsets cannot be mistaken for current full-scope parity", () => {
  const second = {...current,id:"second"};
  const other = {...row,currentHoldingId:"second"};
  assert.equal(compareCurrentStockRows([current,second], [row,other]).matched, 2);
  assert.equal(compareCurrentStockRows([current], [row,other]).differences.length, 1);
});