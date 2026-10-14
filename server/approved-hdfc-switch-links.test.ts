import test, { after } from "node:test";
import assert from "node:assert/strict";
import { hdfcSwitchDestinations, hdfcSwitchLinkRepair as repair, isReviewedHdfcSwitchPair,
  planHdfcSwitchLinks, switchDestinationDate } from "./approved-hdfc-switch-links";
import { overnightRepair as source, overnightSwitches } from "./approved-overnight-repair";
import { balancedRepair as destination } from "./approved-balanced-advantage-repair";
import { buildDatedMfHistory } from "./mf-dated-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { applyHdfcSwitchLinks } from "./approved-hdfc-switch-link-routes";
import { pool } from "./db";

after(() => pool.end());

function fixture() {
  return hdfcSwitchDestinations.flatMap(([id, quantity, price, amount], i) => {
    const base = { tenantId: repair.tenantId, entityId: repair.entityId,
      accountId: source.accountId, currency: "INR", entryMode: "HISTORY_ONLY",
      switchLinkState: "UNLINKED", switchPairId: null };
    return [
      { ...base, id: `out-${i}`, action: "SWITCH_OUT", isin: source.isin,
        appliedHoldingId: repair.sourceHoldingId, portfolioId: null,
        tradeDate: overnightSwitches[i][0], quantity: overnightSwitches[i][1],
        price: overnightSwitches[i][2], amount: 900000,
        sourceReference: `${source.id}:${i + 1}`,
        rawIdentifiers: { repairId: source.id, installment: i + 1 } },
      { ...base, accountId: i < 15 ? null : source.accountId, id, action: "SWITCH_IN", isin: destination.isin,
        appliedHoldingId: destination.holdingId, portfolioId: destination.portfolioId,
        tradeDate: switchDestinationDate(i), quantity, price, amount,
        sourceReference: null, rawIdentifiers: null },
    ];
  });
}
function linked(originals: ReturnType<typeof fixture>) {
  return planHdfcSwitchLinks(originals).pairs.flatMap(p => [p.outgoing, p.incoming].map(r => ({
    ...r, id: `linked-${r.id}`, correctionOfTransactionId: r.id,
    sourceReference: repair.id, switchPairId: p.pairId, switchLinkState: "LINKED",
    evidenceJson: { approvedHdfcSwitchLink: {
      repairId: repair.id, installment: p.installment, outgoingId: p.outgoing.id,
    } },
  })));
}
test("all 40 reviewed links preserve economics and apply exactly once", () => {
  const originals = fixture(), before = structuredClone(originals);
  const plan = planHdfcSwitchLinks(originals);
  assert.equal(plan.pairs.length, 40);
  assert.equal(plan.applied, false);
  assert.ok(plan.difference > 1790 && plan.difference < 1810);
  const replacements = linked(originals);
  for (const row of replacements) {
    const original = originals.find(r => r.id === row.correctionOfTransactionId)!;
    for (const key of ["tradeDate", "quantity", "price", "amount", "appliedHoldingId", "portfolioId"] as const)
      assert.equal(row[key], original[key]);
  }
  const history = [...originals, ...replacements];
  assert.equal(selectCurrentLedgerVersions(history).length, 80);
  assert.equal(planHdfcSwitchLinks(history).applied, true);
  assert.deepEqual(originals, before);
});
test("missing, duplicate, changed or cross-workspace legs fail the entire plan", () => {
  assert.throws(() => planHdfcSwitchLinks(fixture().slice(1)));
  assert.throws(() => planHdfcSwitchLinks([...fixture(), fixture()[0]]));
  for (const patch of [
    { tenantId: "other" }, { entityId: "other" }, { accountId: "other" },
    { isin: "other" }, { currency: "USD" }, { quantity: 225 },
    { price: 5000 }, { amount: 900001 }, { tradeDate: "2026-04-20" },
    { appliedHoldingId: "other" }, { positionLinkBlocked: true },
    { rawIdentifiers: { repairId: source.id, installment: 2 } },
  ]) {
    const rows = fixture();
    assert.throws(() => planHdfcSwitchLinks([{ ...rows[0], ...patch }, ...rows.slice(1)]));
  }
  const originals = fixture(), replacements = linked(originals);
  assert.throws(() => planHdfcSwitchLinks([...originals, ...replacements.slice(0, 2)]));
});
test("reviewed date/amount exception needs both intact audited legs, not an arbitrary linked pair", () => {
  const pair = linked(fixture()).slice(0, 2);
  assert.equal(isReviewedHdfcSwitchPair(pair), true);
  assert.equal(isReviewedHdfcSwitchPair(pair.slice(1)), false);
  for (const patch of [{ amount: 899900 }, { tradeDate: "2026-04-21" },
    { evidenceJson: null }, { correctionOfTransactionId: "other" }, { switchPairId: "other" }])
    assert.equal(isReviewedHdfcSwitchPair([pair[0], { ...pair[1], ...patch }]), false);
});
test("Balanced Advantage period XIRR uses actual net allocations on actual destination dates", async () => {
  const originals = fixture(), replacements = linked(originals);
  const ins = replacements.filter(r => r.action === "SWITCH_IN");
  const quantity = ins.reduce((sum, r) => sum + r.quantity, 0);
  const holding = { id: destination.holdingId, companyName: "HDFC Balanced Advantage",
    portfolioId: destination.portfolioId, entityId: repair.entityId, currency: "INR",
    isin: destination.isin, quantity, currentValue: quantity * 560,
    purchaseDate: "2026-04-20", accountId: source.accountId };
  const position = { ...holding, entityName: "Owner", closed: false, ledgerIds: ins.map(r => r.id),
    flows: null, reason: null, valuationDate: "2026-10-13" };
  const run = (transactions: any[], from = "2026-04-01", to = "2026-06-13") => buildDatedMfHistory({
    from, to, today: "2026-10-13",
    holdings: [holding], positions: [position], transactions,
    value: async (_h, units, date) => ({ marketValue: units * 560, priceDate: date, source: "historical_mf_nav" }),
  });
  const row = (await run([...originals, ...replacements])).investments[0];
  assert.equal(row.status, "ok");
  assert.ok(Number.isFinite(row.irrPct));
  assert.equal(row.openingUnits, 0);
  assert.equal(row.flows[0].date, "2026-04-20");
  assert.equal(row.flows[0].amount, -899955.25);
  assert.equal(row.closingUnits, ins.filter(r => r.tradeDate <= "2026-06-13")
    .reduce((sum, r) => sum + r.quantity, 0));
  const historicalReplacements = replacements.map(r => r.action === "SWITCH_OUT"
    ? { ...r, positionLinkBlocked: true, positionLinkSourceMissing: true,
      positionLinkReason: "The original holding record is unavailable; this history must reconcile as a separate closed position." }
    : r);
  const preserved = structuredClone(historicalReplacements);
  const historical = (await run([...originals, ...historicalReplacements])).investments[0];
  assert.equal(historical.status, "ok");
  assert.equal(historical.irrPct, row.irrPct);
  assert.deepEqual(historicalReplacements, preserved, "validation must not rewrite projected or saved legs");
  const selectedPeriod = (await run([...originals, ...historicalReplacements],
    "2025-04-01", "2026-10-13")).investments[0];
  assert.equal(selectedPeriod.status, "ok");
  assert.equal(selectedPeriod.openingUnits, 0);
  assert.equal(selectedPeriod.closingUnits, quantity);
  assert.ok(Number.isFinite(selectedPeriod.irrPct) && Math.abs(selectedPeriod.irrPct!) < 100);
  const rejected = historicalReplacements.map(r => r.action === "SWITCH_OUT"
    ? { ...r, positionLinkReason: "Explicitly rejected history link" } : r);
  assert.equal((await run([...originals, ...rejected])).investments[0].status, "unavailable");
  const changed = historicalReplacements.map(r => r.action === "SWITCH_OUT"
    ? { ...r, amount: 900001 } : r);
  assert.equal((await run([...originals, ...changed])).investments[0].status, "unavailable");
  const missing = (await run([...originals.filter(r => r.id !== "out-0"), ...replacements.filter(r => r.correctionOfTransactionId !== "out-0")])).investments[0];
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.irrPct, null);
});

