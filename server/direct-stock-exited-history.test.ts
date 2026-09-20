import { test } from "node:test";
import assert from "node:assert/strict";
import { projectStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { selectDirectStockReportRows } from "./direct-stock-report-scope";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";

const scope = { tenantId: "tenant", entityId: "owner", entityName: "Test company",
  portfolioId: "stocks", currency: "INR" };
const source = { ...scope, id: "old-stock", isin: "INE000TEST01", accountId: "account-a" };
const purchase = { ...scope, id: "purchase", action: "BUY", name: "Original full stock name",
  quantity: 6755, amount: 100000, tradeDate: "2024-01-01", appliedHoldingId: source.id };
const sale = { ...scope, id: "sale", action: "SELL", name: "BROKER SHORT NAME",
  quantity: 6755, amount: 110000, tradeDate: "2026-09-15", isin: source.isin };
const report = (rows: any[]) => buildDirectEquityCompleteHistory({
  holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], rows), terminalDate: "2026-09-18",
});

test("an exited stock retains its corrected historical identity without inventing a current position", () => {
  const before = report([purchase, sale]);
  assert.equal(before.currencies[0].securities.length, 2);
  assert.equal(before.currencies[0].consolidated.xirrPct, null);
  const projected = projectStockLedgerSnapshotLinks([], [source], [purchase, sale]);
  const after = report(projected);
  assert.equal(after.currencies[0].securities.length, 1);
  assert.equal(after.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
  assert.notEqual(after.currencies[0].consolidated.xirrPct, null);
  assert.equal(projected[0].appliedHoldingId, source.id);
  assert.equal(projected[0].positionLinkBlocked, true, "still cannot attach to a current holding");
  assert.equal((purchase as any).isin, undefined, "original evidence remains unchanged");
  assert.deepEqual(report(projectStockLedgerSnapshotLinks([], [source], projected)), after, "projection is idempotent");
});

test("a partial exit stays unavailable instead of treating absence as a zero position", () => {
  const rows = projectStockLedgerSnapshotLinks([], [source], [purchase, { ...sale, quantity: 100 }]);
  assert.equal(report(rows).currencies[0].consolidated.xirrPct, null);
});

test("historical identity cannot bypass current, conflicting, removed, owner or folio boundaries", () => {
  for (const other of [
    { ...source, entityId: "another-owner" },
    { ...source, portfolioId: "another-book" },
    { ...source, currency: "USD" },
    { ...source, rawRowJson: { __removedDirectStock: true } },
  ]) {
    assert.equal(projectStockLedgerSnapshotLinks([], [other], [purchase])[0].isin, undefined);
  }
  const contradicted = { ...purchase, isin: "DIFFERENT-ISIN" };
  assert.equal(projectStockLedgerSnapshotLinks([], [source], [contradicted])[0].isin, "DIFFERENT-ISIN");
  for (const current of [
    { ...source, id: "new", accountId: "another-account" },
    { ...source, id: "new", positionId: "fresh-position" },
  ]) {
    const old = { ...source, positionId: "old-position" };
    assert.equal(projectStockLedgerSnapshotLinks([current], [old], [purchase])[0].isin, undefined);
  }
  const otherSource = { ...source, id: "another-source", accountId: "another-account" };
  assert.equal(projectStockLedgerSnapshotLinks([], [source, otherSource], [purchase])[0].isin, undefined);
  const reimportedOtherStock = { ...source, id: "new-other-stock", isin: "OTHER" };
  assert.notEqual(report(projectStockLedgerSnapshotLinks([reimportedOtherStock], [source], [purchase, sale]))
    .currencies[0].consolidated.xirrPct, null);
});

const nonStockSale = { ...sale, id: "alternative-sale", contractNoteImportId: "note", isin: "ALTERNATIVE-ISIN" };
const shortTermSale = { ...sale, id: "short-term-sale", contractNoteImportId: "note", isin: "SHORT-TERM-ISIN", quantity: 10 };
const books = [{ id: "alternative-book", tenantId: "tenant", type: "ALTERNATIVES" }];
const links = [
  { key: "isin:ALTERNATIVE-ISIN", family: "equity_holding", holdingId: "alternative",
    portfolioId: "alternative-book", before: { id: "alternative", entityId: "owner", currency: "INR" } },
  { key: "isin:SHORT-TERM-ISIN", family: "equity_line", holdingId: "short-term",
    before: { id: "short-term", tenantId: "tenant", bucket: "STF", entityName: "Test company" } },
];
const note = {
  id: "note", tenantId: "tenant", portfolioId: "stocks", entityName: "Test company",
  tradeDate: "2026-09-15", holdingApplicationStatus: "APPLIED", holdingsAppliedAt: "2026-09-17",
  holdingApplicationJson: {
    linkedSources: links,
    sourceSelections: links.map(({ key, family, holdingId }) => ({ key, family, holdingId })),
    changes: links.map(({ key }) => ({ key, action: "SELL", currency: "INR" })),
  },
};

test("later unapplied evidence inherits verified other-asset classification, not holding application", () => {
  const laterNote = { ...note, id: "later", tradeDate: "2026-09-17",
    holdingApplicationStatus: "NOT_APPLIED", holdingsAppliedAt: null, holdingApplicationJson: null };
  const later = { ...nonStockSale, id: "later-sale", contractNoteImportId: "later", tradeDate: laterNote.tradeDate };
  const original = structuredClone(later);
  assert.equal(selectDirectStockReportRows([later], [note, laterNote], books).length, 0);
  assert.deepEqual(later, original);
  assert.equal(laterNote.holdingApplicationStatus, "NOT_APPLIED");
  for (const changes of [{ entityId: "another-owner" }, { currency: "USD" }, { isin: "OTHER" }, { portfolioId: "other" },
    { tenantId: "other" }, { action: "BUY" }]) {
    assert.equal(selectDirectStockReportRows([{ ...later, ...changes }], [note, laterNote], books).length, 1);
  }
  assert.equal(selectDirectStockReportRows([later], [{ ...note, tradeDate: "2026-09-18" }, laterNote], books).length, 1);
  const newDirectReview = { ...note, id: "new-direct-review", tradeDate: "2026-09-16",
    holdingApplicationJson: { ...note.holdingApplicationJson, linkedSources: [], sourceSelections: [] } };
  assert.equal(selectDirectStockReportRows([later], [note, newDirectReview, laterNote], books).length, 1,
    "a newer review must not be overridden by an older non-stock classification");
});

test("six apparent blockers reduce to two complete exited stocks; reviewed external sources remain outside stocks", () => {
  const secondSource = { ...source, id: "other-old-stock", isin: "INE000TEST02" };
  const secondPurchase = { ...purchase, id: "second-purchase", appliedHoldingId: secondSource.id, quantity: 46000 };
  const secondSale = { ...sale, id: "second-sale", isin: secondSource.isin, quantity: 46000 };
  const originals = [purchase, sale, secondPurchase, secondSale, nonStockSale, shortTermSale];
  assert.equal(report(originals).currencies[0].securities.length, 6);
  const scoped = selectDirectStockReportRows(originals, [note], books);
  assert.equal(scoped.length, 4);
  const after = report(projectStockLedgerSnapshotLinks([], [source, secondSource], scoped));
  assert.equal(after.currencies[0].securities.length, 2);
  assert.ok(after.currencies[0].securities.every(row => row.xirrPct != null));
  assert.notEqual(after.currencies[0].consolidated.xirrPct, null);
  assert.equal(originals.length, 6, "source evidence is never deleted");
});

test("unapplied, foreign, contradictory or incomplete source evidence never hides a stock transaction", () => {
  for (const changes of [
    { tenantId: "other" }, { portfolioId: "other" }, { tradeDate: "2026-09-14" },
    { holdingApplicationStatus: "NOT_APPLIED" }, { holdingsAppliedAt: null },
    { holdingApplicationJson: { ...note.holdingApplicationJson, sourceSelections: [] } },
    { holdingApplicationJson: { ...note.holdingApplicationJson, changes: [] } },
  ]) {
    assert.equal(selectDirectStockReportRows([nonStockSale], [{ ...note, ...changes }], books).length, 1);
  }
  for (const changes of [{ entityId: "other" }, { currency: "USD" }, { isin: "OTHER" }, { action: "BUY" }]) {
    assert.equal(selectDirectStockReportRows([{ ...nonStockSale, ...changes }], [note], books).length, 1);
  }
  assert.equal(selectDirectStockReportRows([shortTermSale], [{ ...note, entityName: "Other owner" }], books).length, 1);
  assert.equal(selectDirectStockReportRows([nonStockSale], [note], [{ ...books[0], type: "DIRECT_EQUITY" }]).length, 1);
  assert.equal(selectDirectStockReportRows([nonStockSale], [note], [{ ...books[0], tenantId: "other" }]).length, 1);
});