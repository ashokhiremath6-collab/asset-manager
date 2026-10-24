import test from "node:test";
import assert from "node:assert/strict";
import { loadDatedStockCurrentValues } from "./dated-stock-current-values";
import { datedStockFallbackValue } from "./dated-stock-fallback-value";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";

const today = "2026-10-24";
const holdings = [20100, 7533, 8300].map((quantity, index) => ({
  id: `allotment-${index}`, entityId: `owner-${index}`, portfolioId: "stocks",
  isin: "INE2WKE01011", ticker: "POWER.NS", companyName: "Triveni Power",
  quantity, currency: "INR", currentValue: null, snapshotDate: "2026-10-21",
}));
const securityFor = (holding: typeof holdings[number]) => ({
  securityKey: `holding:${holding.id}`, entityId: holding.entityId, currency: holding.currency,
  workingHistory: { portfolioId: holding.portfolioId, isin: holding.isin },
}) as CompleteHistorySecurity;

test("shared current evidence enables the approved historical estimate for all three owners", async () => {
  const original = structuredClone(holdings);
  let reads = 0;
  const currentValues = await loadDatedStockCurrentValues({
    holdings, today, resolveSymbol: holding => holding.ticker,
    getQuotes: async symbols => {
      reads++;
      assert.deepEqual(symbols, ["POWER.NS"]);
      return { "POWER.NS": { price: 500, currency: "INR", observedAt: "2026-10-23T12:00:00Z",
        priceBasis: "completed-close" as const } };
    },
  });
  for (const holding of holdings) {
    const input = { security: securityFor(holding), quantity: 10, date: "2026-09-30", today, current: holdings };
    assert.equal(datedStockFallbackValue(input), null);
    assert.deepEqual(datedStockFallbackValue({ ...input, currentValues }), {
      marketValue: 5000, priceDate: "2026-10-23", source: "approved_current_stock_estimate",
    });
    assert.equal(currentValues.get(holding.id)?.marketValue, holding.quantity * 500);
  }
  assert.equal(reads, 1);
  assert.deepEqual(holdings, original);
});

test("shared current marks do not grant historical estimates to unrelated stocks", async () => {
  const other = { ...holdings[0], isin: "INE000A01000" };
  const currentValues = await loadDatedStockCurrentValues({
    holdings: [other], today, resolveSymbol: () => "OTHER.NS",
    getQuotes: async () => ({ "OTHER.NS": { price: 500, currency: "INR",
      observedAt: "2026-10-23T12:00:00Z", priceBasis: "completed-close" as const } }),
  });
  assert.equal(datedStockFallbackValue({
    security: securityFor(other), quantity: 10, date: "2026-09-30", today,
    current: [other], currentValues,
  }), null);
});

test("missing quotes remain missing and unsupported holdings do not request prices", async () => {
  const result = await loadDatedStockCurrentValues({
    holdings: [{ ...holdings[0], workingHistoryIssue: "unresolved" }],
    today, resolveSymbol: () => { throw new Error("Must not price unresolved history"); },
    getQuotes: async () => { throw new Error("Must not request an empty symbol set"); },
  });
  assert.equal(result.get(holdings[0].id), null);
});