test("link-only writer appends all 80 corrections once, never writes balances, and fails before saving stale evidence", async () => {
  let rows: any[] = fixture();
  const originals = structuredClone(rows);
  let batches = 0;
  const tx: any = {
    execute: async () => [],
    select: () => ({ from: () => ({ where: async () => rows }) }),
    insert: () => ({ values: async (values: any[]) => {
      batches++;
      assert.equal(values.length, 80);
      rows.push(...values.map((r, i) => ({ ...r, id: `saved-${i}` })));
    } }),
  };
  const result = await applyHdfcSwitchLinks(tx, repair.tenantId, "reviewer");
  assert.equal(result.applied, true);
  assert.equal(result.pairs, 40);
  assert.equal(batches, 1);
  assert.deepEqual(rows.slice(0, 80), originals);
  assert.equal(selectCurrentLedgerVersions(rows).length, 80);
  await applyHdfcSwitchLinks(tx, repair.tenantId, "reviewer");
  assert.equal(batches, 1, "retry does not duplicate links or trades");
  rows = fixture();
  rows[0].amount = 999999;
  await assert.rejects(() => applyHdfcSwitchLinks(tx, repair.tenantId, "reviewer"));
  assert.equal(batches, 1);
  await assert.rejects(() => applyHdfcSwitchLinks(tx, "another-workspace", "reviewer"));
  assert.equal(batches, 1);
});
