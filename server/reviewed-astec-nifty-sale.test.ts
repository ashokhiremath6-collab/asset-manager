import { test } from "node:test";
import assert from "node:assert/strict";
import { astecNiftySaleReview as scope, projectReviewedAstecNiftySale as project, reviewedAstecNiftySaleMutationBlocked as blocked } from "./reviewed-astec-nifty-sale";
const rows = Array.from({ length: 10 }, (_, index) => ({
  id: `fill-${index}`, tenantId: scope.tenantId, portfolioId: scope.portfolioId,
  entityId: scope.originalEntityId, entityName: "Ashok Hiremath", appliedHoldingId: null,
  contractNoteImportId: scope.noteId, isin: scope.isin, currency: "INR",
  action: "SELL", tradeDate: scope.date, quantity: 2632, amount: 700000,
}));
// Keep the residual below the REAL precision boundary used by the receipt guard.
rows[8].amount = 1050000;
rows[9].amount = scope.cash - 8 * 700000 - rows[8].amount;
test("approved sale moves to Astec exactly once without changing quantities, money or source rows", () => {
  const result = project(rows, scope.tenantId);
  assert(result.every(row => row.entityId === scope.entityId));
  assert.equal(result.reduce((sum, row) => sum + row.quantity, 0), 26320);
  assert.equal(result.reduce((sum, row) => sum + row.amount, 0), scope.cash);
  rows.forEach((row, index) => {
    assert.equal(row.entityId, scope.originalEntityId);
    assert.equal(result[index].tradeDate, row.tradeDate);
    assert.equal(result[index].amount, row.amount);
    assert.equal((result[index] as any).reviewedOriginalScope.entityId, scope.originalEntityId);
    assert(blocked(row));
  });
  assert.deepEqual(project(result, scope.tenantId), result);
  assert.equal(result.length, rows.length, "no missing purchases or sales are created");
});
test("unrelated owners, tenants and future notes remain untouched", () => {
  assert.deepEqual(project(rows, "another-tenant"), rows);
  const future = { ...rows[0], contractNoteImportId: "new-note", tradeDate: "2026-10-12" };
  assert.deepEqual(project([future], scope.tenantId), [future]);
  assert(!blocked(future));
  const otherOwner = rows.map(row => ({ ...row, entityId: "another-owner" }));
  const result = project(otherOwner, scope.tenantId);
  assert(result.every(row => row.entityId === "another-owner" && (row as any).positionLinkBlocked));
});
test("incomplete, changed or reversed receipts fail closed without reassigning the sale", () => {
  for (const altered of [
    rows.slice(1),
    rows.map((row, index) => index ? row : { ...row, quantity: 2633 }),
    rows.map((row, index) => index ? row : { ...row, amount: row.amount + 100 }),
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }],
  ]) {
    const result = project(altered, scope.tenantId);
    assert(result.every(row => row.entityId === scope.originalEntityId && (row as any).positionLinkBlocked));
  }
});
