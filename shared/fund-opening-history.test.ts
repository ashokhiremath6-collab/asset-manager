import { test } from "node:test";
import assert from "node:assert/strict";
import { isFundOpeningEvidence, projectFundHistoryBalances } from "./fund-opening-history";
import { transactionLabel } from "./transaction-label";

const opening = { id: "saved-opening", action: "OPENING_UNITS", tradeDate: "2026-04-19",
  quantity: 100, evidenceJson: { kind: "FUND_OPENING_UNITS", reference: "AMC folio statement 123" } };
const purchase = { id: "imported-purchase", action: "BUY", tradeDate: "2026-04-20",
  quantity: 10 };
const redemption = { id: "imported-redemption", action: "SELL", tradeDate: "2026-05-20",
  quantity: 4 };

test("reopening partial fund history projects the persisted opening without inventing a purchase", () => {
  // Same shape as saved trade_transactions: the opening has no amount or NAV.
  const view = projectFundHistoryBalances([redemption, opening, purchase], 106);
  assert.equal(view.balanceIssue, null);
  assert.equal(view.hasOpening, true);
  assert.deepEqual([...view.balances], [
    ["saved-opening", 100], ["imported-purchase", 110], ["imported-redemption", 106],
  ]);
  assert.equal(isFundOpeningEvidence(opening), true);
  assert.equal(transactionLabel(opening), "Dated opening units (not a purchase)");
  assert.equal((opening as { amount?: number }).amount, undefined);
});

test("a forged, repeated or late opening cannot silently reset fund balances", () => {
  const noOpening = projectFundHistoryBalances([redemption], 0);
  assert.match(noOpening.balanceIssue!, /No recorded purchase/);
  assert.match(projectFundHistoryBalances([purchase, { ...opening, tradeDate: "2026-04-21" }, redemption], 106).balanceIssue!, /invalid.*sequence/);
  assert.match(projectFundHistoryBalances([opening, { ...opening, id: "duplicate" }], 100).balanceIssue!, /invalid.*sequence/);
  assert.match(projectFundHistoryBalances([{ ...opening, evidenceJson: null }, redemption], 96).balanceIssue!, /invalid date, type/);
});