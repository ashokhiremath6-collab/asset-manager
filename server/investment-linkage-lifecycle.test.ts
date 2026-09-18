import test from "node:test";
import assert from "node:assert/strict";
import { projectInvestmentPositionLinks } from "./investment-position-links";
import { projectReviewedNotePositionLinks } from "./reviewed-note-position-links";
import { matchesInvestmentHistoryRow, matchesInvestmentHistoryReviewRow } from "./investment-history-association";
import { activeTradeRows, resolveEditableTrade } from "../client/src/lib/trade-lineage";
import { calculateStockHoldingPerformance } from "./stock-holding-performance";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
import { calculateMfPortfolioXirr } from "@shared/mf-portfolio-xirr";
import { calculateXIRR } from "@shared/xirr";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const scope = { portfolioId: "book", entityId: "owner", currency: "INR" };
const holding = { ...scope, id: "current", positionId: "root", companyName: "Test security",
  isin: "INE000000001", quantity: 10, purchaseValue: 100, currentValue: 150, terminalDate: "2026-09-18" };
const buy = { ...scope, id: "buy", name: holding.companyName, isin: holding.isin,
  appliedHoldingId: holding.id, action: "BUY", tradeDate: "2025-01-01", quantity: 10, amount: 100 };
const stock = (h: any, transactions: any[]) => calculateStockHoldingPerformance({
  holding: h, portfolioId: h.portfolioId, currency: h.currency, snapshotDate: "2026-09-18",
  acceptedValuation: { value: h.currentValue, asOfDate: "2026-09-18" }, transactions, allowIdentityMatch: true,
});
const mf = (h: any, transactions: any[]) => calculateMfHoldingPerformance({
  holding: h, portfolioId: h.portfolioId, currentValue: h.currentValue, valuationDate: "2026-09-18",
  statementDate: "2026-09-18", transactions, allowIdentityMatch: true,
});
const complete = (holdings: any[], rows: any[]) => buildDirectEquityCompleteHistory({
  holdings: holdings.map(h => ({ ...h, workingHistoryKey: h.id })),
  ledgerRows: prepareDirectStockWorkingHistory(holdings, rows), terminalDate: "2026-09-18",
});

test("a saved current ID is verified against its book, owner, currency, security and removal state", () => {
  for (const changes of [{ portfolioId: "other" }, { entityId: "other" }, { currency: "USD" }, { isin: "OTHER" }]) {
    const projected = projectInvestmentPositionLinks([holding], [], [{ ...buy, ...changes }]);
    assert.equal(projected[0].positionLinkBlocked, true);
    assert.equal(matchesInvestmentHistoryRow(projected[0], holding, scope.portfolioId, true), false);
    for (const calculate of [stock, mf]) assert.equal(calculate(holding, projected).calculatedXirr, null);
    assert.ok(complete([holding], projected).currencies.every(c => c.consolidated.xirrPct == null));
  }
  const removed = { ...holding, rawRowJson: { __removedDirectStock: true } };
  assert.equal(projectInvestmentPositionLinks([removed], [], [buy])[0].positionLinkBlocked, true);
  assert.notEqual(stock(holding, [buy]).calculatedXirr, null);
  assert.notEqual(mf(holding, [buy]).calculatedXirr, null);
});

test("an explicit link to one of two same-ISIN positions is never borrowed by the other", () => {
  const other = { ...holding, id: "another-folio", accountId: "folio-b" };
  const rows = projectInvestmentPositionLinks([holding, other], [], [{ ...buy, appliedHoldingId: other.id }]);
  assert.equal(matchesInvestmentHistoryRow(rows[0], holding, scope.portfolioId, true), false);
  assert.equal(matchesInvestmentHistoryRow(rows[0], other, scope.portfolioId, true), true);
  for (const calculate of [stock, mf]) {
    assert.equal(calculate(holding, rows).calculatedXirr, null);
    assert.notEqual(calculate(other, rows).calculatedXirr, null);
  }
});

test("unlinked fills require a unique scoped identity; a broker name is never sufficient", () => {
  const unlinked = { ...buy, appliedHoldingId: null, contractNoteImportId: "note" };
  const ambiguous = projectInvestmentPositionLinks([holding, { ...holding, id: "folio-b" }], [], [unlinked]);
  assert.equal(ambiguous[0].positionLinkBlocked, true);
  assert.equal(projectInvestmentPositionLinks([holding], [], [unlinked])[0].appliedHoldingId, holding.id);
  const nameOnly = { ...unlinked, isin: null };
  assert.equal(projectInvestmentPositionLinks([{ ...holding, isin: null }], [], [nameOnly])[0].appliedHoldingId, null);
});

