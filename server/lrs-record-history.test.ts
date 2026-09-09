import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEffectiveLrsHistoryToTerminal,
  deriveLrsDividendAmounts,
  deriveLrsHistoryAmount,
  lrsHistoryInputSchema,
  resolveLrsValuationQuantity,
} from "./lrs-record-history";

test("LRS terminal projection scales from the quantity represented by its valuation", () => {
  assert.equal(resolveLrsValuationQuantity({
    nativeCurrentValue: 47_527.5,
    nativeMarketPrice: 316.85,
    effectiveQuantity: 300,
  }), 150);
  assert.equal(resolveLrsValuationQuantity({
    nativeCurrentValue: 105_850,
    nativeMarketPrice: null,
    effectiveQuantity: 1,
  }), 1);

  const transactions = [
    { action: "BUY", tradeDate: "2020-09-11", quantity: 300 },
    { action: "SELL", tradeDate: "2026-08-06", quantity: 150 },
  ] as any;
  const alreadyPostSale = applyEffectiveLrsHistoryToTerminal(transactions, {
    quantity: 300,
    valuationQuantity: 150,
    currentValue: 47_527.5,
    valuationDate: "2026-08-31",
  });
  assert.equal(alreadyPostSale.quantity, 150);
  assert.equal(alreadyPostSale.currentValue, 47_527.5);

  const preSaleValuation = applyEffectiveLrsHistoryToTerminal(transactions, {
    quantity: 300,
    valuationQuantity: 300,
    currentValue: 95_055,
    valuationDate: "2026-08-31",
  });
  assert.equal(preSaleValuation.quantity, 150);
  assert.equal(preSaleValuation.currentValue, 47_527.5);
});

test("LRS record-only history validates monetary inputs", () => {
  const valid = lrsHistoryInputSchema.safeParse({
    action: "BUY", tradeDate: "2025-01-31", quantity: 2, price: 10,
    fees: 1, currency: "USD", notes: null,
  });
  assert.equal(valid.success, true);
  assert.equal(deriveLrsHistoryAmount({ action: "BUY", quantity: 2, price: 10, fees: 1 }), 21);
  assert.equal(deriveLrsHistoryAmount({ action: "SELL", quantity: 2, price: 10, fees: 1 }), 19);

  for (const input of [
    { action: "BUY", tradeDate: "2025-02-30", quantity: 1, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 0, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 1, price: -1, fees: 0, currency: "USD" },
    { action: "SELL", tradeDate: "2025-01-01", quantity: 1, price: 2, fees: 3, currency: "USD" },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});

test("LRS record-only history validates and derives dividends server-side", () => {
  const valid = lrsHistoryInputSchema.safeParse({
    action: "DIVIDEND", tradeDate: "2025-01-31", currency: "usd",
    grossAmount: 100, taxWithheld: 15, notes: "cash distribution",
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.taxWithheld, 15);
  }
  assert.deepEqual(deriveLrsDividendAmounts({ grossAmount: 0.30, taxWithheld: 0.10 }), {
    grossAmount: 0.30,
    taxWithheld: 0.10,
    netAmount: 0.20,
  });
  assert.equal(
    deriveLrsDividendAmounts({ grossAmount: 250.50, taxWithheld: 25.25 }).netAmount,
    225.25,
  );

  for (const input of [
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 0, taxWithheld: 0 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: -1 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 11 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: Infinity, taxWithheld: 0 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 0, amount: 999 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 0, quantity: 1 },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});