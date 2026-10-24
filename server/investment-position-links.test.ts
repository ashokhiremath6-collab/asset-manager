import { test } from "node:test";
import assert from "node:assert/strict";
import { projectInvestmentPositionLinks, sameInvestmentPosition } from "./investment-position-links";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
import { calculateMfPortfolioXirr } from "@shared/mf-portfolio-xirr";
import { stockTradeMatchesPosition } from "../client/src/lib/stock-position";

const current = { id: "current", portfolioId: "book", entityId: "owner", currency: "INR",
  isin: "INF209K01603", companyName: "Example fund", quantity: 17224.47,
  purchaseDate: "2015-11-10", purchaseValue: 287708.94 };
const original = { ...current, id: "original" };
const purchase = { id: "corrected-purchase", portfolioId: "book", entityId: "owner", currency: "INR",
  name: "Example fund", appliedHoldingId: "original", action: "BUY", tradeDate: "2015-11-10",
  quantity: 17224.47, amount: 287708.94, correctionOfTransactionId: "wrong-date" };
const retired = { ...purchase, id: "wrong-date", appliedHoldingId: "missing-old-row",
  tradeDate: "2020-01-01", correctionOfTransactionId: null };
const reversal = { ...retired, id: "reversal", action: "SELL", amount: -287708.94,
  reversalOfTransactionId: retired.id };

test("an exact legacy acquisition survives a copied explicit root, but not an unrelated cycle", () => {
  const source = { ...original, id: "legacy", positionId: null };
  const root = { ...source, id: "root" };
  const copy = { ...current, positionId: root.id };
  const trade = { ...purchase, appliedHoldingId: source.id };
  const project = (targets: any[], sources: any[] = [source, root]) =>
    projectInvestmentPositionLinks(targets, sources, [trade], true, true)[0];
  assert.equal(project([copy]).appliedHoldingId, current.id);
  assert.equal(project([copy], [source]).positionLinkBlocked, true);
  for (const change of [
    { entityId: "other" }, { currency: "USD" }, { portfolioId: "other" },
    { isin: "OTHER" }, { accountId: "different-folio" }, { positionId: "fresh-cycle" },
    { rawRowJson: { __removedDirectStock: true } },
  ]) assert.equal(project([{ ...copy, ...change }]).positionLinkBlocked, true);
  assert.equal(project([copy, { ...copy, id: "ambiguous-copy" }]).positionLinkBlocked, true);
  assert.equal(project([copy], [{ ...source, positionId: "separate-root" }, root]).positionLinkBlocked, true);
  for (const change of [{ quantity: 1 }, { purchaseValue: 1 }, { purchaseDate: "2024-01-01" }]) {
    assert.equal(project([copy], [{ ...source, ...change }, root]).positionLinkBlocked, true);
  }
  // Changes after acquisition belong to the same root, not an invented exit.
  assert.equal(project([{ ...copy, quantity: 10, purchaseValue: 100 }]).appliedHoldingId, current.id);
});
const report = (transactions: any[], holding = current) => {
  const performance = calculateMfHoldingPerformance({
    holding, portfolioId: "book", transactions, allowIdentityMatch: true,
    currentValue: 753000, valuationDate: "2026-09-16", statementDate: "2026-09-05",
  });
  const positions = buildMfPortfolioPositions([{ ...holding, performance }], transactions,
    [{ id: "book", currency: "INR" }], [{ id: "owner", name: "Owner" }]);
  return { performance, positions, total: calculateMfPortfolioXirr(positions, new Date("2026-09-17T12:00:00Z")) };
};

test("corrected legacy MF purchase is counted once by both individual and portfolio XIRR after re-import", () => {
  const evidence = [retired, reversal, purchase];
  // Eligible current positions may produce a partial return. The unresolved
  // historical position must remain explicitly excluded, not silently reattach.
  const unresolved = report(evidence);
  assert.equal(unresolved.total.partial, true);
  assert.equal(unresolved.total.excludedCount, 1);
  const projected = projectInvestmentPositionLinks([current], [original], evidence);
  const result = report(projected);
  assert.equal(result.total.status, "calculated");
  assert.equal(result.total.partial, false);
  assert.equal(result.positions.length, 1, "no phantom exited investment");
  assert.equal(result.total.value, result.performance.calculatedXirr);
  assert.deepEqual(result.performance.ledgerIds, [purchase.id]);
  assert.equal(result.performance.aggregateFlows?.length, 2);
  assert.equal(purchase.appliedHoldingId, "original", "saved audit links are untouched");
});

test("stable position identity survives renamed snapshots without security identifiers", () => {
  const source = { ...original, isin: null, positionId: "stable" };
  const renamed = { ...current, isin: null, positionId: "stable", companyName: "Renamed fund" };
  assert.equal(projectInvestmentPositionLinks([renamed], [source], [purchase])[0].appliedHoldingId, "current");
  assert.equal(sameInvestmentPosition(source, { ...renamed, positionId: "fresh-entry" }), false);
});

test("folio, owner, currency, book, removed records and contradictory ISINs never get merged", () => {
  const source = { ...original, accountId: "folio-a" };
  for (const changes of [{ accountId: "folio-b" }, { entityId: "other" }, { currency: "USD" },
    { portfolioId: "other" }, { isin: "OTHER" }, { rawRowJson: { __removedDirectStock: true } }]) {
    const linked = projectInvestmentPositionLinks([{ ...current, ...changes }], [source], [purchase]);
    assert.equal(linked[0].appliedHoldingId, original.id);
    assert.equal(linked[0].positionLinkBlocked, true);
  }
  const folios = [{ ...current, accountId: "folio-a" }, { ...current, id: "other-folio", accountId: "folio-b" }];
  assert.equal(projectInvestmentPositionLinks(folios, [source], [purchase])[0].appliedHoldingId, current.id);
  assert.equal(projectInvestmentPositionLinks(folios, [original], [purchase])[0].positionLinkBlocked, true);
});

test("an explicitly rejected link cannot reattach through an ISIN fallback", () => {
  const trade = { ...purchase, isin: current.isin };
  const projected = projectInvestmentPositionLinks([{ ...current, accountId: "other-folio" }],
    [{ ...original, accountId: "original-folio" }], [trade]);
  const result = report(projected);
  assert.deepEqual(result.performance.ledgerIds, []);
  assert.equal(result.total.partial, true, "unmatched open history remains visible");
  assert.equal(result.total.excludedCount, 1, "rejected history cannot contribute to the partial return");
});

test("history UI respects the server association rather than trying another name match", () => {
  const context = { holdingId: current.id, portfolioId: "book", holding: current };
  assert.equal(stockTradeMatchesPosition({ ...purchase, resolvedHoldingId: current.id }, context), true);
  assert.equal(stockTradeMatchesPosition({ ...purchase, isin: current.isin, resolvedHoldingId: null }, context), false);
});