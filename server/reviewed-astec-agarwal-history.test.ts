import { test } from "node:test";
import assert from "node:assert/strict";
import { astecAgarwalReview as scope, projectReviewedAstecAgarwalHistory as project,
  reviewedAstecAgarwalMutationBlocked as blocked } from "./reviewed-astec-agarwal-history";
import { projectReviewedFullStockHistories as ashBaseline } from "./reviewed-full-stock-histories";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = scope.sales.flatMap((note, n) => Array.from({ length: note.count }, (_, i) => ({
  id: `${n}-${i}`, tenantId: scope.tenantId, portfolioId: scope.portfolioId,
  entityId: n ? scope.entityId : scope.originalAshokId, entityName: n ? "Astec Crop Care Pvt Ltd" : "Ashok Hiremath",
  isin: scope.isin, currency: "INR", action: "SELL", tradeDate: note.date, contractNoteImportId: note.id,
  quantity: i ? 1 : note.units - note.count + 1, price: note.reportedPrice, name: "Dr Agarwals Eye Hospital Ltd.",
  amount: note.count === 1 ? note.cash : i === 0 ? Math.floor(note.cash / 10000) * 10000
    : i === note.count - 1 ? note.cash - Math.floor(note.cash / 10000) * 10000 - note.count + 2 : 1,
  entryMode: "HISTORY_ONLY", appliedHoldingId: null,
})));
test("five purchases and both original sales close Astec at zero, without changing broker cash", () => {
  const result = project(rows, scope.tenantId);
  assert.equal(result.length, 14);
  assert(result.every(row => row.entityId === scope.entityId));
  assert.deepEqual(result.filter(row => row.action === "SELL").map(row => row.amount), rows.map(row => row.amount));
  assert.deepEqual(result.filter(row => row.action === "BUY").map(row => [row.tradeDate, row.quantity, row.price]),
    scope.purchases.map(row => [row.date, row.quantity, row.price]));
  assert.deepEqual(project(result, scope.tenantId), result);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: "2026-10-10" });
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.ledgerQuantity, 0);
  result.forEach(row => assert(blocked(row, "update") && blocked(row, "delete")));
});
test("ownership repair runs before Ashok retirement and leaves his protected 188-share baseline unchanged", () => {
  const result = ashBaseline(project(rows, scope.tenantId), scope.tenantId);
  const astec = result.filter(row => row.entityId === scope.entityId);
  assert.equal(astec.filter(row => row.action === "SELL").reduce((sum, row) => sum + row.quantity, 0), 3026);
  assert(astec.filter(row => row.contractNoteImportId === scope.sales[0].id)
    .every(row => row.reviewedOriginalScope.entityId === scope.originalAshokId));
  assert.deepEqual(result.filter(row => row.entityId === scope.originalAshokId), ashBaseline([], scope.tenantId));
  assert.deepEqual(ashBaseline(project(result, scope.tenantId), scope.tenantId), result);
});
test("missing, altered, duplicated and reversed receipts fail closed; other tenants and future trades are unaffected", () => {
  for (const altered of [rows.slice(1), [...rows, rows[0]],
    rows.map((row, i) => i ? row : { ...row, amount: row.amount + 50 }),
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }],
  ]) assert(!project(altered, scope.tenantId).some(row => row.action === "BUY"));
  assert.deepEqual(project(rows, "other-tenant"), rows);
  const future = { ...rows[8], id: "future", action: "BUY", tradeDate: "2026-10-11", contractNoteImportId: "future-note" };
  assert.deepEqual(project([...rows, future], scope.tenantId).find(row => row.id === future.id), future);
  assert(!blocked(future, "create"));
  assert(blocked(rows[0], "delete"));
});
