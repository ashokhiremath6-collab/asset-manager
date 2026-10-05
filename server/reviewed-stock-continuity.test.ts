import assert from "node:assert/strict";
import test from "node:test";
import { projectInvestmentPositionLinks, resolveInvestmentPositionLinks } from "./investment-position-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import {
  projectReviewedStockContinuity, stockLedgerFingerprint, stockSourceFingerprint,
  type StockContinuityReview,
} from "./reviewed-stock-continuity";

const scope = { tenantId: "review-tenant", portfolioId: "review-book", entityId: "review-owner", currency: "INR" };
const source = { ...scope, id: "original-source", positionId: null, isin: "IDENTITY-A",
  accountId: null, companyName: "Original statement", quantity: 6, purchaseValue: 700, purchaseDate: "2025-01-01" };
const current = { ...source, id: "current-copy", positionId: "approved-root",
  companyName: "Different display name", workingHistoryKey: "current-copy", currentValue: 900 };
const purchase = { ...scope, id: "buy", appliedHoldingId: source.id, action: "BUY", entryMode: "HISTORY_ONLY",
  tradeDate: "2025-01-01", quantity: 10, price: 100, amount: 1000 };
const sale = { ...purchase, id: "sale", action: "SELL", tradeDate: "2025-02-01", quantity: 4, price: 150, amount: 600 };
const fill = { ...sale, id: "broker-fill", appliedHoldingId: null, isin: source.isin,
  contractNoteImportId: "reviewed-note", price: 149, amount: 596, reconciliationStatus: "RECORDED_NEW" };
const rows = [purchase, sale, fill];
const review: StockContinuityReview = { ...scope, sourceId: source.id, targetRoot: current.positionId!,
  sourceFingerprint: stockSourceFingerprint(source), ledgerFingerprint: stockLedgerFingerprint([purchase, sale]),
  evidence: [{ noteId: fill.contractNoteImportId, manualId: sale.id, isin: fill.isin,
    fingerprint: stockLedgerFingerprint([fill]) }] };
const project = (holdings: any[] = [current], sources: any[] = [source], ledger: any[] = rows, approval = review) => {
  const approved = projectReviewedStockContinuity(holdings, sources, ledger, [approval]);
  return projectInvestmentPositionLinks(holdings, approved.sources, approved.trades, true, true);
};
const history = (holdings: any[], linked: any[]) => buildDirectEquityCompleteHistory({
  holdings, ledgerRows: prepareDirectStockWorkingHistory(holdings, linked),
  terminalDate: "2025-03-01", includeWorkingHistory: true,
});

test("approved continuity repairs historical cost, gain and XIRR without changing any saved economics", async () => {
  const original = structuredClone({ source, current, rows });
  const unreviewed = projectInvestmentPositionLinks([current], [source], rows, true, true);
  assert.equal(unreviewed[0].positionLinkBlocked, true);
  const linked = project();
  assert.equal(linked[0].appliedHoldingId, current.id);
  assert.equal(linked[2].reconciliationStatus, "MATCHED_EXISTING");
  assert.equal(linked[2].amount, fill.amount, "broker economics remain immutable");
  const report = history([current], linked);
  assert.equal(report.currencies[0].securities.length, 1);
  const security = report.currencies[0].securities[0];
  assert.equal(security.workingHistory?.events.length, 2);
  assert.equal(security.quantityReconciliation.status, "MATCHED");
  assert.notEqual(security.xirrPct, null);
  const dated = await buildDatedStockHistory({ from: "2025-02-10", to: "2025-02-10",
    today: "2025-03-01", securities: [security],
    value: async (_s, q, d) => ({ marketValue: q * 150, priceDate: d }),
  });
  const row = dated.investments[0];
  assert.equal(row.closingQuantity, 6);
  assert.equal(row.performance.purchaseValue, 600, "actual ledger cost, not saved aggregate 700");
  assert.equal(row.performance.realizedGain, 200);
  assert.equal(row.performance.unrealizedGain, 300);
  assert.notEqual(row.performance.xirrPct, null);
  assert.deepEqual(row.performance.costReasons, []);
  assert.deepEqual({ source, current, rows }, original);
  assert.deepEqual(projectReviewedStockContinuity([current], [source], rows, []), { sources: [source], trades: rows });
});

test("database-backed resolver applies reviewed continuity after loading historical source evidence", async () => {
  const answers = [[], [{ holding: source,
    portfolio: { id: scope.portfolioId, tenantId: scope.tenantId, type: "DIRECT_EQUITY", currency: "INR" } }], []];
  const chain: any = {
    from: () => chain, innerJoin: () => chain,
    where: () => {
      const answer = answers.shift();
      return Object.assign(Promise.resolve(answer), { orderBy: async () => answer });
    },
  };
  const tx = { select: () => chain };
  const linked = await resolveInvestmentPositionLinks(tx, scope.tenantId, [current], rows, true, true,
    (sources, ledger) => projectReviewedStockContinuity([current], sources, ledger, [review]));
  assert.deepEqual(linked, project());
  assert.equal(answers.length, 0);
});

