import test from "node:test";
import assert from "node:assert/strict";
import { dashboardActivityCash } from "@shared/dashboard-activity-cash";

test("activity interest, redemptions and sales are receipts; purchases are payments", () => {
  for (const action of ["SELL", "SWITCH_OUT", "DIVIDEND", "INTEREST", "REDEMPTION"])
    assert.equal(dashboardActivityCash({ action, amount: 100, charges: 2 }), 98);
  for (const action of ["BUY", "SWITCH_IN", "SUBSCRIPTION", "FEE"])
    assert.equal(dashboardActivityCash({ action, amount: 100, charges: 2 }), -102);
});
test("missing/invalid activity cash is unavailable, but explicit zero remains zero", () => {
  for (const amount of [null, undefined, NaN, Infinity, -1])
    assert.equal(dashboardActivityCash({ action: "BUY", amount }), null);
  assert.equal(dashboardActivityCash({ action: "BUY", amount: 0 }), -0);
  assert.equal(dashboardActivityCash({ action: "BUY", amount: 100, charges: NaN }), null);
  assert.equal(dashboardActivityCash({ action: "UNKNOWN", amount: 100 }), null);
});
test("actual settlement cash overrides rounded amounts and reversal negates it once", () => {
  assert.equal(dashboardActivityCash({ action: "SELL", amount: 100, charges: 2, signedCash: 97.75 }), 97.75);
  assert.equal(dashboardActivityCash({ action: "SELL", amount: 100, charges: 2, signedCash: 97.75,
    reversalOfTransactionId: "original" }), -97.75);
  assert.equal(dashboardActivityCash({ action: "BUY", amount: 100, charges: 2,
    reversalOfTransactionId: "original" }), 102);
});
