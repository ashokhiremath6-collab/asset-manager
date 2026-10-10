import { test } from "node:test";
import assert from "node:assert/strict";
import { jyotiReview as s, projectReviewedJyotiHistory, reviewedJyotiMutationBlocked, isReviewedJyotiExitedHolding } from "./reviewed-jyoti-history";
const rows: Array<Record<string, any>> = s.notes.flatMap(n => Array.from({ length: n.count }, (_, i) => ({
  ...s, currency: "INR", entityId: n.action === "BUY" ? null : s.entityId,
  id: `${n.id}:${i}`, contractNoteImportId: n.id, action: n.action, tradeDate: n.date,
  quantity: i ? 1 : 46000 - n.count + 1,
  amount: i ? Math.fround(n.cash / n.count) : Math.fround(n.cash - (n.count - 1) * Math.fround(n.cash / n.count)),
})));
rows.push({ ...s, id: s.manualId, currency: "INR", action: "BUY", quantity: 46000, amount: 679420, tradeDate: "2025-10-16" });
test("Approved broker purchase and sale close at zero; manual purchase stays as excluded audit evidence", () => {
  const result = projectReviewedJyotiHistory(rows, s.tenantId);
  const active = result.filter(r => !r.reconciliationLockExcluded);
  assert.equal(active.reduce((sum, r) => sum + (r.action === "BUY" ? r.quantity : -r.quantity), 0), 0);
  assert(result.every(r => r.positionLinkHistorical && !r.positionLinkBlocked));
  result.forEach((r, i) => assert.equal(r.amount, rows[i].amount));
  assert.deepEqual(projectReviewedJyotiHistory(result, s.tenantId), result);
  assert(projectReviewedJyotiHistory(rows.slice(1), s.tenantId).every(r => r.positionLinkBlocked));
  rows.forEach(r => assert(reviewedJyotiMutationBlocked(r, "delete")));
  assert(!reviewedJyotiMutationBlocked({ ...rows[0], contractNoteImportId: "new", entityId: s.entityId, tradeDate: "2026-10-11" }, "create"));
  assert(isReviewedJyotiExitedHolding({ id: s.holdingIds[0], entityId: s.entityId }, s.tenantId));
  assert(!isReviewedJyotiExitedHolding({ id: s.holdingIds[0], entityId: "other" }, s.tenantId));
});
