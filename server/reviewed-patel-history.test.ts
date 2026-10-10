import assert from "node:assert/strict";
import test from "node:test";
import { patelReview as scope, projectReviewedPatelHistory as project } from "./reviewed-patel-history";
import { projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, StockHistoryLockedError } from "./stock-history-locks";

function fixture(): any[] {
  return Array.from({ length: 4 }, (_, i) => ({
    ...scope, id: `patel-fill-${i}`, contractNoteImportId: scope.noteId,
    action: "SELL", name: scope.securityName, tradeDate: scope.saleDate,
    quantity: i === 3 ? 55222 : 1, price: 24.02,
    amount: i === 0 ? scope.netProceeds - Math.floor(scope.netProceeds) + 1
      : i === 3 ? Math.floor(scope.netProceeds) - 3 : 1, entryMode: "HISTORY_ONLY",
  }));
}
test("Patel's two approved purchases count once, preserve broker sale cash and close at zero with XIRR", async () => {
  const raw = fixture();
  const rows = project(projectReviewedClosedSgHistory(raw), scope.tenantId);
  assert.equal(rows.length, 6);
  assert.deepEqual(project(projectReviewedClosedSgHistory(rows), scope.tenantId), rows);
  assert.equal(raw[0].positionLinkHistorical, undefined);
  raw.forEach(row => assert.equal(rows.find(r => r.id === row.id)!.amount, row.amount));
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: rows, terminalDate: scope.throughDate,
  }).currencies[0].securities[0];
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence, undefined);
  assert.equal(position.flows.length, 3);
  assert.equal(position.flows.find(f => f.date === "2025-04-21")!.amount, -2011600);
  assert.equal(position.flows.find(f => f.date === "2025-12-23")!.amount, -222075);
  assert.ok(Math.abs(position.flows.find(f => f.date === scope.saleDate)!.amount - scope.netProceeds) < 0.02);
  assert.equal(typeof position.xirrPct, "number");
  assert.ok(position.xirrPct! < 0);
  for (const row of rows) for (const kind of ["update", "delete"] as const)
    await assert.rejects(assertStockLedgerMutation({}, row, kind), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, {
    ...rows[4], id: "reversal", entityId: "different-owner", reversalOfTransactionId: rows[4].id,
  }, "create"), StockHistoryLockedError);
});
test("changed, incomplete or corrected receipts never invent purchases; other owners and tenants remain untouched", () => {
  const raw = fixture();
  for (const rows of [raw.slice(1), raw.map((r, i) => i ? r : { ...r, amount: r.amount + 10 }),
    [...raw, { ...raw[0], id: "correction", entityId: "different-owner", correctionOfTransactionId: raw[0].id }]]) {
    const result = project(rows, scope.tenantId);
    assert.equal(result.length, rows.length);
    assert.ok(result.filter(r => r.entityId === scope.entityId).every(r => r.positionLinkBlocked));
  }
  assert.deepEqual(project(raw, "different-tenant"), raw);
  const other = raw.map(r => ({ ...r, entityId: "different-owner" }));
  assert.deepEqual(project(other, scope.tenantId), other);
});
