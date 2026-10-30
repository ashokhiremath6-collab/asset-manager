import assert from "node:assert/strict";
import test from "node:test";
import { pmsSetupRows } from "./pms-setup";

const portfolio = { id: "new", name: "Example PMS", entityId: "owner", currency: "INR" };

test("a saved name-and-owner registration is visible without invented financial evidence", () => {
  const rows = pmsSetupRows([portfolio], new Map(), { owner: "Example owner" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "new");
  assert.equal(rows[0].entityName, "Example owner");
  assert.equal(rows[0].setupRequired, true);
  for (const field of ["latestValue", "investedValue", "gainValue", "gainPct", "irr", "asOfDate"] as const) {
    assert.equal(rows[0][field], null, field);
  }
  assert.deepEqual(rows[0].xirrCashFlows, []);
});

test("a valued or exited fund is never resurrected as an empty registration", () => {
  for (const snapshot of [{ holdings: [{ currentValue: 100 }] }, { holdings: [], totalValue: 0 }]) {
    assert.deepEqual(pmsSetupRows([portfolio], new Map([["new", [snapshot]]]), {}), []);
  }
});

test("an older empty duplicate is suppressed when its identity group has statement history", () => {
  const successor = { ...portfolio, id: "valued" };
  assert.deepEqual(pmsSetupRows([portfolio, successor], new Map([["valued", [{}]]]), {}), []);
  assert.equal(pmsSetupRows([portfolio, successor], new Map(), {}).length, 1);
});

test("same fund for another owner stays separate and uses that owner's name", () => {
  const second = { ...portfolio, id: "second", entityId: "second-owner" };
  const rows = pmsSetupRows([portfolio, second], new Map([["new", [{}]]]), { "second-owner": "Other owner" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "second");
  assert.equal(rows[0].entityName, "Other owner");
});

test("currency identity is preserved and unassigned ownership is not guessed", () => {
  const rows = pmsSetupRows([portfolio, { ...portfolio, id: "usd", currency: "USD", entityId: null }], new Map(), {});
  assert.equal(rows.length, 2);
  assert.equal(rows[1].currency, "USD");
  assert.equal(rows[1].entityId, null);
  assert.equal(rows[1].entityName, null);
});
