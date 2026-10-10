import assert from "node:assert/strict";
import test from "node:test";
import { siemensReview as scope, projectReviewedSiemensHistory as project } from "./reviewed-patel-history";
import { projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, StockHistoryLockedError } from "./stock-history-locks";

function fixture(): any[] {
  return Array.from({ length: scope.fillCount }, (_, i) => ({
    ...scope, id: `siemens-fill-${i}`, contractNoteImportId: scope.noteId,
    action: "SELL", name: scope.securityName, tradeDate: scope.saleDate,
    quantity: i === scope.fillCount - 1 ? scope.quantity - scope.fillCount + 1 : 1,
    amount: i === 0 ? scope.netProceeds - Math.floor(scope.netProceeds) + 1
      : i === scope.fillCount - 1 ? Math.floor(scope.netProceeds) - scope.fillCount + 1 : 1,
    price: scope.reportedSalePrice, entryMode: "HISTORY_ONLY",
  }));
}
test("Siemens purchases count once, preserve all 102 broker sales and close at zero with protected XIRR", async () => {
  const raw = fixture();
  const rows = project(projectReviewedClosedSgHistory(raw), scope.tenantId);
  assert.equal(rows.length, 104);
  assert.deepEqual(project(projectReviewedClosedSgHistory(rows), scope.tenantId), rows);
  raw.forEach(row => assert.equal(rows.find(r => r.id === row.id)!.amount, row.amount));
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: rows, terminalDate: scope.throughDate,
  }).currencies[0].securities[0];
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence, undefined);
  assert.equal(position.flows.length, 3);
  assert.equal(position.flows.find(f => f.date === "2025-04-21")!.amount, -1990982);
  assert.equal(position.flows.find(f => f.date === "2025-06-12")!.amount, -995508);
  assert.ok(Math.abs(position.flows.find(f => f.date === scope.saleDate)!.amount - scope.netProceeds) < 0.02);
  assert.equal(typeof position.xirrPct, "number");
  for (const row of rows) for (const kind of ["update", "delete"] as const)
    await assert.rejects(assertStockLedgerMutation({}, row, kind), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, {
    ...rows[102], id: "reversal", entityId: "other-owner", reversalOfTransactionId: rows[102].id,
  }, "create"), StockHistoryLockedError);
  for (const damaged of [raw.slice(1), raw.map((r, i) => i ? r : { ...r, amount: r.amount + 10 })])
    assert.ok(project(damaged, scope.tenantId).every(r => r.positionLinkBlocked));
  assert.deepEqual(project(raw, "other-tenant"), raw);
});
