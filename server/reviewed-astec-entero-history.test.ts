import { test } from "node:test";
import assert from "node:assert/strict";
import { astecEnteroReview as scope, projectReviewedAstecEnteroHistory as project,
  reviewedAstecEnteroMutationBlocked as blocked, isReviewedAstecEnteroExitedHolding as exited } from "./reviewed-astec-entero-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";

const rows: any[] = Array.from({ length: scope.fillCount }, (_, i) => ({
  tenantId: scope.tenantId, entityId: scope.entityId, portfolioId: scope.portfolioId,
  currency: "INR", isin: scope.isin, contractNoteImportId: scope.noteId, id: `receipt-${i}`,
  action: "BUY", tradeDate: scope.sourceDate, quantity: i ? 1 : 5542,
  amount: i === 0 ? 6972000 : i === 188 ? 267.720703125 : 1,
  price: scope.reportedPurchasePrice, name: "Entero Healthcare Solutions Ltd", entryMode: "HISTORY_ONLY",
}));
test("retains 189 original purchase fills, corrects only their date, and closes 5,730 shares once", () => {
  const original = structuredClone(rows);
  const result = project(rows, scope.tenantId);
  assert.equal(result.length, 190);
  const buys = result.filter(row => row.action === "BUY");
  assert(buys.every(row => row.tradeDate === scope.purchaseDate && row.reviewedOriginalTradeDate === scope.sourceDate));
  assert.deepEqual(buys.map(row => [row.id, row.quantity, row.amount]), rows.map(row => [row.id, row.quantity, row.amount]));
  assert.equal(result.find(row => row.action === "SELL")!.amount, 7062282.30);
  assert.deepEqual(rows, original);
  assert.deepEqual(project(result, scope.tenantId), result);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: scope.throughDate });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
});
test("matching saved sale is reused; other owners, tenants and later purchases remain separate", () => {
  const sale = project(rows, scope.tenantId).find(row => row.action === "SELL")!;
  assert.equal(project([...rows, { ...sale, id: "broker-sale" }], scope.tenantId).length, 190);
  const other = { ...sale, id: "ashok-sale", entityId: "ashok" };
  assert.deepEqual(project([...rows, other], scope.tenantId).find(row => row.id === other.id), other);
  const later = { ...rows[0], id: "new-purchase", contractNoteImportId: "new-note", tradeDate: "2026-10-11" };
  assert.deepEqual(project([...rows, later], scope.tenantId).find(row => row.id === later.id), later);
  assert.deepEqual(project(rows, "another-tenant"), rows);
});
test("incomplete, changed, duplicated and superseded source receipts fail closed", () => {
  for (const altered of [
    rows.slice(1), [...rows, rows[0]],
    rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 }),
    [...rows, { ...rows[0], id: "correction", correctionOfTransactionId: rows[0].id }],
  ]) {
    const result = project(altered, scope.tenantId);
    assert(!result.some(row => row.id === scope.saleId));
    assert(result.every(row => row.positionLinkBlocked));
  }
});
test("accepted history is protected, but genuine subsequent purchases are allowed", () => {
  project(rows, scope.tenantId).forEach(row => assert(blocked(row, "update") && blocked(row, "delete")));
  assert(blocked({ ...rows[0], id: "duplicate", contractNoteImportId: null }, "create"));
  assert(blocked({ tenantId: scope.tenantId, reversalOfTransactionId: scope.saleId }, "create"));
  assert(!blocked({ ...rows[0], id: "future", contractNoteImportId: "new-note", tradeDate: "2026-10-11" }, "create"));
});
test("current snapshot excludes only the approved exited holding, retaining other owners and replacement positions", () => {
  const holding = { id: scope.holdingId, entityId: scope.entityId, quantity: scope.units };
  assert(exited(holding, scope.tenantId));
  assert(!exited({ ...holding, entityId: "ashok" }, scope.tenantId));
  assert(!exited({ ...holding, id: "new-position" }, scope.tenantId));
  assert(!exited(holding, "other-tenant"));
  const replacement = { ...holding, id: "new-position" };
  const selected = selectDashboardSnapshotForScope({ id: scope.holdingPortfolioId, entityId: null },
    [{ latest: { id: "snapshot", asOfDate: "08-Mar-2026" }, holdings: [holding, replacement] }], null, false);
  assert.deepEqual(selected!.holdings, [replacement]);
});
