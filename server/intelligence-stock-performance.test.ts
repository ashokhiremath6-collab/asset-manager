import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateScopedStockPerformance, normalizeStockChart, recordedStockXirr, stockWindow, type ScopedStock, type StockChart } from "./intelligence-stock-performance";
import { listedStockSymbol, scopedStockRecords } from "./intelligence-stock-records";

const stock = (): ScopedStock => ({ name: "Example", account: "Stocks 2", owner: "Owner A", symbol: "EXAMPLE.NS", currency: "INR",
  anchors: [{ date: "2026-01-01", quantity: 10 }], trades: [
    { id: "buy", action: "BUY", tradeDate: "2024-01-01", quantity: 10, amount: 800, currency: "INR" },
  ] });
const chart = (): StockChart => ({ quotes: [
  { date: "2025-01-01", close: 100, adjusted: 95 }, { date: "2026-01-01", close: 120, adjusted: 120 },
], dividends: [], splits: [] });
const query = { target: "", months: 12, openingDate: null, endDate: null, personal: true, offset: 0 };
test("reconciled purchase history supports personal XIRR at public boundary prices", () => {
  const result = recordedStockXirr(stock(), chart(), "2025-01-01", "2026-01-01");
  assert.equal(result.status, "ok");
  assert.ok(Math.abs(result.xirr! - 20) < 0.1);
  assert.equal(result.openingUnits, 10);
  assert.equal(result.closingValue, 1200);
});
test("partial sales, additional purchases and charges use recorded cash flows", () => {
  const input = stock();
  input.trades.push({ action: "SELL", tradeDate: "2025-06-01", quantity: 4, amount: 500, charges: 5 });
  input.anchors[0].quantity = 6;
  const result = recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01");
  assert.equal(result.status, "ok");
  assert.equal(result.closingUnits, 6);
  assert.ok(result.xirr! > 20);
});
test("a recorded full exit can calculate from an earlier positive verified anchor", () => {
  const input = stock();
  input.anchors = [{ date: "2025-01-01", quantity: 10 }];
  input.trades.push({ action: "SELL", tradeDate: "2025-06-01", quantity: 10, amount: 1100 });
  const result = recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01");
  assert.equal(result.status, "ok");
  assert.equal(result.closingUnits, 0);
});
test("missing purchase history is not inferred from a purchase date or current units", () => {
  const input = stock();
  input.trades = [];
  assert.match(recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01").reason!, /purchase-date field/);
  input.trades = [{ action: "BUY", tradeDate: "2024-01-01", quantity: 5, amount: 500 }];
  assert.match(recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01").reason!, /do not reconcile/);
});
test("sale-only history and unanchored closed positions remain unavailable", () => {
  const input = stock();
  input.trades = [{ action: "SELL", tradeDate: "2025-06-01", quantity: 10, amount: 1100 }];
  assert.match(recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01").reason!, /exceed recorded purchases/);
  input.anchors = [];
  assert.match(recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01").reason!, /no saved quantity anchor/);
});
test("corporate actions prevent mixing adjusted prices with unadjusted investor quantities", () => {
  const data = chart(); data.splits = ["2025-06-01"];
  assert.match(recordedStockXirr(stock(), data, "2025-01-01", "2026-01-01").reason!, /Split\/bonus/);
});
test("known dividends cannot silently disappear from a personal return", () => {
  const data = chart(); data.dividends = ["2025-05-01"];
  assert.match(recordedStockXirr(stock(), data, "2025-01-01", "2026-01-01").reason!, /recorded payout/);
  const input = stock();
  input.trades.push({ action: "DIVIDEND", tradeDate: "2025-06-01", amount: 20, quantity: 0 });
  assert.equal(recordedStockXirr(input, data, "2025-01-01", "2026-01-01").status, "ok");
});
test("reversals remove both sides, not another phantom purchase", () => {
  const input = stock();
  input.trades.push({ id: "bad", action: "BUY", tradeDate: "2025-03-01", quantity: 5, amount: 500 },
    { id: "undo", reversalOfTransactionId: "bad", action: "SELL", tradeDate: "2025-03-01", quantity: 5, amount: -500 });
  assert.equal(recordedStockXirr(input, chart(), "2025-01-01", "2026-01-01").closingUnits, 10);
});
test("verified currency and exchange timezone are mandatory", () => {
  assert.throws(() => normalizeStockChart({ meta: { symbol: "EXAMPLE.NS", currency: "USD" } }, "EXAMPLE.NS", "INR"));
  assert.throws(() => normalizeStockChart({ meta: { symbol: "X.L", currency: "GBp", exchangeTimezoneName: "Europe/London" } }, "X.L", "GBP"));
});
test("exact venue and approved ISIN identity only; no company-name guesses", () => {
  assert.equal(listedStockSymbol({ companyName: "Reliance Industries" }, [], "INR").symbol, null);
  assert.equal(listedStockSymbol({ companyName: "Example", ticker: "EXAMPLE", exchange: "NSE" }, [], "INR").symbol, "EXAMPLE.NS");
  assert.equal(listedStockSymbol({ companyName: "Example", isin: "INE000000001" },
    [{ id: "s", normalizedIsin: "INE000000001", providerTicker: "EXAMPLE.NS", currency: "INR" }], "INR").symbol, "EXAMPLE.NS");
});
test("stock records isolate owners and include sold positions from the ledger", async () => {
  const positions = await scopedStockRecords([{ name: "Stocks 2", currency: "INR", portfolioIds: ["p"],
    snapshots: [{ id: "s", date: "2026-01-01" }] }], [
    { portfolioId: "p", entityId: "a", name: "Sold", ticker: "SOLD.NS", action: "SELL", tradeDate: "2025-06-01", quantity: 10, amount: 1000 },
    { portfolioId: "p", entityId: "b", name: "Secret sale", ticker: "SECRET.NS", action: "SELL", tradeDate: "2025-06-01" },
    { portfolioId: "other", entityId: "a", name: "Other account", ticker: "OTHER.NS", tradeDate: "2025-06-01" },
  ], [], async () => [
    { companyName: "Allowed", ticker: "ALLOWED.NS", entityId: "a", quantity: 10 },
    { companyName: "Secret holding", ticker: "SECRET.NS", entityId: "b", quantity: 100 },
  ], id => id === "a", () => "Owner A");
  assert.deepEqual(positions.map(p => p.name), ["Allowed", "Sold"]);
  assert.equal(positions[1].anchors.length, 0);
  assert.doesNotMatch(JSON.stringify(positions), /Secret|Other account/);
});
test("requested weekends use earlier trading closes and show separate adjusted return", async () => {
  const result = await calculateScopedStockPerformance([stock()], { ...query, personal: false,
    openingDate: "2025-01-04", endDate: "2026-01-04" }, "2026-01-04", async () => ({
      meta: { symbol: "EXAMPLE.NS", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
      quotes: [{ date: new Date("2025-01-03T10:00:00Z"), close: 100, adjclose: 95 },
        { date: new Date("2026-01-02T10:00:00Z"), close: 120, adjclose: 120 }],
    }));
  assert.ok("rows" in result);
  const row = result.rows![0];
  assert.equal(row.status, "ok");
  assert.equal(row.openingDate, "2025-01-03");
  assert.equal(row.closingDate, "2026-01-02");
  assert.ok(Math.abs(row.priceReturnPct! - 20) < 0.001);
  assert.ok(row.adjustedTotalReturnPct! > row.priceReturnPct!);
});
test("bad dates and wrong-provider-symbol responses fail explicitly", async () => {
  assert.throws(() => stockWindow({ ...query, endDate: "2026-02-31" }, "2026-09-13"));
  const result = await calculateScopedStockPerformance([stock()], query, "2026-01-01", async () => ({
    meta: { symbol: "WRONG", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
  }));
  assert.ok("rows" in result);
  assert.equal(result.rows![0].status, "unavailable");
});