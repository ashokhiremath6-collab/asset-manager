import assert from "node:assert/strict";
import test from "node:test";
import {
  destinationUnits,
  fundUnitDelta,
  isExternalFundFlow,
  normalizeFundTransactionAction,
  oppositeFundAction,
  switchLinkState,
} from "./fund-transaction-domain";

test("all five user-facing fund transaction types normalize compatibly", () => {
  assert.deepEqual(
    ["Subscription", "Redemption", "Switch In", "Switch Out", "Dividend Received"]
      .map(normalizeFundTransactionAction),
    ["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT", "DIVIDEND"],
  );
});

test("dividends are unit-neutral and switches are not external flows", () => {
  assert.equal(fundUnitDelta("DIVIDEND", 250), 0);
  assert.equal(isExternalFundFlow("DIVIDEND"), false);
  assert.equal(isExternalFundFlow("SWITCH_IN"), false);
  assert.equal(isExternalFundFlow("BUY"), true);
});

test("linked switch conversion conserves transferred value", () => {
  const units = destinationUnits(5, 20, 25);
  assert.equal(units, 4);
  assert.equal(units * 25, 5 * 20);
  assert.equal(switchLinkState("SWITCH_OUT", "pair-1"), "LINKED");
  assert.equal(switchLinkState("SWITCH_IN", null), "UNLINKED");
});

test("audited reversals use exact opposite unit effects", () => {
  for (const action of ["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT"] as const) {
    assert.equal(fundUnitDelta(action, 7) + fundUnitDelta(oppositeFundAction(action), 7), 0);
  }
});