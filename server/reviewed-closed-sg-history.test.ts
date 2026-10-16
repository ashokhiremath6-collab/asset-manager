import assert from "node:assert/strict";
import test from "node:test";
import { sgClosedScope, sgClosedReviews, projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { assertStockLedgerMutation, assertLockedStockPositionChange, StockHistoryLockedError } from "./stock-history-locks";
function fixture(scope = sgClosedScope): any[] {
  return Array.from({ length: scope.fillCount }, (_, index) => ({
    ...scope, id: `${scope.noteId}-fill-${index}`, contractNoteImportId: scope.noteId,
    name: scope.securityName, action: "SELL", tradeDate: scope.saleDate,
    quantity: index === scope.fillCount - 1 ? scope.quantity - scope.fillCount + 1 : 1,
    amount: index === 0 ? 1 + scope.netProceeds - Math.floor(scope.netProceeds)
      : index === scope.fillCount - 1 ? Math.floor(scope.netProceeds) - scope.fillCount + 1 : 1,
    price: 1, reconciliationStatus: "RECORDED_NEW", entryMode: "HISTORY_ONLY",
  }));
}
for (const scope of sgClosedReviews) {
test(`${scope.entityId}/${scope.isin}: opening evidence closes the sale; only a confirmed date supplies purchase cash flow`, () => {
  const raw = fixture(scope);
  const rows = projectReviewedClosedSgHistory(raw);
  assert.deepEqual(projectReviewedClosedSgHistory(rows), rows);
  assert.equal(raw[0].positionLinkHistorical, undefined);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: rows, terminalDate: "2026-10-10" });
  const position = report.currencies[0].securities[0];
  assert.equal(report.currencies[0].securities.length, 1);
  assert.deepEqual(position.quantityReconciliation, { ledgerQuantity: 0, currentQuantity: 0, difference: 0, status: "MATCHED" });
  assert.equal(position.openingPositionEvidence?.cost, scope.cost);
  assert.equal(position.openingPositionEvidence?.purchaseDate, scope.purchaseDate);
  if (["INE385F01024", "INE095N01031", "INE379A01028"].includes(scope.isin))
    assert.equal(position.openingPositionEvidence?.asOfDate, "2026-03-08");
  const sale = position.flows.find(flow => flow.date === scope.saleDate)!;
  assert.ok(Math.abs(sale.amount - scope.netProceeds) < 0.02);
  assert.equal(sale.sourceTransactionIds.length, scope.fillCount);
  if (scope.purchaseDate) {
    assert.equal(position.flows.length, 2);
    const purchase = position.flows.find(flow => flow.date === scope.purchaseDate)!;
    assert.equal(purchase.amount, -scope.cost);
    assert.equal(purchase.sourceTransactionIds.length, 1);
    const years = (Date.parse(scope.saleDate) - Date.parse(scope.purchaseDate)) / (365 * 86400000);
    const expected = (Math.pow(scope.netProceeds / scope.cost, 1 / years) - 1) * 100;
    assert.ok(position.xirrPct !== null && Math.abs(position.xirrPct - expected) < 0.01);
    assert.ok(!position.reconciliation.warnings.some(message => /Purchase date is missing/.test(message)));
  } else {
    assert.equal(position.xirrPct, null);
    assert.match(position.reconciliation.warnings.join(" "), /Purchase date is missing/);
    assert.equal(position.flows.length, 1);
    assert.ok(position.flows.every(flow => flow.amount > 0));
  }
});
test("missing or changed broker evidence fails closed and other owners are untouched", () => {
  const rows = fixture(scope);
  assert.ok(projectReviewedClosedSgHistory(rows.slice(1)).every(row => row.positionLinkBlocked));
  const changed = rows.map((row, index) => index ? row : { ...row, amount: row.amount + 10 });
  assert.ok(projectReviewedClosedSgHistory(changed).every(row => row.positionLinkBlocked));
  const other = rows.map(row => ({ ...row, entityId: "another-owner" }));
  assert.deepEqual(projectReviewedClosedSgHistory(other), other);
});
test("source edits, deletion, reversals, replays and opening changes are protected; new trades remain incremental", async () => {
  const row = fixture(scope)[0];
  await assert.rejects(assertStockLedgerMutation({}, row, "update"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, row, "delete"), StockHistoryLockedError);
  await assert.rejects(assertStockLedgerMutation({}, { ...row, id: "replay" }, "create"), StockHistoryLockedError);
  const tx = { execute: async () => {}, select: () => ({ from: () => ({
    where: () => Object.assign(Promise.resolve([row]), { orderBy: async () => [] }),
  }) }) };
  await assert.rejects(assertStockLedgerMutation(tx, { ...row, id: "reversal", entityId: "another-owner",
    tradeDate: "2026-10-11", reversalOfTransactionId: row.id }, "create"), StockHistoryLockedError);
  await assertStockLedgerMutation(tx, { ...row, id: "new-buy", action: "BUY", tradeDate: "2026-10-11" }, "create");
  await assert.rejects(assertLockedStockPositionChange({}, scope.tenantId,
    { id: scope.holdingIds[0], quantity: scope.quantity }, { quantity: 1 }), StockHistoryLockedError);
});
}
test("approved reviews remain separate by owner and security and cannot share their sale or opening cost", () => {
  const rows = projectReviewedClosedSgHistory(sgClosedReviews.flatMap(scope => fixture(scope)));
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: rows, terminalDate: "2026-10-10" });
  assert.equal(report.currencies[0].securities.length, sgClosedReviews.length);
  for (const scope of sgClosedReviews) {
    const position = report.currencies[0].securities.find(row => row.entityId === scope.entityId
      && row.openingPositionEvidence?.sourceHoldingIds[0] === scope.holdingIds[0])!;
    assert.equal(position.openingPositionEvidence?.cost, scope.cost);
    assert.equal(position.quantityReconciliation.status, "MATCHED");
    assert.equal(position.quantityReconciliation.currentQuantity, 0);
    assert.match(position.historyEvidenceNote!, new RegExp(scope.quantity.toLocaleString("en-IN")));
  }
});
test("incomplete evidence for one security cannot block another security on the same contract note", () => {
  const nbcc = sgClosedReviews.find(review => review.isin === "INE095N01031")!;
  const network = sgClosedReviews.find(review => review.isin === "INE870H01013")!;
  const rows = projectReviewedClosedSgHistory([...fixture(nbcc), ...fixture(network).slice(1)]);
  assert.ok(rows.filter(row => row.isin === nbcc.isin).every(row => row.positionLinkHistorical && !row.positionLinkBlocked));
  assert.ok(rows.filter(row => row.isin === network.isin).every(row => row.positionLinkBlocked && !row.positionLinkHistorical));
});
test("PCBL uses the approved June purchase and preserves all 98 genuine sale fills without rounding cash to the reported sale price", () => {
  const scope = sgClosedReviews.find(review => review.isin === "INE602A01031")!;
  const rows = projectReviewedClosedSgHistory(fixture(scope));
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: rows, terminalDate: scope.throughDate,
  }).currencies[0].securities[0];
  assert.equal(rows.length, 98);
  assert.equal(position.flows.find(flow => flow.date === "2025-06-12")!.amount, -(2500 * 408.61));
  assert.ok(Math.abs(position.flows.find(flow => flow.date === "2026-03-24")!.amount - 580852.7613372803) < 0.02);
  assert.equal(position.openingPositionEvidence?.purchaseCashBasis, "REPORTED_UNIT_PRICE");
  assert.match(position.historyEvidenceNote!, /reported purchase price/);
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.equal(typeof position.xirrPct, "number");
});
