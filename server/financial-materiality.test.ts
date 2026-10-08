import assert from "node:assert/strict";
import { test } from "node:test";
import { isImmaterialInrDifference, isImmaterialUnitDifference } from "@shared/financial-materiality";
import { projectFundHistoryBalances } from "@shared/fund-opening-history";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildHoldingLedgerCashFlows } from "./holding-xirr-cashflows";

test("strict rupee threshold: below 2000 only, including negative gaps; no guesses for currency or pricing", () => {
  for (const value of [0, 24.27, -24.27, 1999.99, -1999.99])
    assert.equal(isImmaterialInrDifference(value, "INR"), true);
  for (const value of [2000, -2000, 2000.01, NaN, Infinity])
    assert.equal(isImmaterialInrDifference(value, "INR"), false);
  assert.equal(isImmaterialInrDifference(1, "USD"), false);
  assert.equal(isImmaterialInrDifference(1, null), false);
  assert.equal(isImmaterialUnitDifference(40400.971, 40400, 34.778, "INR"), true);
  assert.equal(isImmaterialUnitDifference(40400.971, 40400, null, "INR"), false);
  assert.equal(isImmaterialUnitDifference(40400.971, 40400, 0, "INR"), false);
});

const input = {
  holding: { id: "fund", companyName: "Reviewed fund", quantity: 40400, currency: "INR" },
  portfolioId: "portfolio", allowIdentityMatch: false,
  transactions: [{ id: "purchase", appliedHoldingId: "fund", portfolioId: "portfolio",
    action: "BUY", name: "Reviewed fund", quantity: 40400.971, amount: 881459.94,
    tradeDate: "2022-11-21", currency: "INR" }],
  currentValue: 40400 * 34.778, valuationDate: "2026-10-07", statementDate: "2026-10-07",
};
test("Digital India-sized residual no longer blocks XIRR; preserves exact recorded flows and saved units", () => {
  const before = structuredClone(input);
  const result = calculateMfHoldingPerformance(input);
  assert.equal(result.calculationStatus, "ok");
  assert.ok(Number.isFinite(result.calculatedXirr));
  assert.equal(result.unavailableReason, null);
  assert.deepEqual(result.aggregateFlows, [
    { date: "2022-11-21", amount: -881459.94 },
    { date: "2026-10-07", amount: input.currentValue },
  ]);
  assert.deepEqual(input, before);
});
test("material gaps, missing acquisition, invalid cash and broken links remain unavailable", () => {
  const atBoundary = { ...input, holding: { ...input.holding, quantity: 100 },
    currentValue: 100000, transactions: [{ ...input.transactions[0], quantity: 102 }] };
  assert.notEqual(calculateMfHoldingPerformance(atBoundary).calculationStatus, "ok");
  assert.equal(calculateMfHoldingPerformance(atBoundary).calculatedXirr, null);
  assert.equal(calculateMfHoldingPerformance({ ...atBoundary, transactions: [
    { ...atBoundary.transactions[0], quantity: 101.999 },
  ] }).calculationStatus, "ok");
  for (const patch of [{ action: "SELL" }, { amount: NaN }, { appliedHoldingId: "deleted-holding" }]) {
    assert.notEqual(calculateMfHoldingPerformance({ ...input,
      transactions: [{ ...input.transactions[0], ...patch }] }).calculationStatus, "ok");
  }
});
test("history display and general ledger use the same threshold without altering ledger balances", () => {
  const trades = [{ id: "purchase", action: "BUY", tradeDate: "2022-11-21", quantity: 40400.971 }];
  const display = projectFundHistoryBalances(trades, 40400, null, { unitValue: 34.778, currency: "INR" });
  assert.equal(display.balanceIssue, null);
  assert.equal(display.balances.get("purchase"), 40400.971);
  assert.match(projectFundHistoryBalances(trades, 40400, null,
    { unitValue: 3000, currency: "INR" }).balanceIssue!, /saved holding/);
  assert.match(projectFundHistoryBalances(trades, 40400, null,
    { unitValue: 34.778, currency: "USD" }).balanceIssue!, /saved holding/);
  assert.ok(buildHoldingLedgerCashFlows({ ...input, terminalUnitValue: 34.778 }));
  assert.equal(buildHoldingLedgerCashFlows({ ...input, terminalUnitValue: 3000 }), null);
});
