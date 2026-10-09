import assert from "node:assert/strict";
import test from "node:test";
import { applyConfirmedChitraHistory } from "./lrs-reviewed-calculation";
import { loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsRecordHistory } from "./lrs-record-history";

const common = { tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "428bb4b2-6b7a-452f-96a8-8c97e8408888", portfolioId: "portfolio", currency: "USD" };
function amazon(): any[] {
  const base = { ...common, appliedHoldingId: "a4704c32-d0de-4052-a415-8c925977739a", action: "BUY" };
  return [
    { ...base, id: "743b60ce-ae3c-4eb6-9781-8e1d41fd4a38", tradeDate: "2024-09-24", quantity: 130, price: Math.fround(190.4), amount: 24752 },
    { ...base, id: "1457c9ec-20d3-43b6-a581-c0d64cfec9f6", tradeDate: "2025-05-18", quantity: 77, price: Math.fround(264.94), amount: Math.fround(20400.38) },
    { ...base, id: "0e094e25-855b-4ab3-8cb2-b57e6b12251a", tradeDate: "2026-05-18", valueDate: "2026-05-19", quantity: 77, price: Math.fround(264.94),
      amount: Math.fround(1962358.9), signedCashAmount: Math.fround(-20430.98), legKind: "SECURITY", linkedEventId: "buy", parserVersion: "dbs-lrs-v1", evidenceJson: { settlementStatus: "SETTLED" } },
    { ...base, id: "ef38d407-eff4-4124-a15c-3e720ceb7c53", tradeDate: "2026-05-19", valueDate: "2026-05-19", quantity: 0,
      amount: Math.fround(1962358.9), signedCashAmount: Math.fround(-20430.98), legKind: "CASH", linkedEventId: "buy", parserVersion: "dbs-lrs-v1", evidenceJson: { settlementStatus: "SETTLED" } },
  ];
}
function nvidia(): any[] {
  const base = { ...common, appliedHoldingId: "645dab66-14bb-48d7-b233-3a42719dfa4e" };
  return [
    { ...base, id: "362ae69a-a350-4e0c-8aa0-4609ab989892", action: "BUY", tradeDate: "2024-09-23", quantity: 263,
      price: Math.fround(115.39), amount: Math.fround(30347.57), correctionOfTransactionId: "original" },
    ...["1cbf0e41-0c47-4087-b3e7-20bf21d48b6a", "63266548-8e99-4ff7-9fd1-1c9fa1d1f681"].map(id =>
      ({ ...base, id, action: "DIVIDEND", tradeDate: "2024-12-26", quantity: 0, amount: Math.fround(1.84), correctionOfTransactionId: `old-${id}` })),
    { ...base, id: "928e9332-e630-4c2f-ad74-82ad76e8d904", action: "DIVIDEND", tradeDate: "2026-09-30", valueDate: "2026-10-01",
      quantity: 0, amount: null, signedCashAmount: null, legKind: "CASH", evidenceJson: { settlementStatus: "PENDING" } },
  ];
}
async function replay(trades: any[], quantity: number, code: string) {
  const holding: any = { id: trades[0].appliedHoldingId, entityId: common.entityId, quantity, currency: "INR",
    snapshotId: "snapshot", accountId: "S-618744-0", companyName: code, rawRowJson: { securityCode: code, nativeCurrency: "USD" } };
  const snapshot: any = { tenantId: common.tenantId, trades, events: [],
    rows: [{ holding, portfolio: { id: "portfolio", entityId: common.entityId, currency: "USD" }, metadata: null, snapshotAsOfDate: "2026-09-30" }],
    correctedHoldings: new Map([[holding.id, holding]]) };
  const tx: any = new Proxy({}, { get() { throw new Error("Unexpected DB operation"); } });
  return { history: await loadEffectiveLrsRecordHistory(tx, common.tenantId, holding.id, snapshot),
    ledger: await loadEffectiveLrsLedgerCashFlows(tx, common.tenantId, holding.id, undefined, undefined,
      { snapshot, nativeOnly: true, reviewedCalculation: true }) };
}
test("Amazon displays two exact purchases and projects 207 shares without the wrong-year duplicate", async () => {
  const source = amazon(), before = JSON.stringify(source);
  const { history, ledger } = await replay(source, 207, "AMZN UW");
  assert.deepEqual(history?.map(row => [row.tradeDate, row.quantity, row.amount]),
    [["2024-09-25", 130, 24789.12], ["2026-05-18", 77, 20430.98]]);
  assert.equal(ledger?.projectedQuantity, 207);
  assert.equal(ledger?.cashFlows.length, 2);
  assert.equal(JSON.stringify(source), before);
});
test("NVIDIA excludes the unpaid notice and duplicate receipt, never its confirmed purchase", async () => {
  const source = nvidia(), before = JSON.stringify(source);
  const { history, ledger } = await replay(source, 263, "NVDA UW");
  assert.equal(history?.length, 2);
  assert.equal(history?.[0].tradeDate, "2024-09-24");
  assert.equal(history?.[0].amount, 30393.09);
  assert.equal(ledger?.projectedQuantity, 263);
  assert.equal(ledger?.cashFlows.length, 2);
  assert.equal(JSON.stringify(source), before);
});
test("changed facts and other owners are not overwritten", () => {
  for (const create of [amazon, nvidia]) {
    const edited = create(); edited[0].amount = 1;
    assert.equal(applyConfirmedChitraHistory(edited), edited);
    const other = create(); other.forEach(row => { row.entityId = "other"; });
    assert.equal(applyConfirmedChitraHistory(other), other);
  }
});
