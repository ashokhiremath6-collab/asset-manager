import assert from "node:assert/strict";
import test from "node:test";
import { quoteProtectedCorrectionFields } from "./holding-corrections";
import { isLiveQuoteEligibleHolding } from "./live-quote-symbol";
import { projectCurrentStockValuation } from "./current-stock-valuation";

test("saved demerger marks do not freeze quotes or discard explicit valuation protection", () => {
  const demerger = {
    reason: "Demerger: original shares retained; published acquisition-cost allocation applied.",
    afterValues: { purchaseValue: 500, marketPrice: 20, currentValue: 200,
      rawRowJson: { mergerEventId: "event" } },
  };
  const manual = { reason: "Reviewed valuation", afterValues: { marketPrice: 25 } };
  const eligible = (corrections: any[]) => isLiveQuoteEligibleHolding({
    quantity: 10, correction: {
      correctedFields: ["marketPrice", "currentValue"],
      quoteProtectedFields: quoteProtectedCorrectionFields(corrections),
    },
  }, "DIRECT_EQUITY");
  assert.equal(eligible([demerger]), true);
  assert.equal(eligible([manual, demerger]), false);
  assert.equal(eligible([demerger, manual]), false);
  assert.equal(eligible([{ ...demerger, afterValues: { marketPrice: 20 } }]), false);
});

test("reviewed history replacement keeps quotes live without unprotecting manual valuation edits", () => {
  const replacement = {
    reason: "Confirmed full-history and position replacement: Reviewed complete purchases",
    afterValues: { quantity: 8600, purchaseValue: 7090545.16, avgCost: 824.4819953488372,
      currentValue: 7230364, gainValue: 139818.84, gainPct: 1.9719 },
  };
  const holding = {
    id: "reviewed", companyName: "Antelopus Selan", isin: "INE818A01017", currency: "INR",
    ...replacement.afterValues, marketPrice: 840.74,
    correction: { quoteProtectedFields: quoteProtectedCorrectionFields([replacement]) },
  };
  assert.equal(isLiveQuoteEligibleHolding(holding, "DIRECT_EQUITY"), true);
  const result = projectCurrentStockValuation({
    holdings: [holding], portfolio: { type: "DIRECT_EQUITY", currency: "INR" },
    snapshotDate: "2026-10-21", now: new Date("2026-10-23T08:40:00Z"),
    quoteForHolding: () => ({ symbol: "ANTELOPUS.NS",
      quote: { price: 1005.7, currency: "INR", source: "yahoo",
        observedAt: "2026-10-22T03:45:00Z", priceBasis: "completed-close" } }),
    fxForCurrency: () => ({ status: "available", currency: "INR", rateToInr: 1,
      requestedDate: "2026-10-22", date: "2026-10-22", source: "identity" }),
  }).holdings[0];
  assert.equal(result.currentValue, 8649020);
  assert.equal(result.marketPrice, 1005.7);
  assert.equal(result.purchaseValue, 7090545.16);
  assert.equal(result.quantity, 8600);
  assert.equal(result.valuation.asOfDate, "2026-10-22");
  const manual = { reason: "Reviewed valuation", afterValues: { currentValue: 9000000 } };
  for (const corrections of [[manual, replacement], [replacement, manual]]) {
    assert.equal(isLiveQuoteEligibleHolding({ ...holding,
      correction: { quoteProtectedFields: quoteProtectedCorrectionFields(corrections) },
    }, "DIRECT_EQUITY"), false);
  }
  assert.ok(quoteProtectedCorrectionFields([{ ...replacement, reason: "Unrelated correction" }])
    .includes("currentValue"));
});
