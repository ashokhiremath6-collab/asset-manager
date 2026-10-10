import assert from "node:assert/strict";
import test from "node:test";
import { southIndianBankReview as scope, projectReviewedSouthIndianBankHistory as project } from "./reviewed-patel-history";
import { projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, StockHistoryLockedError } from "./stock-history-locks";

test("South Indian Bank's two dated cycles close at zero; March broker cash counts once and all history is protected", async () => {
  const raw: any[] = Array.from({ length: scope.fillCount }, (_, i) => ({
    ...scope, id: `sib-fill-${i}`, contractNoteImportId: scope.noteId,
    action: "SELL", name: scope.securityName, tradeDate: scope.saleDate,
    quantity: i === scope.fillCount - 1 ? scope.quantity - scope.fillCount + 1 : 1,
    amount: i === 0 ? scope.netProceeds - Math.floor(scope.netProceeds) + 1
      : i === scope.fillCount - 1 ? Math.floor(scope.netProceeds) - scope.fillCount + 1 : 1,
    price: scope.reportedSalePrice, entryMode: "HISTORY_ONLY",
  }));
  const rows = project(projectReviewedClosedSgHistory(raw), scope.tenantId);
  assert.equal(rows.length, 92);
  assert.deepEqual(project(projectReviewedClosedSgHistory(rows), scope.tenantId), rows);
  raw.forEach(row => assert.equal(rows.find(r => r.id === row.id)!.amount, row.amount));
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: rows, terminalDate: scope.throughDate,
  }).currencies[0].securities[0];
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence, undefined);
  assert.equal(position.flows.length, 4);
  assert.equal(position.flows.find(f => f.date === "2022-10-25")!.amount, -2034000);
  assert.equal(position.flows.find(f => f.date === "2022-12-09")!.amount, 2724000);
  assert.equal(position.flows.find(f => f.date === "2025-06-12")!.amount, -991250);
  assert.ok(Math.abs(position.flows.find(f => f.date === scope.saleDate)!.amount - scope.netProceeds) < 0.02);
  assert.equal(typeof position.xirrPct, "number");
  for (const row of rows) for (const kind of ["update", "delete"] as const)
    await assert.rejects(assertStockLedgerMutation({}, row, kind), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, {
    ...rows[91], id: "reversal", entityId: "other-owner", reversalOfTransactionId: rows[91].id,
  }, "create"), StockHistoryLockedError);
  for (const damaged of [raw.slice(1), raw.map((r, i) => i ? r : { ...r, amount: r.amount + 10 }),
    [...rows.slice(0, 91), { ...rows[91], tradeDate: "2023-12-09" }]]) {
    const result = project(damaged, scope.tenantId);
    assert.equal(result.length, damaged.length);
    assert.ok(result.every(r => r.positionLinkBlocked));
  }
  assert.deepEqual(project(raw, "other-tenant"), raw);
});
