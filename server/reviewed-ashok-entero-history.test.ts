import { test } from "node:test";
import assert from "node:assert/strict";
import { ashEnteroReview as scope, projectReviewedAshokEnteroHistory as project,
  reviewedAshokEnteroMutationBlocked as blocked } from "./reviewed-ashok-entero-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = scope.sales.flatMap((note, n) => Array.from({ length: note.count }, (_, i) => ({
  id: `${n}-${i}`, tenantId: scope.tenantId, portfolioId: scope.portfolioId,
  entityId: n ? scope.entityId : null, entityName: n ? "Ashok Hiremath" : null,
  isin: scope.isin, currency: "INR", action: "SELL", tradeDate: note.date,
  contractNoteImportId: note.id, quantity: i ? 1 : note.units - note.count + 1,
  amount: i === 0 ? Math.floor(note.cash / 1000) * 1000 : i === note.count - 1
    ? note.cash - Math.floor(note.cash / 1000) * 1000 - note.count + 2 : 1,
  price: note.reportedPrice, name: "Entero Healthcare Solutions Ltd", entryMode: "HISTORY_ONLY",
})));
test("four supplied purchases reconcile retained broker sales to zero without changing cash or duplicating trades", () => {
  const result = project(rows, scope.tenantId);
  assert.equal(result.length, 42);
  assert(result.filter(row => row.action === "SELL").every(row => row.entityId === scope.entityId && row.tradeDate === scope.saleDate));
  assert.deepEqual(result.filter(row => row.action === "SELL").map(row => row.amount), rows.map(row => row.amount));
  assert.deepEqual(result.filter(row => row.action === "BUY").map(row => [row.tradeDate, row.quantity, row.price]),
    scope.purchases.map(row => [row.date, row.quantity, row.price]));
  assert.deepEqual(project(result, scope.tenantId), result);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: scope.throughDate });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
});
test("Astec, other tenants and later new purchases remain untouched", () => {
  const astec = { ...rows[0], id: "astec", entityId: "astec", contractNoteImportId: "astec-note", action: "BUY" };
  const future = { ...rows[0], id: "future", entityId: scope.entityId, contractNoteImportId: "future-note", tradeDate: "2026-10-11", action: "BUY" };
  assert.deepEqual(project([...rows, astec, future], scope.tenantId).filter(row => ["astec", "future"].includes(row.id)), [astec, future]);
  assert.deepEqual(project(rows, "another-tenant"), rows);
  assert(!blocked(astec, "update") && !blocked(future, "create"));
});
test("missing, altered, duplicated or reversed receipts fail closed", () => {
  for (const altered of [rows.slice(1), [...rows, rows[0]],
    rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 }),
    [...rows, { ...rows[0], id: "reverse", reversalOfTransactionId: rows[0].id }],
    [...rows, { ...rows[0], id: "unexpected-buy", entityId: scope.entityId, action: "BUY", contractNoteImportId: null }],
  ]) {
    const result = project(altered, scope.tenantId);
    assert(!result.some(row => row.id.startsWith("reviewed-ashok-entero-buy:")));
    assert(result.filter(row => row.entityId === scope.entityId || row.contractNoteImportId === scope.sales[0].id)
      .every(row => row.positionLinkBlocked));
  }
});
test("accepted purchases and both previously assigned and unassigned sales are mutation protected", () => {
  project(rows, scope.tenantId).forEach(row => assert(blocked(row, "delete") && blocked(row, "update")));
  rows.forEach(row => assert(blocked(row, "delete")));
  assert(blocked({ tenantId: scope.tenantId, reversalOfTransactionId: "reviewed-ashok-entero-buy:2025-06-12" }, "create"));
});
