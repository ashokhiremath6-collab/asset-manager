import assert from "node:assert/strict";
import test from "node:test";
import { quoteProtectedCorrectionFields } from "./holding-corrections";
import { isLiveQuoteEligibleHolding } from "./live-quote-symbol";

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
