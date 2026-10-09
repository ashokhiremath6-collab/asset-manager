import assert from "node:assert/strict";
import test from "node:test";
import { applyConfirmedMetaHistory } from "./lrs-reviewed-calculation";
import { importedDisplay, loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsRecordHistory, projectLrsPositionTrades } from "./lrs-record-history";
import { reconcileStockHistory } from "../shared/stock-history-reconciliation";

const facts: Array<[string, string, string, number, number | null, number]> = [
  ["8d3a143e-11bf-471e-a6ea-c9a3be4957c8", "BUY", "2020-08-10", 70, 274.53, 19217.1],
  ["4c42c128-cc33-490a-9642-9d81028300a3", "BUY", "2021-03-31", 240, 121.12, 29068.8],
  ["f96d3fc1-2c57-40ff-b704-795fc5630092", "BUY", "2021-05-21", 150, 299.12, 44868],
  ["ff991f37-b45c-413d-9a76-6480c34b4118", "SELL", "2025-11-04", 50, 636.04, 31802],
  ["22733f4d-52c5-4c3b-a924-dedb23c5b2d0", "SELL", "2025-11-05", 19, 630.96, 11988.24],
  ["fb12bc17-6591-42e1-9678-a2bd9a6e7a92", "SELL", "2025-11-10", 200, 630.05, 126010],
  ["0088f5c8-1f04-4354-a0e2-aa20a071013e", "BUY", "2026-05-18", 60, 614.08, 36844.8],
  ["47d703ce-65b8-45d4-8000-2e17b4580bf3", "BUY", "2026-06-03", 80, 614.08, 49126.4],
  ["767c6b34-ac1d-4763-b40f-de996fa68667", "SELL", "2026-08-07", 0, null, 1974535.6],
];
const rows = () => facts.map(([id, action, tradeDate, quantity, price, amount]) => ({
  id, action, tradeDate, quantity, price: price == null ? null : Math.fround(price),
  amount: Math.fround(amount), currency: "USD", tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62", portfolioId: "portfolio", appliedHoldingId: "meta",
  legKind: quantity === 0 ? "CASH" : null, linkedEventId: quantity === 0 ? "old-sale" : null,
  signedCashAmount: quantity === 0 ? Math.fround(20793.34) : null,
}));
test("confirmed Meta history restores the sale, exact dates and cash amounts without changing originals", () => {
  const source = rows();
  const before = JSON.stringify(source);
  const result = applyConfirmedMetaHistory(source);
  assert.equal(result.filter(row => row.action === "BUY").reduce((sum, row) => sum + row.quantity, 0), 600);
  assert.equal(result.filter(row => row.action === "SELL").reduce((sum, row) => sum + row.quantity, 0), 304);
  assert.equal(result[0].tradeDate, "2020-09-10");
  assert.equal(result[2].amount, 47074.50);
  assert.equal(result[7].amount, 49329.08);
  assert.equal(result[8].tradeDate, "2026-08-06");
  assert.equal(result[8].signedCashAmount, 20793.34);
  assert.equal(result.length, 9);
  assert.equal(importedDisplay(result[1] as any).amount, 29067.83);
  assert.equal(importedDisplay(result[8] as any).quantity, 35);
  assert.equal(JSON.stringify(source), before);
});
test("later corrections, incomplete evidence and unrelated owners cannot acquire the Meta repair", () => {
  const revised = rows(); revised[0].quantity = 71;
  assert.equal(applyConfirmedMetaHistory(revised), revised);
  const other = rows().map(row => ({ ...row, entityId: "another-owner" }));
  assert.equal(applyConfirmedMetaHistory(other), other);
  const incomplete = rows().slice(1);
  assert.equal(applyConfirmedMetaHistory(incomplete), incomplete);
});
test("history API and XIRR use the same nine confirmed trades and single settled dividend receipt", async () => {
  const transactions: any[] = rows();
  // Full audit chains automatically retire this cash companion. The explicitly
  // reviewed sale must still reach the repair; an active-only fixture misses this.
  transactions[0].legKind = "SECURITY";
  transactions[0].linkedEventId = "08320a7714e8dd8aa4cbeffb24648ce8";
  transactions[0].correctionOfTransactionId = "original-sale";
  transactions[8].linkedEventId = transactions[0].linkedEventId;
  transactions[8].valueDate = "2026-08-07";
  transactions.push({ ...transactions[0], id: "original-sale", correctionOfTransactionId: null,
    action: "SELL", tradeDate: "2026-08-06", quantity: 35, price: 594.1, amount: 20793.34,
    sourceFileHash: "statement" });
  transactions.push({ ...transactions[0], id: "2f4bc553-7fd8-4057-a98d-1aa79f430ada",
    action: "DIVIDEND", tradeDate: "2025-06-25", valueDate: "2025-06-26",
    quantity: 0, price: null, amount: 14446.219, signedCashAmount: Math.fround(169.05),
    legKind: "CASH", linkedEventId: "income", evidenceJson: { settlementStatus: "SETTLED" } });
  for (const id of ["0967370b-3ac4-4da7-bf0f-457c1f74454d", "a4fe5de3-d1b0-4310-8513-52b4efc2a5f9"]) {
    transactions.push({ ...transactions[0], id, action: "DIVIDEND", tradeDate: "2025-06-26",
      quantity: 0, price: null, amount: Math.fround(169.05), signedCashAmount: null,
      correctionOfTransactionId: `original-${id}` });
  }
  transactions.forEach(row => { row.appliedHoldingId = "dcbaabbb-33bc-4068-8401-2cbcd4290445"; });
  const holding: any = { id: transactions[0].appliedHoldingId, snapshotId: "snapshot",
    entityId: transactions[0].entityId, accountId: "S-392549-0", companyName: "Meta Platforms Inc",
    currency: "INR", quantity: 296, rawRowJson: { securityCode: "META UW", nativeCurrency: "USD",
      nativeCurrentValue: 214653.28, nativeMarketPrice: 725.18 } };
  const snapshot: any = { tenantId: transactions[0].tenantId, trades: transactions, events: [],
    rows: [{ holding, portfolio: { id: "portfolio", entityId: holding.entityId, currency: "USD" },
      metadata: { investmentType: "ORDINARY SHARES" }, snapshotAsOfDate: "2026-09-30" }],
    correctedHoldings: new Map([[holding.id, holding]]) };
  const before = JSON.stringify(snapshot);
  const tx: any = new Proxy({}, { get() { throw new Error("Unexpected database access"); } });
  const history = await loadEffectiveLrsRecordHistory(tx, snapshot.tenantId, holding.id, snapshot);
  const ledger = await loadEffectiveLrsLedgerCashFlows(tx, snapshot.tenantId, holding.id, undefined, undefined,
    { snapshot, nativeOnly: true, reviewedCalculation: true });
  assert.equal(history?.filter(row => row.action === "BUY").length, 5);
  assert.equal(history?.filter(row => row.action === "SELL").length, 4);
  assert.equal(history?.filter(row => row.action === "DIVIDEND").length, 1);
  assert.equal(history?.find(row => row.id === facts[1][0])?.amount, 29067.83);
  assert.equal(ledger?.purchasedQuantity, 600);
  assert.equal(ledger?.soldQuantity, 304);
  assert.equal(ledger?.projectedQuantity, 296);
  assert.equal(ledger?.cashFlows.length, 10);
  const pageRows = projectLrsPositionTrades(history!, transactions, { holdingId: holding.id,
    portfolioId: "portfolio", entityId: holding.entityId });
  const active = pageRows.filter(row => row.isCurrentVersion);
  assert.equal(reconcileStockHistory(active as any, 296).reconciled, true);
  assert.ok(active.every(row => row.appliedHoldingId === holding.id && row.linkedEventId == null));
  assert.ok(pageRows.some(row => row.id === "original-sale" && row.historySuperseded));
  assert.equal(JSON.stringify(snapshot), before);
});
