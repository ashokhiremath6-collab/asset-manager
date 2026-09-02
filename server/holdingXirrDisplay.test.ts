import assert from "node:assert/strict";
import test from "node:test";
import { selectHoldingXirr } from "../client/src/lib/holding-xirr-display";

test("live-priced statement row never displays a one-date estimated XIRR", () => {
  assert.equal(selectHoldingXirr(true, null, 788.82), null);
});

test("live-priced row may display a server-provided cash-flow XIRR", () => {
  assert.equal(selectHoldingXirr(true, 12.5, 99), 12.5);
});

test("statement-priced row retains stored XIRR or its legacy estimate", () => {
  assert.equal(selectHoldingXirr(false, 8.25, 9), 8.25);
  assert.equal(selectHoldingXirr(false, null, 9), 9);
});