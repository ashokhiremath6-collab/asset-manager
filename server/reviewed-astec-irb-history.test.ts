import { test } from "node:test";
import assert from "node:assert/strict";
import { astecIrbReview as review, projectReviewedClosedSgHistory, reviewedSgMutationBlocked, reviewedSgPositionMutationBlocked } from "./reviewed-closed-sg-history";

const rows: Array<Record<string, any>> = review.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  tenantId: review.tenantId, portfolioId: review.portfolioId, entityId: review.entityId,
  currency: "INR", isin: review.isin, contractNoteImportId: note.id,
  id: `${note.id}:${i}`, action: note.action, tradeDate: note.date,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1) * Math.fround(note.cash / note.count))
    : Math.fround(note.cash / note.count),
})));

test("Astec approved four-note history links once, closes at zero and preserves original cash", () => {
  const linked = projectReviewedClosedSgHistory(rows);
  assert.equal(linked.length, 1203);
  assert(linked.every(row => row.positionLinkHistorical && !row.positionLinkBlocked));
  assert.equal(new Set(linked.map(row => row.positionHistoryKey)).size, 1);
  assert.equal(linked.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity : -row.quantity), 0), 0);
  linked.forEach((row, i) => assert.equal(row.amount, rows[i].amount));
  assert.deepEqual(projectReviewedClosedSgHistory(linked), linked);
});

test("Astec missing or altered evidence fails closed; other owners remain untouched", () => {
  assert(projectReviewedClosedSgHistory(rows.slice(1)).every(row => row.positionLinkBlocked));
  const changed = rows.map((row, i) => i === 0 ? { ...row, quantity: row.quantity + 1 } : row);
  assert(projectReviewedClosedSgHistory(changed).every(row => row.positionLinkBlocked));
  const foreign = rows.map(row => ({ ...row, entityId: "another-owner" }));
  assert.deepEqual(projectReviewedClosedSgHistory(foreign), foreign);
});

test("Astec approved trades and holding identities are protected; genuinely later trades remain incremental", () => {
  for (const row of rows) {
    assert(reviewedSgMutationBlocked(row, "update"));
    assert(reviewedSgMutationBlocked(row, "delete"));
    assert(reviewedSgMutationBlocked(row, "create"));
  }
  assert(!reviewedSgMutationBlocked({ ...rows[0], tradeDate: "2026-10-11", contractNoteImportId: "new-note" }, "create"));
  assert(reviewedSgPositionMutationBlocked(review.tenantId, { id: review.holdingIds[0], quantity: 94949 }, { quantity: 0 }));
});
