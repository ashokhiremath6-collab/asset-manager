import { test } from "node:test";
import assert from "node:assert/strict";
import { gmrReview as scope, projectReviewedGmrHistory as project, reviewedGmrHolding, reviewedGmrMutationBlocked, reviewedGmrPositionBlocked } from "./reviewed-gmr-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = scope.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  ...scope, currency: "INR", id: `${note.id}:${i}`, name: "GMR Airports", entryMode: "HISTORY_ONLY",
  contractNoteImportId: note.id, action: note.action, tradeDate: note.date,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1))
    : i === 1 ? Math.fround(note.cash - Math.fround(note.cash - (note.count - 1)) - (note.count - 2)) : 1,
})));
test("approved GMR closes at zero and uses only the genuine dated broker cycle", () => {
  const before = JSON.stringify(rows);
  const result = project(rows, scope.tenantId);
  assert.equal(result.filter(row => row.reconciliationLockExcluded).length, 156);
  const active = result.filter(row => !row.reconciliationLockExcluded);
  assert.equal(active.length, 169);
  assert.equal(active.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity : -row.quantity), 0), 0);
  assert.deepEqual(result.map(row => [row.id, row.amount, row.quantity, row.tradeDate]), rows.map(row => [row.id, row.amount, row.quantity, row.tradeDate]));
  const position = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: scope.throughDate }).currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.equal(position.flows.length, 2);
  assert.equal(typeof position.xirrPct, "number");
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(project(result, scope.tenantId), result);
});
test("stale holdings close without rewriting originals; other owners and new positions are untouched", () => {
  const holding = { id: scope.holdingIds[0], entityId: scope.entityId, isin: scope.isin, quantity: 52600, currentValue: 5000000, purchaseValue: 4986961.35 };
  assert.equal(reviewedGmrHolding(holding).quantity, 0);
  assert.equal(reviewedGmrHolding(holding).currentValue, 0);
  assert.equal(holding.quantity, 52600);
  assert.deepEqual(reviewedGmrHolding({ ...holding, id: "new-position" }), { ...holding, id: "new-position" });
  assert.deepEqual(reviewedGmrHolding({ ...holding, entityId: "other-owner" }), { ...holding, entityId: "other-owner" });
  assert(reviewedGmrPositionBlocked(scope.tenantId, holding, { quantity: 52600 }));
});
test("history protection fails closed on changed receipts and permits subsequent trades", () => {
  assert(project(rows.slice(1), scope.tenantId).every(row => row.positionLinkBlocked));
  assert.deepEqual(project(rows, "other-tenant"), rows);
  rows.forEach(row => assert(reviewedGmrMutationBlocked(row, "delete")));
  assert(reviewedGmrMutationBlocked({ ...rows[0], contractNoteImportId: null }, "create"));
  assert(!reviewedGmrMutationBlocked({ ...rows[0], contractNoteImportId: "new-note", tradeDate: "2026-10-11" }, "create"));
});
