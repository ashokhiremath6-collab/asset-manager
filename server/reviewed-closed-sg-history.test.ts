import assert from "node:assert/strict";
import test from "node:test";
import { sgClosedScope as scope, projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, assertLockedStockPositionChange, StockHistoryLockedError } from "./stock-history-locks";
function fixture(): any[] {
  return Array.from({ length: scope.fillCount }, (_, index) => ({
    ...scope, id: `sg-fill-${index}`, contractNoteImportId: scope.noteId,
    name: "SG MART LIMITED", action: "SELL", tradeDate: scope.saleDate,
    quantity: index === scope.fillCount - 1 ? scope.quantity - scope.fillCount + 1 : 1,
    amount: index === 0 ? 1 + scope.netProceeds - Math.floor(scope.netProceeds)
      : index === scope.fillCount - 1 ? Math.floor(scope.netProceeds) - scope.fillCount + 1 : 1,
    price: 1, reconciliationStatus: "RECORDED_NEW", entryMode: "HISTORY_ONLY",
  }));
}
test("saved units and cost close the actual sale without an invented purchase date or cash flow", () => {
  const raw = fixture();
  const rows = projectReviewedClosedSgHistory(raw);
  assert.deepEqual(projectReviewedClosedSgHistory(rows), rows);
  assert.equal(raw[0].positionLinkHistorical, undefined);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: rows, terminalDate: "2026-10-10" });
  const position = report.currencies[0].securities[0];
  assert.equal(report.currencies[0].securities.length, 1);
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence?.cost, scope.cost);
  assert.equal(position.xirrPct, null);
  assert.match(position.reconciliation.warnings.join(" "), /Purchase date is missing/);
  assert.equal(position.flows.length, 1);
  assert.ok(Math.abs(position.flows[0].amount - scope.netProceeds) < 0.02);
  assert.equal(position.flows[0].sourceTransactionIds.length, scope.fillCount);
  assert.ok(position.flows.every(flow => flow.amount > 0));
});
test("missing or changed broker evidence fails closed and other owners are untouched", () => {
  const rows = fixture();
  assert.ok(projectReviewedClosedSgHistory(rows.slice(1)).every(row => row.positionLinkBlocked));
  const changed = rows.map((row, index) => index ? row : { ...row, amount: row.amount + 10 });
  assert.ok(projectReviewedClosedSgHistory(changed).every(row => row.positionLinkBlocked));
  const other = rows.map(row => ({ ...row, entityId: "another-owner" }));
  assert.deepEqual(projectReviewedClosedSgHistory(other), other);
});
test("source edits, deletion, reversals, replays and opening changes are protected; new trades remain incremental", async () => {
  const row = fixture()[0];
  await assert.rejects(assertStockLedgerMutation({}, row, "update"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, row, "delete"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, { ...row, id: "replay" }, "create"), StockHistoryLockedError);
  const tx = { execute: async () => {}, select: () => ({ from: () => ({
    where: () => Object.assign(Promise.resolve([row]), { orderBy: async () => [] }),
  }) }) };
  await assert.rejects(assertStockLedgerMutation(tx, { ...row, id: "reversal", entityId: "another-owner",
    tradeDate: "2026-10-11", reversalOfTransactionId: row.id }, "create"), StockHistoryLockedError);
  await assertStockLedgerMutation(tx, { ...row, id: "new-buy", action: "BUY", tradeDate: "2026-10-11" }, "create");
  await assert.rejects(assertLockedStockPositionChange({}, scope.tenantId,
    { id: scope.holdingIds[0], quantity: 10500 }, { quantity: 1 }), StockHistoryLockedError);
});
