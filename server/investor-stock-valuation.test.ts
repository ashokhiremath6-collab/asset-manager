import test from "node:test";
import assert from "node:assert/strict";
import { valueInvestorStocks } from "./investor-stock-valuation";
import { investorPosition } from "./investor-portfolio";

const now = new Date("2026-11-18T05:00:00Z");
const portfolio = { type: "DIRECT_EQUITY", currency: "INR", market: "India" };
const holding = { id: "own", companyName: "Owned stock", currency: "INR", quantity: 550,
  purchaseValue: 161084, currentValue: 161084 };
const quote = { price: 350, currency: "INR", observedAt: "2026-11-17", priceBasis: "completed-close" as const };

test("restricted stocks use dated market value, retain cost and serialize nonzero gain", async () => {
  const [result] = await valueInvestorStocks([holding], portfolio, "2026-11-03", {
    resolveSymbol: () => "OWN.NS",
    getQuotes: async symbols => { assert.deepEqual(symbols, ["OWN.NS"]); return { "OWN.NS": quote }; },
  }, now);
  const row = investorPosition("Direct Stocks", result, {
    name: result.companyName, purchaseValue: result.purchaseValue as number,
    currentValue: result.currentValue as number, valuationDate: result.valuation.asOfDate,
  });
  assert.equal(row.currentValue, 192500);
  assert.equal(row.purchaseValue, 161084);
  assert.equal(row.currentValue! - row.purchaseValue!, 31416);
  assert.equal(row.valuationDate, "2026-11-17");
  assert.equal(holding.currentValue, 161084, "No mutation of saved evidence");
});

test("manual corrections, missing quotes and older quotes preserve recorded values", async () => {
  for (const mode of ["manual", "missing", "older"] as const) {
    const row = mode === "manual" ? { ...holding, correction: { correctedFields: ["currentValue"] } } : holding;
    const [result] = await valueInvestorStocks([row], portfolio, "2026-11-03", {
      resolveSymbol: () => "OWN.NS",
      getQuotes: async () => mode === "missing" ? {} : { "OWN.NS": { ...quote, observedAt: mode === "older" ? "2026-11-02" : quote.observedAt } },
    }, now);
    assert.equal(result.currentValue, 161084, mode);
    assert.equal(result.purchaseValue, 161084, mode);
    assert.equal(result.valuation.asOfDate, "2026-11-03", mode);
  }
});
