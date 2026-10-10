import { test } from "node:test";
import assert from "node:assert/strict";
import { triveniReview as scope, projectReviewedTriveniHistory, reviewedTriveniMutationBlocked } from "./reviewed-triveni-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = scope.notes.flatMap((note, index) => Array.from({ length: note.count }, (_, i) => ({
  ...scope, currency: "INR", id: `${note.id}:${i}`, entityId: index === 2 ? null : scope.entityId,
  contractNoteImportId: note.id, action: note.action, tradeDate: note.date, entryMode: "HISTORY_ONLY",
  name: "Triveni Engineering", appliedHoldingId: null,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  // Preserve the exact float32 receipt sum: evenly rounded artificial fills
  // otherwise differ from the approved cash by more than the receipt tolerance.
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1))
    : i === 1 ? Math.fround(note.cash - Math.fround(note.cash - (note.count - 1)) - (note.count - 2)) : 1,
})));
test("approved Astec history closes at zero with original cash and dated XIRR", () => {
  const original = JSON.stringify(rows);
  const linked = projectReviewedTriveniHistory(rows, scope.tenantId);
  assert(linked.every(row => row.entityId === scope.entityId && row.positionLinkHistorical));
  assert.equal(linked.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity : -row.quantity), 0), 0);
  assert.deepEqual(linked.map(row => [row.id, row.quantity, row.amount, row.tradeDate]), rows.map(row => [row.id, row.quantity, row.amount, row.tradeDate]));
  assert.deepEqual(projectReviewedTriveniHistory(linked, scope.tenantId), linked);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: linked, terminalDate: scope.throughDate });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(typeof position.xirrPct, "number");
  assert.equal(JSON.stringify(rows), original);
});
test("changed or missing evidence fails closed; other owners stay untouched", () => {
  assert(projectReviewedTriveniHistory(rows.slice(1), scope.tenantId).every(row => row.positionLinkBlocked));
  const other = rows.map(row => ({ ...row, entityId: "other-owner" }));
  assert.deepEqual(projectReviewedTriveniHistory(other, scope.tenantId), other);
  assert.deepEqual(projectReviewedTriveniHistory(rows, "other-tenant"), rows);
  const changed = rows.map((row, i) => i === 0 ? { ...row, amount: row.amount + 100 } : row);
  assert(projectReviewedTriveniHistory(changed, scope.tenantId).every(row => row.positionLinkBlocked));
});
test("accepted fills are protected; new subsequent purchases stay incremental", () => {
  for (const row of rows) {
    assert(reviewedTriveniMutationBlocked(row, "update"));
    assert(reviewedTriveniMutationBlocked(row, "delete"));
  }
  assert(reviewedTriveniMutationBlocked({ ...rows[0], contractNoteImportId: null }, "create"));
  assert(!reviewedTriveniMutationBlocked({ ...rows[0], contractNoteImportId: "new-note", tradeDate: "2026-10-11" }, "create"));
});
