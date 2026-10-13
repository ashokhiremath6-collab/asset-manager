import { test } from "node:test";
import assert from "node:assert/strict";
import { datedStockPerformance } from "./direct-stock-dated-performance";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { mapDirectStockDatedRows, directStockDatedGroupXirr } from "../client/src/lib/direct-stock-dated-view";
import { calculateXIRR } from "@shared/xirr";

const event = (id: string, action: string, date: string, quantity: number, amount: number) => ({ id, action, date, quantity, amount });
const events = [
  event("old", "BUY", "2024-01-01", 10, 100),
  event("exit", "SELL", "2025-01-01", 10, 150),
  event("buy", "BUY", "2026-01-01", 20, 200),
  event("partial", "SELL", "2026-06-01", 5, 75),
  event("dividend", "DIVIDEND", "2026-07-01", 0, 10),
  event("fee", "FEE", "2026-07-02", 0, 2),
  event("later", "BUY", "2026-09-01", 3, 60),
];
const input = { events, to: "2026-08-06", quantity: 15, value: 300, priceDate: "2026-08-06", issues: [] };
const rate = (flows: Array<[string, number]>) => calculateXIRR(flows.map(([date, amount]) => ({
  date: new Date(`${date}T00:00:00Z`), amount,
})))! * 100;

test("6 August uses dated remaining cost, realized/unrealized gains, income and separate lifetime/current-cycle returns", () => {
  const result = datedStockPerformance(input);
  assert.equal(result.purchaseValue, 150);
  assert.equal(result.avgCost, 10);
  assert.equal(result.realizedGain, 75);
  assert.equal(result.unrealizedGain, 150);
  assert.equal(result.gainPct, 100);
  assert.equal(result.totalGain, 233);
  assert.equal(result.currentCycleStartDate, "2026-01-01");
  assert.equal(result.xirrPct, rate([["2024-01-01", -100], ["2025-01-01", 150],
    ["2026-01-01", -200], ["2026-06-01", 75], ["2026-07-01", 10], ["2026-07-02", -2], ["2026-08-06", 300]]));
  assert.equal(result.currentHoldingsXirrPct, rate([["2026-01-01", -200], ["2026-06-01", 75],
    ["2026-07-01", 10], ["2026-07-02", -2], ["2026-08-06", 300]]));
  assert.notEqual(result.xirrPct, result.currentHoldingsXirrPct);
  assert.equal(result.xirrFlows!.some(f => f.sourceTransactionIds.includes("later")), false);
});

test("future purchases do not change earlier cost; the selected close includes same-date trades", () => {
  const before = datedStockPerformance({ ...input, to: "2026-05-01", priceDate: "2026-05-01", quantity: 20, value: 300 });
  assert.equal(before.purchaseValue, 200);
  assert.equal(before.realizedGain, 50);
  const after = datedStockPerformance({ ...input, to: "2026-09-01", priceDate: "2026-09-01", quantity: 18, value: 360 });
  assert.equal(after.purchaseValue, 210);
  assert.equal(after.avgCost, 210 / 18);
});

test("incomplete inception blocks metrics without substituting a saved aggregate purchase", async () => {
  const h = { id: "h", entityId: "a", portfolioId: "b", currency: "INR", companyName: "Test", quantity: 15,
    currentValue: 300, purchaseValue: 9999, purchaseDate: "2020-01-01" };
  const report = buildDirectEquityCompleteHistory({ holdings: [h], ledgerRows: [{
    id: "sale", appliedHoldingId: "h", entityId: "a", portfolioId: "b", currency: "INR",
    action: "SELL", tradeDate: "2026-09-01", quantity: 5, amount: 50,
  }], terminalDate: "2026-10-01", includeWorkingHistory: true });
  const r = await buildDatedStockHistory({ from: "2026-08-06", to: "2026-08-06", today: "2026-10-01",
    securities: report.currencies[0].securities,
    value: async (_s, q, date) => ({ marketValue: q * 20, priceDate: date, source: "historical_stock_close" }) });
  assert.equal(r.investments[0].closingQuantity, 20);
  assert.equal(r.investments[0].endValue, 400);
  assert.equal(r.investments[0].status, "ok");
  assert.equal(r.investments[0].performance.purchaseValue, null);
  assert.equal(r.investments[0].performance.xirrPct, null);
  assert.match(r.investments[0].performance.costReasons.join(" "), /missing inception/);
});

test("full exit retains realized/lifetime performance but no open cycle; no terminal zero is invented", () => {
  const r = datedStockPerformance({ ...input, events: events.slice(0, 2), to: "2025-02-01",
    quantity: 0, value: 0, priceDate: "2025-02-01" });
  assert.equal(r.purchaseValue, 0);
  assert.equal(r.realizedGain, 50);
  assert.ok(r.xirrPct! > 0);
  assert.equal(r.currentHoldingsXirrPct, null);
  assert.match(r.currentHoldingsXirrReason!, /exited/);
  assert.equal(r.xirrFlows!.length, 2);
});

