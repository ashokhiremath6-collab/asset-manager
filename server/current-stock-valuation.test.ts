import assert from "node:assert/strict";
import test from "node:test";
import { projectCurrentStockValuation } from "./current-stock-valuation";

const now = new Date("2026-10-22T14:00:00Z");
const portfolio = { currency: "INR", type: "DIRECT_EQUITY" };
const identityFx = {
  status: "available" as const, currency: "INR", rateToInr: 1,
  requestedDate: "2026-10-22", date: "2026-10-22", source: "identity",
};
const close = { price: 50, currency: "INR", observedAt: "2026-10-21T03:45:00Z",
  priceBasis: "completed-close" as const };

test("one projection retains independent lots, approved economics and dated values across refreshes", () => {
  const holdings = [
    Object.freeze({ id: "allotted", quantity: 100, purchaseValue: 4000, purchaseDate: "2024-01-01",
      currency: "INR", currentValue: 4500, rawRowJson: Object.freeze({ mergerEventId: "approved-event" }) }),
    Object.freeze({ id: "new-purchase", quantity: 20, purchaseValue: 1100, purchaseDate: "2026-10-20",
      currency: "INR", currentValue: null }),
  ];
  const original = JSON.stringify(holdings);
  const input = {
    holdings, portfolio, snapshotDate: "2026-10-21", snapshotValue: 4500, now,
    quoteForHolding: () => ({ symbol: "TEST.NS", quote: close }),
    fxForCurrency: () => identityFx,
  };
  const first = projectCurrentStockValuation(input);
  assert.equal(first.holdings.length, 2);
  assert.deepEqual(first.holdings.map(h => h.currentValue), [5000, 1000]);
  assert.equal(first.projection.totalValueInr, 6000);
  assert.equal(first.projection.residualValueInr, 0);
  assert.deepEqual(projectCurrentStockValuation(input), first);
  const updated = projectCurrentStockValuation({ ...input,
    quoteForHolding: () => ({ symbol: "TEST.NS", quote: { ...close, price: 60,
      observedAt: "2026-10-22T03:45:00Z" } }),
  });
  assert.equal(updated.projection.totalValueInr, 7200);
  assert.deepEqual(updated.holdings.map(h => [h.id, h.quantity, h.purchaseValue, h.purchaseDate]),
    holdings.map(h => [h.id, h.quantity, h.purchaseValue, h.purchaseDate]));
  assert.equal(JSON.stringify(holdings), original);
});

test("missing prices retain recorded evidence and never turn an unknown position into a complete zero", () => {
  const result = projectCurrentStockValuation({
    holdings: [
      { id: "recorded", currency: "INR", quantity: 10, currentValue: 900 },
      { id: "unknown", currency: "INR", quantity: 20, currentValue: null },
    ],
    portfolio, snapshotDate: "2026-10-20", now,
    quoteForHolding: () => ({}), fxForCurrency: () => identityFx,
  });
  assert.equal(result.holdings[0].currentValue, 900);
  assert.equal(result.holdings[0].valuation.asOfDate, "2026-10-20");
  assert.equal(result.holdings[1].currentValueInr, null);
  assert.equal(result.projection.knownValueInr, 900);
  assert.equal(result.projection.totalValueInr, null);
  assert.equal(result.projection.valuationComplete, false);
});

test("known statement residual remains separate and is not invented for partial owner views", () => {
  const input = {
    holdings: [{ id: "holding", currency: "INR", quantity: 10, currentValue: 400 }],
    portfolio, snapshotDate: "2026-10-21", snapshotValue: 450, now,
    quoteForHolding: () => ({ symbol: "TEST.NS", quote: close }),
    fxForCurrency: () => identityFx,
  };
  const complete = projectCurrentStockValuation(input);
  assert.equal(complete.projection.residualValueInr, 50);
  assert.equal(complete.projection.totalValueInr, 550);
  assert.equal(projectCurrentStockValuation({ ...input, partial: true }).projection.totalValueInr, 500);
});
