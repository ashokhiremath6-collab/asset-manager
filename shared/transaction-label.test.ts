import { strict as assert } from "node:assert";
import { test } from "node:test";
import { transactionLabel } from "./transaction-label";

test("holding history names dividends and splits explicitly without changing sales", () => {
  for (const [action, expected] of [
    ["BUY", "Purchase"], ["SELL", "Redemption / Sale"],
    ["DIVIDEND", "Dividends"], ["SPLIT", "Splits"],
    ["INTEREST", "Interest / Coupon"], ["SWITCH_IN", "Switch in"],
    ["SUBSCRIPTION", "Subscription"], ["REDEMPTION", "Redemption"],
  ]) assert.equal(transactionLabel({ action }), expected);
});

test("reversals and unknown event types are not presented as ordinary sales", () => {
  assert.equal(transactionLabel({ action: "DIVIDEND", reversalOfTransactionId: "original" }), "Dividends (reversal)");
  assert.equal(transactionLabel({ action: "SPLIT", reversalOfTransactionId: "original" }), "Splits (reversal)");
  assert.equal(transactionLabel({ action: "NEW_EVENT" }), "NEW EVENT");
  assert.equal(transactionLabel({}), "Unknown transaction");
});