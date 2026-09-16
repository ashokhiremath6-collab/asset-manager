import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { stockXirrColumns } from "../client/src/lib/stock-xirr-columns";
import { calculateXIRR } from "@shared/xirr";

const trade = (id: string, date: string, action: string, quantity: number, amount: number) => ({
  id, tradeDate: date, action, quantity, amount, appliedHoldingId: "holding", portfolioId: "book", entityId: "owner", currency: "INR", name: "Example",
});
const holding = { id: "holding", portfolioId: "book", entityId: "owner", currency: "INR", companyName: "Example", quantity: 10, currentValue: 800, purchaseValue: 1000, terminalDate: "2026-09-16" };
const initial = [trade("old-buy", "2020-01-01", "BUY", 10, 100), trade("exit", "2022-01-01", "SELL", 10, 500)];
const recent = [trade("new-buy", "2026-01-01", "BUY", 12, 1200), trade("partial", "2026-03-01", "SELL", 2, 250), trade("income", "2026-06-01", "DIVIDEND", 0, 25)];
function report(rows = [...initial, ...recent], h = holding) {
  return buildDirectEquityCompleteHistory({ ledgerRows: rows, holdings: [h], terminalDate: "2026-09-16" });
}
test("current cycle excludes completed investment and includes partial sale, income and ending value", () => {
  const result = report();
  const position = result.currencies[0].securities[0];
  assert.equal(position.currentCycleStartDate, "2026-01-01");
  assert.deepEqual(position.currentCycleFlows?.map(f => f.amount), [-1200, 250, 25, 800]);
  assert.notEqual(position.currentHoldingsXirrPct, position.xirrPct);
  assert.ok(position.xirrPct! > 0);
  assert.ok(position.currentHoldingsXirrPct! < 0);
  const expected = calculateXIRR(position.currentCycleFlows!.map(f => ({ date: new Date(f.date), amount: f.amount })))! * 100;
  assert.equal(position.currentHoldingsXirrPct, expected);
});
test("never exited: overall and current cycle are equal", () => {
  const position = report(recent).currencies[0].securities[0];
  assert.equal(position.xirrPct, position.currentHoldingsXirrPct);
});
test("fully exited keeps overall XIRR but has no current cycle", () => {
  const position = report(initial, { ...holding, quantity: 0, currentValue: 0 }).currencies[0].securities[0];
  assert.ok(position.xirrPct != null);
  assert.equal(position.currentHoldingsXirrPct, null);
  assert.match(position.currentHoldingsXirrReason!, /Fully exited/);
});
test("missing quantity, invalid valuation and reversal fail closed", () => {
  for (const h of [{ ...holding, quantity: 11 }, { ...holding, terminalDate: "2025-01-01" }]) {
    assert.equal(report(undefined, h).currencies[0].securities[0].currentHoldingsXirrPct, null);
  }
  const reversed = { ...trade("reversal", "2026-01-01", "SELL", 12, 1200), reversalOfTransactionId: "new-buy" };
  assert.equal(report([...initial, ...recent, reversed]).currencies[0].securities[0].currentHoldingsXirrPct, null);
});
test("ambiguous same-day exit and reentry does not invent execution order", () => {
  const position = report([trade("a", "2020-01-01", "BUY", 10, 100), trade("b", "2026-01-01", "BUY", 10, 1000), trade("c", "2026-01-01", "SELL", 10, 1500)])
    .currencies[0].securities[0];
  assert.equal(position.currentHoldingsXirrPct, null);
  assert.match(position.currentHoldingsXirrReason!, /execution order/);
});
test("table totals combine flows, preserve unavailable, exclude closed cycles and never average percentages", () => {
  const result = report();
  const extra = { ...result.currencies[0].securities[0], securityKey: "holding:closed",
    quantityReconciliation: { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" as const },
    xirrPct: 999, currentHoldingsXirrPct: null,
    flows: [{ date: "2024-01-01", amount: -500, sourceTransactionIds: ["closed-buy"] }, { date: "2025-01-01", amount: 550, sourceTransactionIds: ["closed-sell"] }],
  };
  result.currencies[0].securities.push(extra);
  const view = stockXirrColumns(result, [holding], "alphabetical", true);
  const combined = calculateXIRR(result.currencies[0].securities.flatMap(s => s.flows.map(f => ({ date: new Date(f.date), amount: f.amount }))))! * 100;
  assert.equal(view.groups["all-holdings"].value, combined);
  assert.equal(view.groups["all-holdings"].currentHoldingsXirr, result.currencies[0].securities[0].currentHoldingsXirrPct);
  extra.xirrPct = null as any;
  assert.equal(stockXirrColumns(result, [holding], "alphabetical", true).groups["all-holdings"].value, null);
  assert.equal(stockXirrColumns(result, [{ ...holding, quantity: 5, totalQuantity: 10 }], "alphabetical", false).groups["all-holdings"].currentHoldingsXirr, null);
  assert.equal(stockXirrColumns(result, [{ ...holding, entityId: "other" }], "alphabetical", false).positions.values().next().value?.xirrPct, null);
});