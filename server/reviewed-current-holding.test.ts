import test from "node:test";
import assert from "node:assert/strict";
import { projectReviewedCurrentHolding } from "./reviewed-current-holding";
import { astecIrbReview } from "./reviewed-closed-sg-history";
import { incompleteStockInrReasons, projectCurrentStockValuation } from "./current-stock-valuation";
import { isLiveQuoteEligibleHolding } from "./live-quote-symbol";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";

const source = {
  id: "a88cc33f-76ce-42f9-8088-109a886c9053",
  snapshotId: "snapshot-fixture",
  positionId: astecIrbReview.holdingIds[3],
  tenantId: astecIrbReview.tenantId,
  portfolioId: astecIrbReview.portfolioId,
  entityId: astecIrbReview.entityId,
  isin: astecIrbReview.isin, companyName: "IRB INVIT FUND", currency: "INR",
  quantity: 94949, purchaseValue: 5750158.94, currentValue: null,
};

test("cloned IRB history uses its approved exit, not a missing market price", () => {
  const effective = projectReviewedCurrentHolding(source);
  assert.equal(effective.quantity, 0);
  assert.equal(isRemovedStockHolding(effective), true);
  assert.equal(isLiveQuoteEligibleHolding(effective, "DIRECT_EQUITY"), false);
  const result = projectCurrentStockValuation({
    holdings: [effective], portfolio: { type: "DIRECT_EQUITY", currency: "INR" },
    partial: true, now: new Date("2026-10-24T17:00:00Z"),
    quoteForHolding: () => ({}), fxForCurrency: () => undefined,
  });
  assert.equal(result.projection.valuationComplete, true);
  assert.equal(result.projection.totalValueInr, 0);
  assert.deepEqual(incompleteStockInrReasons(result.holdings), []);
  assert.equal(source.quantity, 94949);
  assert.equal(source.currentValue, null);
  assert.deepEqual(projectReviewedCurrentHolding(effective), effective);
});

test("effective corrections cannot resurrect an already approved exited lineage", () => {
  const overlaid = { ...projectReviewedCurrentHolding(source), quantity: 94949,
    currentValue: 6000000 };
  const result = projectReviewedCurrentHolding(overlaid);
  assert.equal(result.quantity, 0);
  assert.equal(result.currentValue, 0);
});

test("another owner, book, tenant or fresh position is never closed by this review", () => {
  for (const fields of [
    { entityId: "other-owner" }, { portfolioId: "other-book" },
    { tenantId: "other-tenant" }, { isin: "OTHERISIN" },
    { id: "fresh-purchase", positionId: "fresh-lineage" },
  ]) {
    const other = { ...source, ...fields };
    assert.deepEqual(projectReviewedCurrentHolding(other), other);
  }
});

test("a genuinely missing value still makes the INR total incomplete", () => {
  const fresh = projectReviewedCurrentHolding({
    ...source, id: "fresh-purchase", positionId: "fresh-lineage",
  });
  const result = projectCurrentStockValuation({
    holdings: [fresh], portfolio: { type: "DIRECT_EQUITY", currency: "INR" },
    partial: true, now: new Date("2026-10-24T17:00:00Z"),
    quoteForHolding: () => ({}), fxForCurrency: () => undefined,
  });
  assert.equal(result.projection.valuationComplete, false);
  assert.equal(result.projection.totalValueInr, null);
  assert.deepEqual(incompleteStockInrReasons(result.holdings), [
    "IRB INVIT FUND: INR value unavailable — Verified daily market quote is unavailable",
  ]);
});
