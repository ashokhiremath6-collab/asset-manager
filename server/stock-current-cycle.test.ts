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

test("the All Holdings total uses the covered portfolio rate without changing current-cycle XIRR", () => {
  const result = report();
  const before = structuredClone(result);
  const original = stockXirrColumns(result, [holding], "alphabetical", true).groups["all-holdings"];
  const orphan = structuredClone(result.currencies[0].securities[0]);
  orphan.securityKey = "isin:UNKNOWN";
  orphan.xirrPct = null;
  orphan.terminalValue = 0;
  orphan.quantityReconciliation.currentQuantity = 0;
  result.currencies[0].securities.push(orphan);
  result.currencies[0].consolidated.xirrCoverage = {
    includedPositionCount: 1, excludedPositionCount: 1, totalPositionCount: 2,
  };
  const group = stockXirrColumns(result, [holding], "alphabetical", true).groups["all-holdings"];
  assert.equal(group.value, result.currencies[0].consolidated.xirrPct);
  assert.equal(group.status, "calculated");
  assert.equal(group.currentHoldingsXirr, original.currentHoldingsXirr);
  assert.equal(group.label, "Covered-history XIRR");
  assert.equal(group.partial, true);
  assert.equal(group.positionCount, 1);
  assert.equal(group.totalPositionCount, 2);
  assert.deepEqual(result.currencies[0].securities[0], before.currencies[0].securities[0]);
  const filtered = stockXirrColumns(result, [holding], "alphabetical", false).groups["all-holdings"];
  assert.equal(filtered.partial, undefined, "a filtered holdings view does not inherit whole-portfolio coverage");
});

test("the All Holdings total never substitutes an INR covered rate into a mixed-currency view", () => {
  const result = report();
  const usd = structuredClone(result.currencies[0]);
  usd.currency = "USD";
  usd.securities.forEach(row => { row.currency = "USD"; });
  result.currencies.push(usd);
  assert.equal(stockXirrColumns(result, [holding], "alphabetical", true).groups["all-holdings"].value, null);
});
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