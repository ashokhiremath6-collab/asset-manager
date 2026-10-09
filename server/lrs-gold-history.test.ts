import assert from "node:assert/strict";
import test from "node:test";
import { applyConfirmedGoldHistory } from "./lrs-reviewed-calculation";
import { loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsRecordHistory } from "./lrs-record-history";

function rows(): any[] {
  const common = { tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62", currency: "USD",
    portfolioId: "portfolio", appliedHoldingId: "6933adfd-ee2f-49b7-a6d7-64d7ad0b9668" };
  return [
    { ...common, id: "79163d72-161f-4862-bdb1-e110f071a654", action: "BUY", tradeDate: "2025-05-22",
      quantity: Math.fround(450.656), price: Math.fround(55.02), amount: Math.fround(24795.094) },
    { ...common, id: "cd640df9-2780-48da-a6d1-87f7a5292f2b", action: "SUBSCRIPTION", tradeDate: "2026-05-19",
      valueDate: "2026-05-22", quantity: Math.fround(450.656), price: Math.fround(55.02), amount: 2401205,
      signedCashAmount: -25000, legKind: "SECURITY", linkedEventId: "subscription",
      parserVersion: "dbs-lrs-v1", evidenceJson: { settlementStatus: "SETTLED" } },
    { ...common, id: "b9a25853-a34e-43e5-bf1a-ecedd51cfbed", action: "SUBSCRIPTION", tradeDate: "2026-05-20",
      valueDate: "2026-05-22", quantity: 0, price: null, amount: 2401205,
      signedCashAmount: -25000, legKind: "CASH", linkedEventId: "subscription",
      parserVersion: "dbs-lrs-v1", evidenceJson: { settlementStatus: "SETTLED" } },
  ];
}
test("Gold history and XIRR count one contribution, preserve precise units and dated settlement evidence", async () => {
  const trades = rows(), before = JSON.stringify(trades);
  const holding: any = { id: trades[0].appliedHoldingId, snapshotId: "snapshot", entityId: trades[0].entityId,
    accountId: "S-392549-0", companyName: "Ninety One GSF Global Gold Fund", quantity: Math.fround(450.656),
    currency: "INR", rawRowJson: { securityCode: "INGSGGA LX", nativeCurrency: "USD" } };
  const snapshot: any = { tenantId: trades[0].tenantId, trades, events: [],
    rows: [{ holding, portfolio: { id: "portfolio", entityId: holding.entityId, currency: "USD" },
      metadata: null, snapshotAsOfDate: "2026-09-30" }], correctedHoldings: new Map([[holding.id, holding]]) };
  const tx: any = new Proxy({}, { get() { throw new Error("Unexpected database access"); } });
  const history = await loadEffectiveLrsRecordHistory(tx, snapshot.tenantId, holding.id, snapshot);
  const ledger = await loadEffectiveLrsLedgerCashFlows(tx, snapshot.tenantId, holding.id, undefined, undefined,
    { snapshot, nativeOnly: true, reviewedCalculation: true });
  assert.equal(history?.length, 1);
  assert.equal(history?.[0].tradeDate, "2026-05-20");
  assert.equal(history?.[0].amount, 25000);
  assert.equal(history?.[0].quantity, Math.fround(450.656));
  assert.equal(ledger?.projectedQuantity, Math.fround(450.656));
  assert.equal(ledger?.soldQuantity, 0);
  assert.deepEqual(ledger?.cashFlows, [{ date: "2026-05-22", amount: -25000, currency: "USD" }]);
  assert.equal(JSON.stringify(trades), before);
});
test("Gold repair never overrides changed evidence or applies to another owner", () => {
  for (const change of [
    (r: any[]) => { r[0].quantity = 451; },
    (r: any[]) => { r[1].signedCashAmount = -26000; },
    (r: any[]) => { r[2].valueDate = "2026-05-23"; },
    (r: any[]) => { r.forEach(row => { row.entityId = "other-owner"; }); },
    (r: any[]) => { r.pop(); },
  ]) {
    const source = rows(); change(source);
    assert.equal(applyConfirmedGoldHistory(source), source);
  }
});
