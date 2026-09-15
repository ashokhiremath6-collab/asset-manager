import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateStockHoldingPerformance, stockHoldingValuation } from "./stock-holding-performance";

const buy = {
  id: "buy", portfolioId: "book", entityId: "owner", appliedHoldingId: "holding",
  currency: "GBP", action: "BUY", tradeDate: "2026-08-17", quantity: 10, amount: 1000,
};

const holding = {
  id: "holding", entityId: "owner", companyName: "Example listed stock",
  currency: "GBP", quantity: 10, purchaseValue: 1000, purchaseDate: "17-Aug-2026",
  currentValue: 1000,
};

test("accepted statement valuation is not replaced by an older market quote", () => {
  const olderQuote = stockHoldingValuation({
    holding: { ...holding, currentValue: 1200 },
    currency: "GBP",
    snapshotDate: "2026-08-25",
    quoteSymbol: "VOD.L",
    quote: { price: 130, currency: "GBP", observedAt: "2026-08-21T10:00:00.000Z" },
  });
  assert.equal(olderQuote.value, 1200);
  assert.equal(olderQuote.date, "2026-08-25");

  const result = calculateStockHoldingPerformance({
    holding,
    portfolioId: "book",
    transactions: [buy],
    allowIdentityMatch: false,
    currency: "GBP",
    snapshotDate: "2026-08-20",
    quoteSymbol: "VOD.L",
    quote: { price: 130, currency: "GBP", observedAt: "2026-08-21T10:00:00.000Z" },
    acceptedValuation: { value: 1250, asOfDate: "2026-08-25" },
    terminalValue: 1250,
  });
  assert.equal(result.terminalValue, 1250);
  assert.equal(result.asOfDate, "2026-08-25");
});

test("foreign quote dates use the provider market session timezone", () => {
  const valuation = stockHoldingValuation({
    holding,
    currency: "GBP",
    snapshotDate: "2026-08-20",
    quoteSymbol: "VOD.L",
    quote: { price: 130, currency: "GBP", observedAt: "2026-08-20T22:00:00.000Z" },
  });
  // 22:00 UTC is still August 20 in London, but August 21 in Kolkata.
  assert.equal(valuation.date, "2026-08-20");
});

test("an accepted undated manual valuation does not force a fresh quote", () => {
  const result = calculateStockHoldingPerformance({
    holding,
    portfolioId: "book",
    transactions: [buy],
    allowIdentityMatch: false,
    currency: "GBP",
    snapshotDate: "2026-08-20",
    quoteSymbol: "VOD.L",
    quote: { price: 130, currency: "GBP", observedAt: "2026-08-21T10:00:00.000Z" },
    acceptedValuation: { value: null, asOfDate: null },
    terminalValue: null,
  });
  assert.equal(result.terminalValue, null);
  assert.equal(result.asOfDate, null);
  assert.equal(result.calculatedXirr, null);
});