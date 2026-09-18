import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateStockHoldingPerformance } from "./stock-holding-performance";
const buy = { id: "buy", portfolioId: "book", entityId: "owner", appliedHoldingId: "holding",
  currency: "INR", action: "BUY", tradeDate: "2026-08-17", quantity: 66, amount: 199694.88 };
const options = {
  holding: { id: "holding", entityId: "owner", companyName: "Example listed stock",
    currency: "INR", quantity: 66, purchaseValue: 199694.88, purchaseDate: "17-Aug-2026", currentValue: 199694.875 },
  portfolioId: "book", transactions: [buy], allowIdentityMatch: false,
  currency: "INR", snapshotDate: "2026-08-20",
  quote: { price: 3104.7, currency: "INR", observedAt: "2026-09-11T10:00:00.000Z" },
};
test("listed stocks use the quote value AND quote date rather than the cost-valued snapshot", () => {
  const result = calculateStockHoldingPerformance(options);
  assert.equal(result.terminalValue, 204910.2);
  assert.equal(result.asOfDate, "2026-09-11");
  const expected = ((204910.2 / 199694.88) ** (365 / 25) - 1) * 100;
  assert.ok(Math.abs(result.calculatedXirr! - expected) < 1e-5);
  assert.ok(result.calculatedXirr! > 0);
  assert.equal(result.includedFlowCount, 2);
});
test("no quote uses dated stored value; an undated quote cannot be assigned today's date", () => {
  assert.equal(calculateStockHoldingPerformance({ ...options, quote: undefined }).asOfDate, "2026-08-20");
  const undated = calculateStockHoldingPerformance({ ...options, quote: { price: 3104.7, currency: "INR" } });
  assert.equal(undated.terminalValue, 204910.2);
  assert.equal(undated.calculatedXirr, null);
  assert.equal(undated.asOfDate, null);
  assert.equal(calculateStockHoldingPerformance({ ...options, quote: { ...options.quote, currency: "USD" } }).terminalValue, 199694.875);
});
test("saved purchase basis and corrected/deleted ledger versions recompute without mixing owners", () => {
  const baseline = calculateStockHoldingPerformance({ ...options, transactions: [] });
  assert.equal(baseline.calculatedXirr, calculateStockHoldingPerformance(options).calculatedXirr);
  const corrected = { ...buy, id: "new", amount: 190000, correctionOfTransactionId: "buy" };
  const updated = calculateStockHoldingPerformance({ ...options, transactions: [buy, corrected] });
  assert.ok(updated.calculatedXirr! > baseline.calculatedXirr!);
  assert.equal(calculateStockHoldingPerformance({ ...options,
    transactions: [buy, { ...buy, id: "reverse", reversalOfTransactionId: "buy" }] }).calculatedXirr, baseline.calculatedXirr);
  const conflicting = calculateStockHoldingPerformance({ ...options,
    transactions: [buy, { ...buy, id: "foreign", entityId: "someone-else" }] });
  assert.equal(conflicting.calculatedXirr, null);
  assert.match(conflicting.unavailableReason!, /portfolio or owner/);
  assert.equal(conflicting.calculationStatus, "unavailable");
  // An unrelated position is ignored; a contradictory explicit link is not.
  assert.equal(calculateStockHoldingPerformance({ ...options,
    transactions: [buy, { ...buy, id: "foreign", entityId: "someone-else", appliedHoldingId: "other-holding" }] }).calculatedXirr, baseline.calculatedXirr);
});
test("invalid ledger values stay unavailable; later dividends are excluded until a dated valuation covers them", () => {
  assert.equal(calculateStockHoldingPerformance({ ...options, transactions: [{ ...buy, quantity: 33 }] }).calculatedXirr, null);
  assert.equal(calculateStockHoldingPerformance({ ...options, transactions: [{ ...buy, currency: "USD" }] }).calculatedXirr, null);
  const after = calculateStockHoldingPerformance({ ...options, transactions: [buy, {
    ...buy, id: "dividend", action: "DIVIDEND", quantity: 0, amount: 500, tradeDate: "2026-09-12",
  }] });
  assert.equal(after.afterValuationFlowCount, 1);
  assert.equal(after.calculatedXirr, calculateStockHoldingPerformance(options).calculatedXirr);
});