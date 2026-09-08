import assert from "node:assert/strict";
import test from "node:test";
import { resolveInvestmentCurrency } from "./investment-currency";

test("DBS native metadata is authoritative over converted INR holding currency", () => {
  assert.equal(resolveInvestmentCurrency({
    currency: "INR",
    rawRowJson: {
      sourceKind: "dbs-investment-statement",
      nativeCurrency: "usd",
      fxRateToInr: 85,
    },
  }, { currency: "INR" }), "USD");
});

test("investmentCurrency metadata is accepted before holding and portfolio currency", () => {
  assert.equal(resolveInvestmentCurrency({
    currency: "INR",
    raw: { investmentCurrency: "SGD" },
  }, { currency: "EUR" }), "SGD");
});

test("invalid metadata is skipped but unsupported values never become INR", () => {
  assert.equal(resolveInvestmentCurrency({
    currency: "USD",
    rawRowJson: { nativeCurrency: "DOLLARS" },
  }, { currency: "INR" }), "USD");
  assert.equal(resolveInvestmentCurrency({
    currency: "ZZZ",
    rawRowJson: { currency: "TOKENS" },
  }, { currency: "ALSO_INVALID" }), null);
});

test("converted DBS generic raw currency is not trusted without native evidence", () => {
  assert.equal(resolveInvestmentCurrency({
    currency: "INR",
    rawRowJson: {
      sourceKind: "dbs-investment-statement",
      currency: "USD",
      fxRateToInr: 85,
    },
  }), "INR");
});