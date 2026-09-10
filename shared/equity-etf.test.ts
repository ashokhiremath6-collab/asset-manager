import assert from "node:assert/strict";
import test from "node:test";
import { isEquityEtfHolding } from "./equity-etf";

test("recognizes Nifty BeES spelling variants and other explicit equity ETFs", () => {
  for (const companyName of ["Nippon India ETF Nifty BEES", "NIFTYBEES", "Nifty 50 BeES", "Nippon India ETF Bank BeES", "SBI ETF Sensex", "ICICI Prudential Nifty 50 ETF"]) {
    assert.equal(isEquityEtfHolding({ companyName }), true, companyName);
  }
});

test("does not turn conventional index funds, stocks, FoFs, or non-equity ETFs into equity ETFs", () => {
  for (const companyName of ["UTI Nifty 200 Momentum 30 Index Fund-Direct Plan-Growth", "HDFC Flexi Cap Fund", "Nifty Ltd", "Nippon India ETF Liquid BeES", "LIQUIDBEES", "Gold BeES", "Nippon India Silver ETF", "Nifty 1D Rate Liquid ETF", "Nifty 10 Year Gilt ETF", "Bharat Bond ETF", "Nifty ETF Fund of Funds", "Unknown ETF", ""]) {
    assert.equal(isEquityEtfHolding({ companyName }), false, companyName);
  }
});