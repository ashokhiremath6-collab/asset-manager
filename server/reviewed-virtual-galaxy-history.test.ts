import { test } from "node:test";
import assert from "node:assert/strict";
import { fullHistoryScope as scope, virtualGalaxyHistory as history,
  projectReviewedFullStockHistories as project, reviewedFullHistoryMutationBlocked as blocked } from "./reviewed-full-stock-histories";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = history.brokerReceipts.flatMap((note, n) =>
  Array.from({ length: note.count }, (_, i) => ({
    ...scope, id: `sale-${n}-${i}`, name: history.name, currency: "INR", isin: history.isin,
    contractNoteImportId: note.id, action: "SELL", tradeDate: note.date, entryMode: "HISTORY_ONLY",
    quantity: i ? 1 : note.units - note.count + 1,
    amount: i === 0 ? Math.floor(note.cash / 10000) * 10000 : i === note.count - 1
      ? note.cash - Math.floor(note.cash / 10000) * 10000 - note.count + 2 : 1,
  })));
const virtual = (items: any[]) => items.filter(row => row.isin === history.isin);
test("all four supplied purchases and nineteen actual sale fills reconcile once to zero", () => {
  const result = virtual(project(rows, scope.tenantId));
  assert.equal(result.length, 23);
  assert.deepEqual(result.filter(row => row.action === "BUY").map(row => [row.tradeDate, row.quantity, row.price]),
    [["2025-06-18",19000,178.90],["2025-06-19",18000,170.18],["2025-06-20",40000,170.26],["2025-06-24",56000,175.43]]);
  assert.deepEqual(result.filter(row => row.action === "SELL").map(row => [row.id, row.amount]),
    rows.map(row => [row.id, row.amount]));
  assert.deepEqual(virtual(project(result, scope.tenantId)), result);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: "2026-10-10" });
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.ledgerQuantity, 0);
  result.forEach(row => assert(blocked(row, "update") && blocked(row, "delete")));
});
test("missing, changed, duplicated and reversed receipts cannot silently reconstruct an exit", () => {
  assert.deepEqual(virtual(project([], scope.tenantId)), []);
  for (const changed of [rows.slice(1), [...rows, rows[0]],
    rows.map((row, i) => i ? row : { ...row, amount: row.amount + 50 }),
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }],
  ]) {
    const result = virtual(project(changed, scope.tenantId));
    assert(!result.some(row => row.action === "BUY"));
    assert(result.every(row => row.positionLinkBlocked));
  }
});
test("different owners, tenants and genuine later transactions remain unchanged", () => {
  assert.deepEqual(project(rows, "other-tenant"), rows);
  const other = { ...rows[0], id: "other", entityId: "another-owner" };
  const later = { ...rows[0], id: "later", action: "BUY", tradeDate: "2026-10-11", contractNoteImportId: "new-note" };
  const result = virtual(project([...rows, other, later], scope.tenantId));
  assert.deepEqual(result.find(row => row.id === other.id), other);
  assert.deepEqual(result.find(row => row.id === later.id), later);
  assert(!blocked(later, "create"));
});
