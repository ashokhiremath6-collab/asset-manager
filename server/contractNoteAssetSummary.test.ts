import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeContractNoteTrades, type SummaryTrade } from "../shared/contract-note-summary";
const fill = (changes: Partial<SummaryTrade> = {}): SummaryTrade => ({
  rowId: "1", name: "Example InvIT", isin: "INE000A01018", exchange: "NSE", series: "EQ",
  action: "BUY", quantity: 10, price: 100, charges: 1, netAmount: 1001, ...changes,
});
test("asset summary retains all fills and weights price by quantity, with separate buys and sells", () => {
  const trades = [fill(), fill({ rowId: "2", quantity: 30, price: 120, charges: 3, netAmount: 3603 }),
    fill({ rowId: "3", action: "SELL", quantity: 5, price: 130, netAmount: 649 })];
  const before = JSON.stringify(trades);
  const [buy, sell] = summarizeContractNoteTrades(trades);
  assert.equal(buy.quantity, 40);
  assert.equal(buy.averagePrice, 115);
  assert.equal(buy.grossAmount, 4600);
  assert.equal(buy.charges, 4);
  assert.equal(buy.netAmount, 4604);
  assert.deepEqual(buy.rowIds, ["1", "2"]);
  assert.equal(sell.quantity, 5);
  assert.equal(JSON.stringify(trades), before);
});
test("names, exchanges, series and incomplete identities cannot conflate assets", () => {
  assert.equal(summarizeContractNoteTrades([fill(), fill({ isin: "INE001A01018" }), fill({ exchange: "BSE" }), fill({ series: "BE" })]).length, 4);
  assert.equal(summarizeContractNoteTrades([fill({ isin: null, exchange: null }), fill({ isin: null, exchange: null })]).length, 2);
  assert.equal(summarizeContractNoteTrades([fill({ isin: null, symbol: "EXAMPLE" }), fill({ isin: null, symbol: "EXAMPLE" })]).length, 1);
});
test("unknown amounts stay unavailable, review flags stay visible, zero charges remain zero", () => {
  const [group] = summarizeContractNoteTrades([fill({ charges: null, needsReview: true }), fill({ netAmount: NaN })]);
  assert.equal(group.charges, null);
  assert.equal(group.netAmount, null);
  assert.equal(group.reviewCount, 1);
  assert.equal(summarizeContractNoteTrades([fill({ charges: 0 })])[0].charges, 0);
  assert.deepEqual(summarizeContractNoteTrades([]), []);
});