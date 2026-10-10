import { test } from "node:test";
import assert from "node:assert/strict";
import { astecGmrReview as scope, projectReviewedAstecGmrHistory as project, reviewedAstecGmrMutationBlocked as blocked } from "./reviewed-astec-gmr-history";
import { gmrReview as ash, projectReviewedGmrHistory as ashProject, reviewedGmrHolding, reviewedGmrPositionBlocked } from "./reviewed-gmr-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: any[] = ash.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  tenantId: ash.tenantId, portfolioId: ash.portfolioId, entityId: ash.entityId, entityName: "Ashok Hiremath",
  isin: ash.isin, currency: "INR", id: `${note.id}:${i}`, name: "GMR Airports", entryMode: "HISTORY_ONLY",
  contractNoteImportId: note.id, action: note.action, tradeDate: note.date,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1))
    : i === 1 ? Math.fround(note.cash - Math.fround(note.cash - (note.count - 1)) - (note.count - 2)) : 1,
})));
const pipeline = (input: any[]) => project(ashProject(input, scope.tenantId), scope.tenantId);
test("Astec's 156 existing purchases are reassigned once and the 2026 full sale closes at zero", () => {
  const before = JSON.stringify(rows);
  const result = pipeline(rows);
  const astec = result.filter(row => row.entityId === scope.entityId);
  assert.equal(astec.length, 157);
  assert.deepEqual(astec.filter(row => row.action === "BUY").map(row => [row.id, row.quantity, row.amount]),
    rows.filter(row => row.contractNoteImportId === scope.noteId).map(row => [row.id, row.quantity, row.amount]));
  assert(astec.every(row => !row.reconciliationLockExcluded && !row.positionLinkBlocked));
  assert.equal(astec.find(row => row.action === "SELL")!.tradeDate, "2026-08-07");
  assert.equal(astec.find(row => row.action === "SELL")!.amount, 5751000);
  const position = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: astec, terminalDate: scope.throughDate }).currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(typeof position.xirrPct, "number");
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(pipeline(result), result);
  astec.forEach(row => assert(blocked(row, "delete")));
});
test("Ashok's independent 52,600-share history and cash remain unchanged", () => {
  const original = ashProject(rows, scope.tenantId).filter(row => !row.reconciliationLockExcluded);
  const result = pipeline(rows).filter(row => row.entityId === ash.entityId);
  assert.deepEqual(result, original);
  const position = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: result, terminalDate: scope.throughDate }).currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
});
test("the exact stale Astec holding is removed from current views without deleting evidence or new positions", () => {
  const holding = { id: scope.holdingId, entityId: scope.entityId, isin: "", currency: "INR", quantity: 54000, currentValue: 5000000 };
  const corrected = reviewedGmrHolding(holding);
  assert.equal(corrected.quantity, 0);
  assert.equal(corrected.currentValue, 0);
  assert(corrected.rawRowJson.__removedDirectStock);
  assert.equal(holding.quantity, 54000);
  assert(reviewedGmrPositionBlocked(scope.tenantId, holding, { quantity: 54000 }));
  assert(!reviewedGmrPositionBlocked("other-tenant", holding, { quantity: 54000 }));
  const replacement = { ...holding, id: "new-holding" };
  assert.deepEqual(reviewedGmrHolding(replacement), replacement);
});
test("missing, changed, duplicate or reversed receipts fail closed; unrelated rows and future entries are unaffected", () => {
  for (const input of [rows.slice(1), [...rows, rows[0]], rows.map((row, i) => i ? row : { ...row, amount: row.amount + 50 }),
    [...rows, { ...rows[0], id: "reversal", reversalOfTransactionId: rows[0].id }]]) {
    assert(!pipeline(input).some(row => row.id === scope.saleId));
  }
  assert.deepEqual(project(rows, "other-tenant"), rows);
  const future = { ...rows[0], id: "future", entityId: scope.entityId, contractNoteImportId: "new-note", tradeDate: "2026-10-11" };
  assert.deepEqual(pipeline([...rows, future]).find(row => row.id === future.id), future);
  assert(!blocked(future, "create"));
});
