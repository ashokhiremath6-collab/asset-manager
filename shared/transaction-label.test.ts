import { strict as assert } from "node:assert";
import { test } from "node:test";
import { transactionLabel } from "./transaction-label";

test("holding history names dividends and splits explicitly without changing sales", () => {
  for (const [action, expected] of [
    ["BUY", "Buy"], ["SELL", "Sale"],
    ["DIVIDEND", "Dividends"], ["SPLIT", "Splits"],
    ["INTEREST", "Interest / Coupon"], ["SWITCH_IN", "Switch in"],
    ["SUBSCRIPTION", "Subscription"], ["REDEMPTION", "Redemption"],
  ]) assert.equal(transactionLabel({ action }), expected);
});

test("market trades remain distinct from subscriptions and redemptions", () => {
  assert.equal(transactionLabel({ action: "BUY" }), "Buy");
  assert.equal(transactionLabel({ action: "SELL" }), "Sale");
  assert.equal(transactionLabel({ action: "SUBSCRIPTION" }), "Subscription");
  assert.equal(transactionLabel({ action: "REDEMPTION" }), "Redemption");
  assert.equal(transactionLabel({ action: "PURCHASE" }), "Buy");
  assert.equal(transactionLabel({ action: "SALE" }), "Sale");
  assert.equal(transactionLabel({ action: "SELL", reversalOfTransactionId: "original" }), "Sale (reversal)");
  assert.equal(transactionLabel({ action: "REDEMPTION", reversalOfTransactionId: "original" }), "Redemption (reversal)");
  assert.equal(transactionLabel({ action: "UNCLASSIFIED" }), "UNCLASSIFIED");
});

test("legacy fund-entry semantics do not turn market or ETF trades into subscriptions", () => {
  for (const assetType of ["mutual_fund", "short_term_fund", "debt_fund"]) {
    assert.equal(transactionLabel({ action: "BUY", assetType }), "Subscription");
    assert.equal(transactionLabel({ action: "SELL", assetType }), "Redemption");
    assert.equal(transactionLabel({ action: "SELL", assetType, contractNoteImportId: "broker-note" }), "Sale");
    assert.equal(transactionLabel({ action: "BUY", assetType, exchange: "NSE" }), "Buy");
  }
  for (const name of ["NIFTYBEES", "Liquid BeES", "SBI ETF Sensex"]) {
    assert.equal(transactionLabel({ action: "BUY", assetType: "mutual_fund", name }), "Buy");
    assert.equal(transactionLabel({ action: "SELL", assetType: "mutual_fund", name }), "Sale");
  }
  assert.equal(transactionLabel({ action: "SELL", assetType: "foreign_stock", name: "Bond" }), "Sale");
  assert.equal(transactionLabel({ action: "REDEMPTION", assetType: "foreign_stock", name: "Bond" }), "Redemption");
  assert.equal(transactionLabel({ action: "SUBSCRIPTION", assetType: "equity" }), "Subscription");
  assert.equal(transactionLabel({ action: "SELL", assetType: "unknown" }), "Sale");
});

test("reversals and unknown event types are not presented as ordinary sales", () => {
  assert.equal(transactionLabel({ action: "DIVIDEND", reversalOfTransactionId: "original" }), "Dividends (reversal)");
  assert.equal(transactionLabel({ action: "SPLIT", reversalOfTransactionId: "original" }), "Splits (reversal)");
  assert.equal(transactionLabel({ action: "NEW_EVENT" }), "NEW EVENT");
  assert.equal(transactionLabel({}), "Unknown transaction");
});