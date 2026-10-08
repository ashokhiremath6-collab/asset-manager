import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDirectEquityCompleteHistory,
  summarizeDirectEquityHistory,
  type CompleteHistorySecurity,
} from "./direct-equity-complete-history";

function position(id: string, cost: number, value: number, rate: number | null): CompleteHistorySecurity {
  return {
    entityId: "owner", entityName: "Owner", securityKey: `holding:${id}`, name: id, currency: "INR",
    xirrPct: rate, realizedGain: 0, unrealizedGain: value - cost, terminalValue: value,
    flowCount: 2, flows: [
      { date: "2025-01-01", amount: -cost, sourceTransactionIds: [`buy:${id}`] },
      { date: "2026-01-01", amount: value, sourceTransactionIds: [`terminal:${id}`] },
    ],
    quantityReconciliation: { ledgerQuantity: 1, currentQuantity: 1, difference: 0, status: "MATCHED" },
    reconciliation: { manualRows: 1, contractRows: 0, matchedContractRows: 0, excludedRows: 0,
      status: "MANUAL_ONLY", warnings: [] },
  };
}

test("covered XIRR combines eligible cash flows, not position percentages; excluded flows and marks contribute nothing", () => {
  const rows = [position("one", 1000, 1100, 10), position("two", 3000, 3600, 20),
    position("unavailable", 100000, 50000000, null)];
  const before = structuredClone(rows);
  const result = summarizeDirectEquityHistory(rows, null, "Consolidated");
  assert.ok(Math.abs(result.xirrPct! - 17.5) < 1e-8);
  assert.deepEqual(result.xirrCoverage, { includedPositionCount: 2, excludedPositionCount: 1, totalPositionCount: 3 });
  assert.equal(result.flows.reduce((sum, flow) => sum + flow.amount, 0), 700);
  assert.ok(result.flows.every(flow => flow.sourceTransactionIds.every(id => !id.includes("unavailable"))));
  assert.deepEqual(rows, before, "all original positions and histories remain unchanged");
  assert.deepEqual(result.securities, before, "excluded positions remain visible in the report");
  assert.equal(result.terminalValue, before.reduce((sum, row) => sum + row.terminalValue, 0),
    "the existing financial total is not rewritten as a covered-history balance");
});

test("no eligible history remains unavailable and never produces a fabricated zero return", () => {
  for (const rows of [[], [position("blocked", 100, 200, null)], [position("invalid-rate", 100, 200, NaN)]]) {
    const result = summarizeDirectEquityHistory(rows, null, "Consolidated");
    assert.equal(result.xirrPct, null);
    assert.deepEqual(result.flows, []);
    assert.equal(result.xirrCoverage.includedPositionCount, 0);
    assert.equal(result.xirrCoverage.excludedPositionCount, rows.length);
  }
});

test("fully covered history retains its combined rate and full coverage", () => {
  const result = summarizeDirectEquityHistory([position("one", 1000, 1100, 10)], "owner", "Owner");
  assert.ok(Math.abs(result.xirrPct! - 10) < 1e-8);
  assert.deepEqual(result.xirrCoverage, { includedPositionCount: 1, excludedPositionCount: 0, totalPositionCount: 1 });
});

test("valid fully exited history remains eligible alongside current positions", () => {
  const exited = position("exited", 1000, 1200, 20);
  exited.terminalValue = 0;
  exited.quantityReconciliation = { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" };
  exited.flows[1].sourceTransactionIds = ["sale:exited"];
  const result = summarizeDirectEquityHistory([position("open", 1000, 1100, 10), exited], null, "Consolidated");
  assert.ok(Math.abs(result.xirrPct! - 15) < 1e-8);
  assert.equal(result.xirrCoverage.includedPositionCount, 2);
  assert.ok(result.flows.some(flow => flow.sourceTransactionIds.includes("sale:exited")));
});

test("coverage remains isolated by owner and native currency in the real report builder", () => {
  const result = buildDirectEquityCompleteHistory({
    terminalDate: "2026-01-01",
    holdings: [
      { id: "inr", entityId: "one", currency: "INR", quantity: 1, currentValue: 1100 },
      { id: "usd", entityId: "one", currency: "USD", quantity: 1, currentValue: 150 },
    ],
    ledgerRows: [
      { id: "buy-inr", entityId: "one", currency: "INR", appliedHoldingId: "inr", action: "BUY",
        tradeDate: "2025-01-01", quantity: 1, amount: 1000 },
      { id: "buy-usd", entityId: "one", currency: "USD", appliedHoldingId: "usd", action: "BUY",
        tradeDate: "2025-01-01", quantity: 1, amount: 100 },
      { id: "orphan-sale", entityId: "two", currency: "INR", appliedHoldingId: "missing", action: "SELL",
        tradeDate: "2025-06-01", quantity: 1, amount: 900000 },
    ],
  });
  const inr = result.currencies.find(row => row.currency === "INR")!;
  const usd = result.currencies.find(row => row.currency === "USD")!;
  assert.ok(Math.abs(inr.consolidated.xirrPct! - 10) < 1e-8);
  assert.ok(Math.abs(usd.consolidated.xirrPct! - 50) < 1e-8);
  assert.equal(inr.consolidated.xirrCoverage.excludedPositionCount, 1);
  assert.equal(usd.consolidated.xirrCoverage.excludedPositionCount, 0);
  assert.equal(inr.entities.find(row => row.entityId === "two")!.xirrPct, null);
  assert.ok(inr.consolidated.flows.every(flow => !flow.sourceTransactionIds.includes("orphan-sale")));
});