test("owner, book, currency, source fingerprints, source removal and changed ledger invalidate review", () => {
  for (const change of [{ entityId: "other" }, { portfolioId: "other" }, { currency: "USD" },
    { isin: "OTHER" }, { quantity: 7 }, { purchaseValue: 701 }, { purchaseDate: "2025-01-02" },
    { accountId: "other" }, { positionId: "new-lineage" }, { rawRowJson: { __removedDirectStock: true } }]) {
    assert.deepEqual(projectReviewedStockContinuity([current], [{ ...source, ...change }], rows, [review]).sources,
      [{ ...source, ...change }], JSON.stringify(change));
  }
  for (const change of [{ tenantId: "other" }, { entityId: "other" }, { quantity: 11 }, { amount: 1001 },
    { tradeDate: "2025-01-02" }, { id: "replacement" }, { correctionOfTransactionId: purchase.id }]) {
    const changed = [{ ...purchase, ...change }, sale, fill];
    assert.equal(projectReviewedStockContinuity([current], [source], changed, [review]).sources[0].positionId, null);
  }
  assert.equal(projectReviewedStockContinuity([current], [source], [...rows, { ...purchase, id: "extra" }], [review])
    .sources[0].positionId, null);
});

test("unique approved root only, never a removed, conflicting or replacement current position", () => {
  for (const change of [{ positionId: "fresh-root" }, { entityId: "other" }, { portfolioId: "other" },
    { currency: "USD" }, { accountId: "other" }, { isin: "OTHER" }, { rawRowJson: { __removedDirectStock: true } }]) {
    assert.equal(projectReviewedStockContinuity([{ ...current, ...change }], [source], rows, [review]).sources[0].positionId, null);
  }
  assert.equal(projectReviewedStockContinuity([current, { ...current, id: "ambiguous" }], [source], rows, [review])
    .sources[0].positionId, null);
  const successor = { ...current, id: "next-copy" };
  assert.equal(project([successor])[0].appliedHoldingId, successor.id);
  assert.equal(project([current], [source], [{ ...purchase, positionLinkBlocked: true }, sale, fill])[0].positionLinkBlocked, true);
});

test("changed, partial or separately reconciled broker evidence is not silently excluded", () => {
  for (const change of [{ quantity: 3 }, { amount: 595 }, { tenantId: "other" }, { isin: "OTHER" },
    { action: "BUY" }, { tradeDate: "2025-02-02" }, { contractNoteImportId: "other" }]) {
    const changed = { ...fill, ...change };
    const projected = projectReviewedStockContinuity([current], [source], [purchase, sale, changed], [review]);
    assert.equal((projected.trades[2] as any).reconciliationStatus, changed.reconciliationStatus);
  }
  for (const change of [{ reconciliationStatus: "CONFLICT" }, { reconciliationStatus: "UNAVAILABLE" },
    { reconciliationStatus: "MATCHED_EXISTING", reconciliationJson: { matchedTransactionIds: ["another-manual"] } }]) {
    const changed = { ...fill, ...change };
    assert.deepEqual(projectReviewedStockContinuity([current], [source], [purchase, sale, changed], [review]).trades[2], changed);
  }
  assert.equal(projectReviewedStockContinuity([current], [source], [purchase, fill], [review]).sources[0].positionId, null);
});

test("a multi-security contract note retains unrelated broker fills unchanged", () => {
  const unrelated = { ...fill, id: "unrelated-fill", isin: "IDENTITY-B", amount: 1234 };
  const projected = projectReviewedStockContinuity([current], [source], [...rows, unrelated], [review]);
  assert.equal((projected.trades[2] as any).reconciliationStatus, "MATCHED_EXISTING");
  assert.deepEqual(projected.trades[3], unrelated);
});

test("reviewed removed target keeps a verified closed cycle separate while recovering its earlier dated position", async () => {
  const exit = { ...sale, id: "final-exit", quantity: 6, amount: 900, tradeDate: "2025-02-20",
    isin: source.isin, contractNoteImportId: "exit-note" };
  const removed = { ...current, quantity: 0, currentValue: 0, rawRowJson: { __removedDirectStock: true } };
  const ledger = [...rows, exit];
  const approved = { ...review, closedTarget: true,
    ledgerFingerprint: stockLedgerFingerprint([purchase, sale, exit]) };
  const projected = projectReviewedStockContinuity([removed], [source], ledger, [approved]);
  assert.equal(projected.sources[0].positionId, null, "never attaches the old cycle to a removed marker");
  assert.equal((projected.trades[2] as any).reconciliationStatus, "MATCHED_EXISTING");
  const linked = project([removed], [source], ledger, approved);
  assert.equal(linked[0].positionLinkHistorical, true);
  const report = history([removed], linked);
  const dated = await buildDatedStockHistory({ from: "2025-02-10", to: "2025-02-10", today: "2025-03-01",
    securities: report.currencies.flatMap(c => c.securities),
    value: async (_s, q, d) => ({ marketValue: q * 150, priceDate: d }),
  });
  const open = dated.investments.filter(row => (row.closingQuantity || 0) > 0);
  assert.equal(open.length, 1);
  assert.equal(open[0].closingQuantity, 6);
  assert.equal(open[0].performance.purchaseValue, 600);
  assert.deepEqual(open[0].performance.costReasons, []);
  assert.notEqual(open[0].performance.xirrPct, null);
  const incomplete = projectReviewedStockContinuity([removed], [source], rows,
    [{ ...review, closedTarget: true }]);
  assert.equal((incomplete.trades[2] as any).reconciliationStatus, "RECORDED_NEW", "no invented full exit");
});
