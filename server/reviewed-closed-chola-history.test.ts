import assert from "node:assert/strict";
import test from "node:test";
import { cholaClosedScope as scope, cholaManualReceipts, cholaBrokerReceipts, cholaDuplicateSaleId,
  projectReviewedCholaTrades, projectReviewedClosedCholaHistory } from "./reviewed-closed-chola-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, StockHistoryLockedError } from "./stock-history-locks";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

function fixture(): any[] {
  const manual = cholaManualReceipts.map(([id, action, tradeDate, quantity, amount]) => ({
    ...scope, id, name: "Cholamandalam Financial Holdings Ltd.", action, tradeDate, quantity, amount,
    price: amount / (quantity || 1), entryMode: "HISTORY_ONLY", appliedHoldingId: scope.holdingId,
    positionLinkBlocked: true, positionLinkSourceMissing: true,
  }));
  const fills = cholaBrokerReceipts.flatMap(receipt => Array.from({ length: receipt.count }, (_, index) => ({
    ...scope, id: `${receipt.id}-${index}`, name: "CHOLAMANDALAM FINANC", action: "SELL",
    tradeDate: receipt.date, quantity: index === receipt.count - 1 ? receipt.units - receipt.count + 1 : 1,
    amount: index === 0 ? 1 + receipt.cash - Math.floor(receipt.cash)
      : index === receipt.count - 1 ? Math.floor(receipt.cash) - receipt.count + 1 : 1,
    price: 1, entryMode: "HISTORY_ONLY", contractNoteImportId: receipt.id,
  })));
  return [...manual, ...fills, { ...manual[0], id: cholaDuplicateSaleId,
    action: "SELL", tradeDate: "2026-07-30", quantity: 1670, amount: 2510911.8 }];
}
test("actual broker cash counts once and the complete accepted cycle closes at zero", () => {
  const original = fixture();
  const projected = projectReviewedCholaTrades(original, scope.tenantId);
  assert.equal(original.at(-1).reconciliationLockExcluded, undefined);
  assert.equal(projected.at(-1).reconciliationLockExcluded, true);
  assert.deepEqual(projectReviewedCholaTrades(projected, scope.tenantId), projected);
  const active = selectCurrentLedgerVersions(projected);
  const closed = projectReviewedClosedCholaHistory(active);
  assert.ok(closed.every(row => row.positionLinkHistorical));
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: closed, terminalDate: "2026-10-10" });
  const position = report.currencies[0].securities[0];
  assert.equal(report.currencies[0].securities.length, 1);
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.notEqual(position.xirrPct, null);
  const july = position.flows.find(row => row.date === "2026-07-30")!;
  assert.ok(Math.abs(july.amount - cholaBrokerReceipts[0].cash) < 0.02);
  assert.equal(july.sourceTransactionIds.length, 237);
});
test("protected source edits, deletion, reversals and historical replays fail; later new buys remain incremental", async () => {
  const rows = fixture();
  for (const row of rows) {
    for (const kind of ["update", "delete"] as const)
      await assert.rejects(assertStockLedgerMutation({}, row, kind), StockHistoryLockedError);
  }
  await assert.rejects(assertStockLedgerMutation({}, { ...rows[0], id: "reversal",
    reversalOfTransactionId: rows[0].id }, "create"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, { ...rows[20], id: "replayed" }, "create"), StockHistoryLockedError);
  const tx = { execute: async () => {}, select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }) };
  await assertStockLedgerMutation(tx, { ...rows[0], id: "new-buy", tradeDate: "2026-10-11", quantity: 10 }, "create");
  const broker = rows.find(row => row.contractNoteImportId)!;
  const sourceTx = { execute: async () => {}, select: () => ({ from: () => ({
    where: () => Object.assign(Promise.resolve([broker]), { orderBy: async () => [] }),
  }) }) };
  await assert.rejects(assertStockLedgerMutation(sourceTx, {
    ...broker, id: "disguised-reversal", contractNoteImportId: null,
    entityId: "another-owner", tradeDate: "2026-10-11", reversalOfTransactionId: broker.id,
  }, "create"), StockHistoryLockedError);
  assert.deepEqual(projectReviewedCholaTrades(rows, "another-tenant"), rows);
  const damaged = selectCurrentLedgerVersions(projectReviewedCholaTrades(rows.slice(1), scope.tenantId));
  assert.ok(projectReviewedClosedCholaHistory(damaged).some(row => row.positionLinkBlocked && !row.positionLinkHistorical));
});
