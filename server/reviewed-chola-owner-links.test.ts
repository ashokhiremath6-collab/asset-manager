import { test } from "node:test";
import assert from "node:assert/strict";
import { cholaOwnerReview as scope, projectReviewedCholaOwnerTrades, reviewedCholaOwnerMutationBlocked } from "./reviewed-chola-owner-links";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: Array<Record<string, any>> = scope.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  ...scope, entityId: null, currency: "INR", id: `${note.id}:${i}`,
  contractNoteImportId: note.id, action: "SELL", tradeDate: note.date, appliedHoldingId: null,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === 0 ? Math.fround(note.cash - (note.count - 1) * Math.fround(note.cash / note.count))
    : Math.fround(note.cash / note.count),
})));
test("November manual sales and their 299 broker fills are counted once, retaining 9,338 shares", () => {
  const manual = scope.manualSales.map(sale => ({
    id: sale.id, tenantId: scope.tenantId, entityId: scope.entityId, portfolioId: scope.portfolioId,
    currency: "INR", isin: scope.isin, name: "Cholamandalam Financial Holdings",
    action: "SELL", tradeDate: sale.date, quantity: sale.units, amount: sale.cash,
    appliedHoldingId: scope.positionId,
  }));
  const purchase = { ...manual[0], id: "existing-purchase", action: "BUY",
    tradeDate: "2025-01-01", quantity: 15738, amount: 10000000 };
  const projected = projectReviewedCholaOwnerTrades([...rows, purchase, ...manual], scope.tenantId);
  assert.equal(projected.filter(row => row.reconciliationStatus === "MATCHED_EXISTING").length, 299);
  const report = buildDirectEquityCompleteHistory({
    holdings: [{ id: scope.positionId, portfolioId: scope.portfolioId, entityId: scope.entityId,
      currency: "INR", isin: scope.isin, companyName: "Cholamandalam Financial Holdings",
      quantity: 9338, currentValue: 10000000 }],
    ledgerRows: projected, terminalDate: "2026-10-09",
  });
  const position = report.currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.ledgerQuantity, 9338);
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  rows.forEach((row, i) => assert.equal(projected[i].amount, row.amount));
  assert.deepEqual(projected.slice(rows.length), [purchase, ...manual]);
  const changed = projectReviewedCholaOwnerTrades([...rows, ...manual.map(row => ({
    ...row, quantity: row.quantity + 1,
  }))], scope.tenantId);
  assert.equal(changed.filter(row => row.reconciliationStatus === "MATCHED_EXISTING").length, 0);
  for (const sale of manual) assert.equal(reviewedCholaOwnerMutationBlocked(sale, "delete"), true);
});
test("Both November sales acquire the approved owner/link without changing financial history", () => {
  const result = projectReviewedCholaOwnerTrades(rows, scope.tenantId);
  assert.equal(result.length, 299);
  assert.equal(result.reduce((sum, row) => sum + row.quantity, 0), 6400);
  result.forEach((row, i) => {
    assert.equal(row.entityId, scope.entityId);
    assert.equal(row.appliedHoldingId, scope.positionId);
    assert.equal(row.amount, rows[i].amount);
    assert.equal(row.quantity, rows[i].quantity);
    assert.equal(row.tradeDate, rows[i].tradeDate);
    assert.equal(row.reviewedOriginalScope.entityId, null);
  });
  assert.deepEqual(projectReviewedCholaOwnerTrades(result, scope.tenantId), result);
});
test("Missing/changed evidence is blocked and other owners remain unchanged", () => {
  assert(projectReviewedCholaOwnerTrades(rows.slice(1), scope.tenantId).every(row => row.positionLinkBlocked));
  const changed = rows.map((row, i) => i ? row : { ...row, amount: row.amount + 100 });
  assert(projectReviewedCholaOwnerTrades(changed, scope.tenantId).every(row => row.positionLinkBlocked));
  const others = rows.map(row => ({ ...row, entityId: "other-owner" }));
  assert.deepEqual(projectReviewedCholaOwnerTrades(others, scope.tenantId), others);
  assert.deepEqual(projectReviewedCholaOwnerTrades(rows, "other-tenant"), rows);
});
test("Approved broker sales cannot be edited/deleted/replayed; later trades remain incremental", () => {
  rows.forEach(row => {
    assert(reviewedCholaOwnerMutationBlocked(row, "update"));
    assert(reviewedCholaOwnerMutationBlocked(row, "delete"));
    assert(reviewedCholaOwnerMutationBlocked(row, "create"));
  });
  assert(!reviewedCholaOwnerMutationBlocked({
    ...rows[0], entityId: scope.entityId, contractNoteImportId: "new-note", tradeDate: "2026-10-11",
  }, "create"));
});
