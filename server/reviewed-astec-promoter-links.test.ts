import { test } from "node:test";
import assert from "node:assert/strict";
import { astecPromoterReview as scope, projectReviewedAstecPromoterTrades, reviewedAstecPromoterMutationBlocked } from "./reviewed-astec-promoter-links";
const rows: Array<Record<string, any>> = scope.notes.flatMap((note, n) => Array.from({ length: note.count }, (_, i) => ({
  ...scope, entityId: n === 0 ? null : scope.entityId, currency: "INR",
  id: `${note.id}:${i}`, contractNoteImportId: note.id, action: "SELL", tradeDate: note.date,
  portfolioType: "DIRECT_EQUITY", appliedHoldingId: null,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1) * Math.fround(note.cash / note.count))
    : Math.fround(note.cash / note.count),
})));
test("Both approved sales link to the existing promoter position without changing any financial flows", () => {
  const linked = projectReviewedAstecPromoterTrades(rows, scope.tenantId);
  assert.equal(linked.length, 668);
  assert.equal(linked.reduce((sum, row) => sum + row.quantity, 0), 100000);
  linked.forEach((row, i) => {
    assert.equal(row.entityId, scope.entityId);
    assert.equal(row.portfolioType, "PROMOTER");
    assert.equal(row.appliedHoldingId, scope.positionId);
    assert.equal(row.amount, rows[i].amount);
    assert.equal(row.tradeDate, rows[i].tradeDate);
  });
  assert.deepEqual(projectReviewedAstecPromoterTrades(linked, scope.tenantId), linked);
});
test("Incomplete evidence fails closed; unrelated tenants and owners stay unchanged", () => {
  assert(projectReviewedAstecPromoterTrades(rows.slice(1), scope.tenantId).every(row => row.positionLinkBlocked));
  assert.deepEqual(projectReviewedAstecPromoterTrades(rows, "other-tenant"), rows);
  const others = rows.map(row => ({ ...row, entityId: "other-owner" }));
  assert.deepEqual(projectReviewedAstecPromoterTrades(others, scope.tenantId), others);
});
test("Approved sales cannot be edited, deleted or replayed; later incremental trades remain allowed", () => {
  rows.forEach(row => {
    assert(reviewedAstecPromoterMutationBlocked(row, "update"));
    assert(reviewedAstecPromoterMutationBlocked(row, "delete"));
    assert(reviewedAstecPromoterMutationBlocked(row, "create"));
  });
  assert(!reviewedAstecPromoterMutationBlocked({
    ...rows[0], entityId: scope.entityId, contractNoteImportId: "new-note", tradeDate: "2026-10-11",
  }, "create"));
});
