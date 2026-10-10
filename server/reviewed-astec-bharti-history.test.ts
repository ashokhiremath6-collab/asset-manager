import { test } from "node:test";
import assert from "node:assert/strict";
import { astecIsinReceipts, astecIsinSwap, projectReviewedAstecIsins } from "./reviewed-astec-isin-swap";
import { astecBhartiReview as scope, projectReviewedAstecBhartiHistory as project, reviewedAstecBhartiMutationBlocked as blocked } from "./reviewed-astec-bharti-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const raw: any[] = astecIsinReceipts.map(([id, name, isin, , quantity, amount]) => ({
  ...astecIsinSwap, id, name, isin, quantity, amount: Math.fround(amount),
  entityName: "Astec Crop Care Pvt Ltd", currency: "INR", contractNoteImportId: astecIsinSwap.noteId,
  action: "BUY", tradeDate: scope.buyDate, rawSourceText: name, entryMode: "HISTORY_ONLY",
}));
const rows = projectReviewedAstecIsins(raw, scope.tenantId);
test("five actual purchases plus one reported sale reconcile to zero; Nifty and source cash are unchanged", () => {
  const original = structuredClone(rows);
  const result = project(rows, scope.tenantId);
  const bharti = result.filter(row => row.isin === scope.isin);
  assert.equal(bharti.length, 6);
  assert.equal(bharti.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity : -row.quantity), 0), 0);
  assert.equal(bharti.find(row => row.action === "SELL")!.amount, 530 * 1934.90);
  assert.equal(bharti.find(row => row.action === "SELL")!.evidenceJson.cashBasis, "REPORTED_UNIT_PRICE");
  assert.deepEqual(rows, original);
  rows.forEach(row => assert.equal(result.find(item => item.id === row.id)!.amount, row.amount));
  assert.deepEqual(result.filter(row => row.isin !== scope.isin), rows.filter(row => row.isin !== scope.isin));
  assert.deepEqual(project(result, scope.tenantId), result);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: bharti, terminalDate: scope.throughDate });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
});
test("an existing identical sale is reused, not duplicated; other owners and subsequent trades stay separate", () => {
  const sale = project(rows, scope.tenantId).find(row => row.action === "SELL")!;
  const stored = { ...sale, id: "existing-sale", sourceReference: "BROKER" };
  assert.equal(project([...rows, stored], scope.tenantId).filter(row => row.action === "SELL").length, 1);
  const other = { ...sale, id: "other-owner", entityId: "other-owner" };
  assert.deepEqual(project([...rows, other], scope.tenantId).find(row => row.id === other.id), other);
  const later = { ...rows[0], id: "later", contractNoteImportId: "later-note", tradeDate: "2026-10-11" };
  assert.deepEqual(project([...rows, later], scope.tenantId).find(row => row.id === later.id), later);
  assert.deepEqual(project(rows, "other-tenant"), rows);
});
test("missing, changed or reversed evidence blocks closure instead of inventing a purchase", () => {
  for (const altered of [
    rows.slice(1), rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 }),
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }],
  ]) {
    const result = project(altered, scope.tenantId);
    assert(!result.some(row => row.id === scope.saleId));
    assert(result.filter(row => row.isin === scope.isin).every(row => row.positionLinkBlocked));
  }
  const sale = project(rows, scope.tenantId).find(row => row.action === "SELL")!;
  assert(project([...rows, { ...sale, amount: sale.amount - 100 }], scope.tenantId)
    .filter(row => row.isin === scope.isin).every(row => row.positionLinkBlocked));
});
test("accepted fills and reported sale are protected; new subsequent transactions remain incremental", () => {
  const result = project(rows, scope.tenantId).filter(row => row.isin === scope.isin);
  result.forEach(row => assert(blocked(row, "delete") && blocked(row, "update")));
  assert(blocked({ ...result[0], id: "duplicate", contractNoteImportId: null }, "create"));
  assert(blocked({ tenantId: scope.tenantId, reversalOfTransactionId: scope.saleId }, "create"));
  assert(!blocked({ ...result[0], id: "future", tradeDate: "2026-10-11" }, "create"));
});
