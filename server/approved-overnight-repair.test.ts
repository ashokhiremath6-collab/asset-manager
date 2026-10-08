import assert from "node:assert/strict";
import { test } from "node:test";
import { approvedOvernightRows } from "./test-fixtures/approved-overnight-repair";
import { approvedOvernightPlan, overnightHistoryHash, overnightRepair as f } from "./approved-overnight-repair";

test("reviewed 51-row evidence produces exactly the approved 41-row replacement", () => {
  const rows = approvedOvernightRows();
  assert.equal(overnightHistoryHash(rows), f.historyHash);
  const plan = approvedOvernightPlan(rows);
  assert.equal(plan.length, 41);
  assert.equal(plan[0].amount, 36000024);
  assert.equal(plan[0].allocation, 35998200.09);
  assert.equal(plan[0].quantity, 8996.704);
  assert.equal(plan.slice(1).reduce((sum, r) => sum + r.amount, 0), 36000000);
  assert.ok(Math.abs(plan[0].quantity - plan.slice(1).reduce((sum, r) => sum + r.quantity, 0) - 38.759) < 1e-8);
  assert.ok(plan.slice(1).every(r => r.action === "SWITCH_OUT"));
  assert.equal(plan.find(r => r.original.id === "efd76fba-acfa-4e69-b387-19ba4ab635ab")?.tradeDate, "2026-05-26");
  assert.equal(plan.find(r => r.original.id === "272ba1a0-85e7-46e3-92c0-14325f86f1c4")?.tradeDate, "2026-05-28");
});
test("changed amounts, ownership, dates, references and additional history fail closed", () => {
  for (const [key, value] of [["amount", 123], ["entityId", "other"], ["tradeDate", "2026-04-16"],
    ["appliedHoldingId", "other"], ["switchPairId", "other"], ["isin", "other"]]) {
    const rows = approvedOvernightRows();
    rows[0][String(key)] = value;
    assert.throws(() => approvedOvernightPlan(rows), /history changed/);
  }
  const rows = approvedOvernightRows();
  assert.throws(() => approvedOvernightPlan([...rows, { ...rows[0], id: "new" }]), /history changed/);
  assert.throws(() => approvedOvernightPlan(rows.slice(1)), /history changed/);
});
