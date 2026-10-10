import { test } from "node:test";
import assert from "node:assert/strict";
import { astecIsinSwap as scope, astecIsinReceipts as receipts, projectReviewedAstecIsins as project, reviewedAstecIsinMutationBlocked as blocked } from "./reviewed-astec-isin-swap";
const rows = receipts.map(([id, name, isin, , quantity, amount]) => ({
  tenantId: scope.tenantId, entityId: scope.entityId, portfolioId: scope.portfolioId,
  contractNoteImportId: scope.noteId, id, name, isin, quantity, amount: Math.fround(amount),
  action: "BUY", tradeDate: "2026-03-06", currency: "INR", rawSourceText: `Broker evidence: ${name}`,
}));
test("only seven approved ISINs change; economics and raw evidence remain immutable", () => {
  const result = project(rows, scope.tenantId);
  result.forEach((row, i) => assert.deepEqual(row, { ...rows[i], isin: receipts[i][3], reviewedIsinCorrection: (row as any).reviewedIsinCorrection }));
  assert.equal(result.filter(row => row.isin === "INF204KB14I2").reduce((sum, row) => sum + row.quantity, 0), 3580);
  assert.equal(result.filter(row => row.isin === "INE397D01024").reduce((sum, row) => sum + row.quantity, 0), 530);
  assert.equal(rows[0].isin, "INF204KB14I2");
  assert.deepEqual(project(result, scope.tenantId), result);
});
test("other owners, notes and future trades are untouched; approved rows are protected", () => {
  assert.deepEqual(project(rows, "other-tenant"), rows);
  const other = rows.map(row => ({ ...row, entityId: "another-owner" }));
  assert.deepEqual(project(other, scope.tenantId), other);
  rows.forEach(row => assert(blocked(row)));
  assert(!blocked({ ...rows[0], id: "future-fill", contractNoteImportId: "future-note" }));
});
test("missing, changed, duplicated or reversed evidence blocks rather than partly swapping identities", () => {
  for (const altered of [
    rows.slice(1),
    rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 }),
    [rows[0], ...rows],
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }],
  ]) {
    const result = project(altered, scope.tenantId);
    result.filter(row => rows.some(original => original.id === row.id)).forEach(row => assert.equal((row as any).positionLinkBlocked, true));
    assert.deepEqual(result.map(row => row.isin), altered.map(row => row.isin));
  }
});
