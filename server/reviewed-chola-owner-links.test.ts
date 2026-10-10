import { test } from "node:test";
import assert from "node:assert/strict";
import { cholaOwnerReview as scope, projectReviewedCholaOwnerTrades, reviewedCholaOwnerMutationBlocked } from "./reviewed-chola-owner-links";
const rows: Array<Record<string, any>> = scope.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  ...scope, entityId: null, currency: "INR", id: `${note.id}:${i}`,
  contractNoteImportId: note.id, action: "SELL", tradeDate: note.date, appliedHoldingId: null,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1) * Math.fround(note.cash / note.count))
    : Math.fround(note.cash / note.count),
})));
test("Both November sales acquire the approved owner/link without changing financial history", () => {
  const result = projectReviewedCholaOwnerTrades(rows, scope.tenantId);
  assert.equal(result.length, 299);
  assert.equal(result.reduce((sum, row) => sum + row.quantity, 0), 6400);
  result.forEach((row, i) => {
    assert.equal(row.entityId, scope.entityId);
    assert.equal(row.appliedHoldingId, scope.positionId);
    assert.equal(row.amount, rows[i].amount);
    assert.equal(row.quantity, rows[i].quantity);
    assert.equal(row.tradeDate, rows[i].tradeDate);
    assert.equal(row.reviewedOriginalScope.entityId, null);
  });
  assert.deepEqual(projectReviewedCholaOwnerTrades(result, scope.tenantId), result);
});
test("Missing/changed evidence is blocked and other owners remain unchanged", () => {
  assert(projectReviewedCholaOwnerTrades(rows.slice(1), scope.tenantId).every(row => row.positionLinkBlocked));
  const changed = rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 });
  assert(projectReviewedCholaOwnerTrades(changed, scope.tenantId).every(row => row.positionLinkBlocked));
  const others = rows.map(row => ({ ...row, entityId: "other-owner" }));
  assert.deepEqual(projectReviewedCholaOwnerTrades(others, scope.tenantId), others);
  assert.deepEqual(projectReviewedCholaOwnerTrades(rows, "other-tenant"), rows);
});
test("Approved broker sales cannot be edited/deleted/replayed; later trades remain incremental", () => {
  rows.forEach(row => {
    assert(reviewedCholaOwnerMutationBlocked(row, "update"));
    assert(reviewedCholaOwnerMutationBlocked(row, "delete"));
    assert(reviewedCholaOwnerMutationBlocked(row, "create"));
  });
  assert(!reviewedCholaOwnerMutationBlocked({
    ...rows[0], entityId: scope.entityId, contractNoteImportId: "new-note", tradeDate: "2026-10-11",
  }, "create"));
});