test("corrections moved to another position cannot resurrect the predecessor in stock or fund returns", () => {
  const other = { ...holding, id: "other", isin: "INE000000002" };
  const corrected = { ...buy, id: "corrected", appliedHoldingId: other.id, isin: other.isin,
    correctionOfTransactionId: buy.id, amount: 110 };
  for (const calculate of [stock, mf]) {
    assert.equal(calculate(holding, [buy, corrected]).calculatedXirr, null);
    assert.equal(calculate(other, [buy, corrected]).calculatedXirr, calculate(other, [corrected]).calculatedXirr);
  }
  const final = { ...buy, id: "final", correctionOfTransactionId: corrected.id, amount: 120 };
  assert.deepEqual(mf(holding, [buy, corrected, final]).ledgerIds, [final.id]);
  assert.equal(stock(holding, [buy, corrected, final]).calculatedXirr, stock(holding, [final]).calculatedXirr);
  assert.equal(mf(other, [buy, corrected, final]).calculatedXirr, null);
});

test("fully exited funds retain corrected source identity even when the entire book is empty", () => {
  const old = { ...holding, id: "root" };
  const rows = projectInvestmentPositionLinks([], [old], [
    { ...buy, appliedHoldingId: old.id, isin: null },
    { ...buy, id: "sale", appliedHoldingId: null, action: "SELL", tradeDate: "2026-01-01", amount: 120 },
  ]);
  const positions = buildMfPortfolioPositions([], rows, [{ id: "book", currency: "INR" }], [{ id: "owner", name: "Owner" }]);
  assert.equal(positions.length, 1);
  assert.equal(calculateMfPortfolioXirr(positions, new Date("2026-09-18")).status, "calculated");
  assert.equal(rows[0].positionLinkHistorical, true);
});

test("a reviewed sale stays with the old cycle after re-entry; report, detail and audit evidence agree", () => {
  const old = { ...holding, id: "old", positionId: "old" };
  const current = { ...holding, id: "new", positionId: "new", currentValue: 220, purchaseValue: 200 };
  const purchase = { ...buy, appliedHoldingId: old.id, isin: null };
  const sale = { ...buy, id: "sale", appliedHoldingId: null, contractNoteImportId: "sale-note",
    action: "SELL", tradeDate: "2025-12-01", amount: 120 };
  const reentry = { ...buy, id: "reentry", appliedHoldingId: current.id, tradeDate: "2026-01-01", amount: 200 };
  const original = [purchase, sale, reentry];
  const before = JSON.stringify(original);
  const note = { id: "sale-note", tenantId: "tenant", portfolioId: "book", tradeDate: sale.tradeDate,
    holdingApplicationStatus: "APPLIED", holdingApplicationJson: {
      sourceSnapshots: [{ portfolioId: "book", snapshotId: "exit-snapshot", sourceHoldingIds: [old.id] }],
    } };
  const reviewed = projectReviewedNotePositionLinks("tenant", original, [note], [old]);
  assert.equal(reviewed[1].appliedHoldingId, old.id);
  const projected = projectInvestmentPositionLinks([current], [old, current], reviewed);
  assert.equal(projected[0].positionLinkHistorical, true);
  assert.equal(projected[1].positionHistoryKey, projected[0].positionHistoryKey);
  assert.equal(matchesInvestmentHistoryRow(projected[1], current, "book", true), false);
  const report = complete([current], projected).currencies[0];
  assert.equal(report.securities.length, 2);
  assert.ok(report.securities.every(s => s.quantityReconciliation.status === "MATCHED"));
  const expected = calculateXIRR([
    { date: new Date(purchase.tradeDate), amount: -100 }, { date: new Date(sale.tradeDate), amount: 120 },
    { date: new Date(reentry.tradeDate), amount: -200 }, { date: new Date(current.terminalDate), amount: 220 },
  ])! * 100;
  assert.ok(Math.abs(report.consolidated.xirrPct! - expected) < 1e-8);
  const open = report.securities.find(s => s.quantityReconciliation.currentQuantity > 0)!;
  assert.equal(open.xirrPct, stock(current, projected).calculatedXirr);
  const fundPerformance = mf(current, projected);
  const fundPositions = buildMfPortfolioPositions([{ ...current, performance: fundPerformance }], projected,
    [{ id: "book", currency: "INR" }], [{ id: "owner", name: "Owner" }]);
  const fundTotal = calculateMfPortfolioXirr(fundPositions, new Date("2026-09-18"));
  assert.equal(fundTotal.status, "calculated");
  assert.ok(Math.abs(fundTotal.value! - expected) < 1e-8);
  assert.equal(JSON.stringify(original), before, "read projections never rewrite original transactions");
});

