import assert from "node:assert/strict";
import test from "node:test";
import { iolReview as scope, projectReviewedIolHistory as project } from "./reviewed-patel-history";
import { projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, StockHistoryLockedError } from "./stock-history-locks";

test("IOL's approved April purchase and all 166 original March sale fills reconcile once to zero with protected XIRR", async () => {
  const raw: any[] = Array.from({ length: scope.fillCount }, (_, i) => ({
    ...scope, id: `iol-fill-${i}`, contractNoteImportId: scope.noteId,
    action: "SELL", name: scope.securityName, tradeDate: scope.saleDate,
    quantity: i === scope.fillCount - 1 ? scope.quantity - scope.fillCount + 1 : 1,
    amount: i === 0 ? scope.netProceeds - Math.floor(scope.netProceeds) + 1
      : i === scope.fillCount - 1 ? Math.floor(scope.netProceeds) - scope.fillCount + 1 : 1,
    price: scope.reportedSalePrice, entryMode: "HISTORY_ONLY",
  }));
  const rows = project(projectReviewedClosedSgHistory(raw), scope.tenantId);
  assert.equal(rows.length, 167);
  assert.deepEqual(project(projectReviewedClosedSgHistory(rows), scope.tenantId), rows);
  raw.forEach(row => assert.equal(rows.find(r => r.id === row.id)!.amount, row.amount));
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: rows, terminalDate: scope.throughDate,
  }).currencies[0].securities[0];
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence, undefined);
  assert.equal(position.flows.length, 2);
  assert.equal(position.flows.find(f => f.date === "2025-04-21")!.amount, -1941990);
  assert.ok(Math.abs(position.flows.find(f => f.date === scope.saleDate)!.amount - scope.netProceeds) < 0.02);
  assert.equal(typeof position.xirrPct, "number");
  assert.ok(position.xirrPct! > 0);
  for (const row of rows) for (const kind of ["update", "delete"] as const)
    await assert.rejects(assertStockLedgerMutation({}, row, kind), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, {
    ...rows[166], id: "reversal", entityId: "other-owner", reversalOfTransactionId: rows[166].id,
  }, "create"), StockHistoryLockedError);
  for (const damaged of [raw.slice(1), raw.map((r, i) => i ? r : { ...r, amount: r.amount + 10 }),
    [...rows.slice(0, 166), { ...rows[166], tradeDate: "2025-04-22" }]]) {
    const result = project(damaged, scope.tenantId);
    assert.equal(result.length, damaged.length);
    assert.ok(result.every(r => r.positionLinkBlocked));
  }
  assert.deepEqual(project(raw, "other-tenant"), raw);
});
