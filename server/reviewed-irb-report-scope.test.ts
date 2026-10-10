import test from "node:test";
import assert from "node:assert/strict";
import { astecIrbReview as scope, projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { selectDirectStockReportRows } from "./direct-stock-report-scope";
import { buildDirectEquityCompleteHistory, selectEffectiveDirectEquityLedgerRows, type DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";

const rows: Array<DirectEquityLedgerRow & { tenantId: string }> = scope.notes.flatMap(note => Array.from({ length: note.count }, (_, i) => ({
  id: `${note.id}:${i}`, tenantId: scope.tenantId, portfolioId: scope.portfolioId,
  entityId: scope.entityId, entityName: "Astec Crop Care Pvt Ltd", currency: scope.currency,
  isin: scope.isin, name: "IRB INVIT FUND", contractNoteImportId: note.id,
  action: note.action, tradeDate: note.date,
  quantity: i === 0 ? note.units - note.count + 1 : 1,
  amount: i === note.count - 1
    ? Math.fround(note.cash - (note.count - 1) * Math.fround(note.cash / note.count))
    : Math.fround(note.cash / note.count),
  reconciliationStatus: "RECORDED_NEW",
})));
const key = `isin:${scope.isin}`;
const owningBook = { id: "reviewed-alternatives-book", tenantId: scope.tenantId, type: "ALTERNATIVES" };
const source = { id: scope.holdingIds[0], entityId: scope.entityId, isin: scope.isin, currency: scope.currency };
const notes = scope.notes.map(note => ({
  id: note.id, tenantId: scope.tenantId, portfolioId: scope.portfolioId, tradeDate: note.date,
  entityName: "Astec Crop Care Pvt Ltd", holdingApplicationStatus: note.id === scope.notes[2].id ? "APPLIED" : "NOT_APPLIED",
  holdingsAppliedAt: note.id === scope.notes[2].id ? "2026-09-17" : null,
  holdingApplicationJson: note.id === scope.notes[2].id ? {
    linkedSources: [{ key, family: "equity_holding", holdingId: source.id, portfolioId: owningBook.id, before: source }],
    sourceSelections: [{ key, family: "equity_holding", holdingId: source.id }],
    changes: [{ key, action: "SELL", currency: scope.currency }],
  } : null,
}));

test("Transactions report does not strand IRB purchases when the reviewed owner book is Alternatives", () => {
  const original = structuredClone(rows);
  const effective = selectEffectiveDirectEquityLedgerRows({ ledgerRows: projectReviewedClosedSgHistory(rows), contractNoteImports: notes });
  assert.equal(effective.length, 1203);
  assert(effective.every(row => row.positionLinkHistorical && !row.positionLinkBlocked));
  const selected = selectDirectStockReportRows(effective, notes, [owningBook]);
  assert.equal(selected.length, 0);
  const report = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], selected), terminalDate: "2026-10-10",
  });
  assert.equal(report.currencies.length, 0);
  assert.deepEqual(rows, original); // All 1,203 original financial fills remain available.
});
test("No reviewed Alternatives destination means the complete cycle remains a single matched exit", () => {
  const selected = selectDirectStockReportRows(projectReviewedClosedSgHistory(rows), notes, [{ ...owningBook, tenantId: "foreign" }]);
  assert.equal(selected.length, 1203);
  const report = buildDirectEquityCompleteHistory({ holdings: [],
    ledgerRows: prepareDirectStockWorkingHistory([], selected), terminalDate: "2026-10-10" });
  assert.equal(report.currencies[0].securities.length, 1);
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(report.currencies[0].securities[0].quantityReconciliation.ledgerQuantity, 0);
});
test("Missing purchase evidence cannot gain the closed-cycle classification", () => {
  const incomplete = selectDirectStockReportRows(rows.slice(1), notes, [owningBook]);
  assert.equal(incomplete.filter(row => row.action === "BUY").length, 54);
});