test("same-day trading blocks unknown cost order and uncertain cycle, but allows reconciled lifetime flows", () => {
  const r = datedStockPerformance({ ...input, events: [
    event("initial", "BUY", "2026-01-01", 10, 100),
    event("sale", "SELL", "2026-02-01", 10, 200),
    event("entry", "BUY", "2026-02-01", 5, 150),
  ], quantity: 5, value: 200 });
  assert.equal(r.purchaseValue, null);
  assert.ok(r.xirrPct != null);
  assert.equal(r.currentHoldingsXirrPct, null);
  assert.match(r.costReasons.join(" "), /execution order/);
});

test("corporate actions, oversells and invalid amounts fail closed", () => {
  for (const bad of [
    event("merger", "MERGER_IN", "2026-02-01", 1, 0),
    event("split", "SPLIT", "2026-02-01", 10, 0),
    event("oversell", "SELL", "2026-02-01", 50, 500),
    event("invalid", "DIVIDEND", "2026-02-01", 0, NaN),
  ]) {
    const r = datedStockPerformance({ ...input, events: [event("buy", "BUY", "2026-01-01", 15, 150), bad] });
    assert.equal(r.purchaseValue, null);
    assert.equal(r.xirrPct, null);
    assert.ok(r.costReasons.length);
  }
});

test("cost survives missing prices, and flows after an earlier close never produce XIRR", () => {
  const noPrice = datedStockPerformance({ ...input, value: null, priceDate: null });
  assert.equal(noPrice.purchaseValue, 150);
  assert.equal(noPrice.realizedGain, 75);
  assert.equal(noPrice.unrealizedGain, null);
  assert.equal(noPrice.xirrPct, null);
  const stale = datedStockPerformance({ ...input, priceDate: "2026-06-15" });
  assert.equal(stale.purchaseValue, 150);
  assert.equal(stale.xirrPct, null);
  assert.match(stale.returnReasons.join(" "), /follow the available price/);
  const prior = datedStockPerformance({ ...input, priceDate: "2026-08-05" });
  assert.equal(prior.xirrFlows!.at(-1)!.date, "2026-08-05");
});

test("mapper uses only dated performance, and group returns combine cash flows rather than averaging rates", () => {
  const p = datedStockPerformance(input);
  const rows = mapDirectStockDatedRows([{
    key: "a", entityId: "a", currency: "INR", closingQuantity: 15, quantityStatus: "verified",
    endValue: 300, endValuationDate: input.to, performance: p,
    displayHolding: { companyName: "Test", purchaseDate: "2099-01-01", demergerAllotmentDate: "2026-07-28" },
  }], ["a"], false, "alphabetical");
  assert.equal(rows[0].purchaseValue, 150);
  assert.equal(rows[0].gainValue, 150);
  assert.equal(rows[0].irr, p.xirrPct);
  assert.equal(rows[0].purchaseDate, "2024-01-01");
  assert.equal(rows[0].demergerAllotmentDate, "2026-07-28");
  const second = { ...rows[0], id: "b", historicalPerformance: datedStockPerformance({
    ...input, events: [event("second", "BUY", "2026-01-01", 15, 200)],
  }) };
  const combined = directStockDatedGroupXirr([...rows, second])["all-holdings"];
  assert.equal(combined.value, rate([...p.xirrFlows!, ...second.historicalPerformance.xirrFlows!]
    .map(f => [f.date, f.amount])));
  assert.notEqual(combined.value, (p.xirrPct! + second.historicalPerformance.xirrPct!) / 2);
  assert.equal(directStockDatedGroupXirr([...rows, { ...second, currency: "USD" }])["all-holdings"].value, null);
  assert.equal(mapDirectStockDatedRows([{ entityId: "b", closingQuantity: 5 }], ["a"], false, "alphabetical").length, 0);
});

test("invalid excluded income evidence blocks returns only at or after its date", async () => {
  const report = buildDirectEquityCompleteHistory({ holdings: [{
    id: "h", entityId: "a", portfolioId: "b", currency: "INR", quantity: 15, currentValue: 300,
  }], ledgerRows: [
    { id: "buy", action: "BUY", tradeDate: "2026-01-01", amount: 150, quantity: 15, appliedHoldingId: "h",
      entityId: "a", portfolioId: "b", currency: "INR" },
    { id: "invalid-income", action: "DIVIDEND", tradeDate: "2026-09-01", amount: null, quantity: 0, appliedHoldingId: "h",
      entityId: "a", portfolioId: "b", currency: "INR" },
  ], terminalDate: "2026-10-01", includeWorkingHistory: true });
  for (const date of ["2026-08-06", "2026-09-01"]) {
    const r = await buildDatedStockHistory({ from: date, to: date, today: "2026-10-01", securities: report.currencies[0].securities,
      value: async (_s, q, d) => ({ marketValue: q * 20, priceDate: d, source: "historical_stock_close" }) });
    assert.equal(r.investments[0].performance.xirrPct == null, date === "2026-09-01");
  }
});