test("reviewed note links reject missing, foreign, contradictory and ambiguous sources rather than attaching to a new position", () => {
  const row = { ...buy, appliedHoldingId: null, contractNoteImportId: "note" };
  const note = { id: "note", tenantId: "tenant", portfolioId: "book", tradeDate: row.tradeDate,
    holdingApplicationStatus: "APPLIED", holdingApplicationJson: {
      sourceSnapshots: [{ portfolioId: "book", snapshotId: "snapshot", sourceHoldingIds: [holding.id, "duplicate"] }],
    } };
  for (const sources of [[], [{ ...holding, entityId: "foreign" }], [{ ...holding, currency: "USD" }],
    [{ ...holding, isin: "OTHER" }], [holding, { ...holding, id: "duplicate" }]]) {
    const result = projectReviewedNotePositionLinks("tenant", [row], [note], sources);
    assert.equal(result[0].positionLinkBlocked, true);
    assert.equal(projectInvestmentPositionLinks([holding], sources, result)[0].appliedHoldingId, null);
  }
  assert.equal(projectReviewedNotePositionLinks("different-tenant", [row], [note], [holding])[0].appliedHoldingId, null);
  const createdNote = { ...note, holdingApplicationJson: {
    sourceSnapshots: [{ portfolioId: "book", snapshotId: "snapshot", sourceHoldingIds: [null] }],
  } };
  assert.equal(projectReviewedNotePositionLinks("tenant", [row], [createdNote],
    [{ ...holding, snapshotId: "snapshot" },
      { ...holding, id: "zero-owner-marker", snapshotId: "snapshot", rawRowJson: { __removedDirectStock: true } },
    ])[0].appliedHoldingId, holding.id);
});

test("balanced but rejected history remains unavailable in both portfolio engines", () => {
  const rows = [{ ...buy, positionLinkBlocked: true }, { ...buy, id: "sell", action: "SELL",
    tradeDate: "2026-01-01", amount: 120, positionLinkBlocked: true }];
  assert.equal(complete([], rows).currencies[0].consolidated.xirrPct, null);
  const positions = buildMfPortfolioPositions([], rows, [{ id: "book", currency: "INR" }], [{ id: "owner", name: "Owner" }]);
  assert.equal(calculateMfPortfolioXirr(positions, new Date("2026-09-18")).status, "unavailable");
});

test("a contradictory explicit link remains visible for review but is never accepted for XIRR", () => {
  const conflicting = { ...buy, currency: "USD", positionLinkBlocked: true };
  assert.equal(matchesInvestmentHistoryRow(conflicting, holding, "book", true), false);
  assert.equal(matchesInvestmentHistoryReviewRow(conflicting, holding, "book", true), true);
  assert.equal(matchesInvestmentHistoryReviewRow({ ...conflicting, entityId: "foreign" }, holding, "book", true), false);
});

test("a filtered history screen cannot revive a replacement that moved to another position", () => {
  const retired = { ...buy, historySuperseded: true };
  assert.deepEqual(activeTradeRows([retired]), []);
  assert.equal(resolveEditableTrade(retired, [retired]), null);
  const replacement = { ...buy, id: "replacement", correctionOfTransactionId: buy.id };
  assert.deepEqual(activeTradeRows([retired, replacement]), [replacement]);
  assert.equal(resolveEditableTrade(retired, [retired, replacement])?.id, replacement.id);
});

test("two separately identified exit/re-entry cycles remain reconciled when both are fully closed", () => {
  const sources = [{ ...holding, id: "first", positionId: "first" },
    { ...holding, id: "second", positionId: "second" }];
  const projected = projectInvestmentPositionLinks([], sources, [
    { ...buy, id: "first-buy", appliedHoldingId: "first" },
    { ...buy, id: "first-sale", appliedHoldingId: "first", action: "SELL", tradeDate: "2025-12-01", amount: 120 },
    { ...buy, id: "second-buy", appliedHoldingId: "second", tradeDate: "2026-01-01", amount: 200 },
    { ...buy, id: "second-sale", appliedHoldingId: "second", action: "SELL", tradeDate: "2026-06-01", amount: 220 },
  ]);
  const report = complete([], projected).currencies[0];
  assert.equal(report.securities.length, 2);
  assert.ok(report.securities.every(s => s.quantityReconciliation.status === "MATCHED"));
  assert.notEqual(report.consolidated.xirrPct, null);
  const funds = buildMfPortfolioPositions([], projected, [{ id: "book", currency: "INR" }], [{ id: "owner", name: "Owner" }]);
  assert.equal(funds.length, 2);
  assert.equal(calculateMfPortfolioXirr(funds, new Date("2026-09-18")).status, "calculated");
});