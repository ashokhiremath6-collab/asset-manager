import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { balancedRepair as f, balancedRepairPlan, rejectedBalancedSales } from "./approved-balanced-advantage-repair";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

export function balancedFixtureRows() {
  const base = { tenantId: f.tenantId, portfolioId: f.portfolioId, entityId: f.entityId,
    appliedHoldingId: f.holdingId, appliedSnapshotId: f.snapshotId,
    isin: f.isin, accountId: f.accountId, currency: "INR",
    name: "Synthetic balanced fund", entryMode: "HISTORY_ONLY",
    rawSourceText: "Synthetic original evidence", evidenceJson: { retained: true } };
  return [
    ...Array.from({ length: 40 }, (_, i) => ({ ...base, id: randomUUID(),
      action: i < 15 ? "BUY" : "SWITCH_IN",
      tradeDate: i < 15 ? "2026-04-20" : "2026-06-16",
      quantity: Math.fround(1620.215175), amount: Math.fround(899955), price: Math.fround(555),
      switchLinkState: i < 15 ? "NOT_APPLICABLE" : "UNLINKED" })),
    ...[209.279, 239.206].map(quantity => ({ ...base, id: randomUUID(),
      action: "SELL", tradeDate: "2026-06-15", quantity: Math.fround(quantity),
      amount: 125000, price: 555, switchLinkState: "NOT_APPLICABLE" })),
    ...rejectedBalancedSales.map(([id, tradeDate, quantity, amount]) => ({ ...base, id,
      action: "SELL", tradeDate, quantity: Math.fround(quantity), amount: Math.fround(amount),
      price: 555, switchLinkState: "NOT_APPLICABLE" })),
  ];
}

test("repair preserves originals, retires only approved sales and corrects 15 switch classifications", () => {
  const rows = balancedFixtureRows(), before = structuredClone(rows);
  const plan = balancedRepairPlan(rows, "synthetic-actor");
  assert.deepEqual(rows, before);
  assert.equal(plan.reversals.length, 19);
  assert.equal(plan.replacements.length, 15);
  const appended = [...plan.reversals, ...plan.replacements].map(r => ({ ...r, id: randomUUID() }));
  const active = selectCurrentLedgerVersions([...rows, ...appended]);
  assert.equal(active.length, 42);
  assert.equal(active.filter(r => r.action === "SWITCH_IN").length, 40);
  assert.equal(active.filter(r => r.action === "SELL").length, 2);
  assert.ok(active.every(r => r.tradeDate <= "2026-06-16"));
  for (const replacement of plan.replacements) {
    const old = rows.find(r => r.id === replacement.correctionOfTransactionId)!;
    assert.equal(replacement.quantity, old.quantity);
    assert.equal(replacement.amount, old.amount);
    assert.equal(replacement.rawSourceText, old.rawSourceText);
    assert.equal(replacement.switchLinkState, "UNLINKED");
    assert.equal(replacement.switchPairId, null);
  }
  assert.ok(Math.abs(plan.ledgerUnits - f.quantity) < 0.02);
});

test("changed redemption, workspace, holding, currency, extra history and broken units fail closed", () => {
  for (const change of [
    (r: any[]) => { r[42].amount = 1; },
    (r: any[]) => { r[42].tradeDate = "2026-07-16"; },
    (r: any[]) => { r[0].tenantId = randomUUID(); },
    (r: any[]) => { r[0].appliedHoldingId = randomUUID(); },
    (r: any[]) => { r[0].currency = "USD"; },
    (r: any[]) => { r.push({ ...r[0], id: randomUUID() }); },
    (r: any[]) => { r[0].quantity += 10; },
    (r: any[]) => { r[0].reversalOfTransactionId = randomUUID(); },
  ]) {
    const rows = balancedFixtureRows();
    change(rows);
    assert.throws(() => balancedRepairPlan(rows, "synthetic-actor"), /Nothing was changed/);
  }
});
