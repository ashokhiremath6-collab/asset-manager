import test from "node:test";
import assert from "node:assert/strict";
import { approvedClosedStockPurchases, projectReviewedClosedStockPurchases } from "./reviewed-closed-stock-purchase";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";

const review = approvedClosedStockPurchases[0];
// Exact guarded shape, but no personal names or private source documents.
const sale: any = {
  id: review.saleId, tenantId: review.tenantId, portfolioId: review.portfolioId,
  entityId: review.entityId, appliedHoldingId: review.holdingId,
  appliedSnapshotId: review.snapshotId, currency: "INR", name: "Reviewed exited stock",
  portfolioType: "DIRECT_EQUITY", assetType: "equity",
  action: "SELL", entryMode: "APPLIED", tradeDate: review.saleDate,
  quantity: review.quantity, amount: review.saleAmount, price: Math.fround(review.salePrice),
  avgCostAtSale: Math.fround(review.reportedAverageCost), realizedGain: Math.fround(review.reportedGain),
  positionLinkBlocked: true, positionLinkSourceMissing: true,
};
function report(rows = [sale]) {
  return buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], rows),
    terminalDate: "2026-10-08", includeWorkingHistory: true });
}

test("approved purchase evidence removes only the reviewed closed position's missing-history blocker", () => {
  const before = JSON.stringify(sale);
  const result = report();
  const s = result.currencies[0].securities[0];
  assert.equal(s.quantityReconciliation.status, "MATCHED");
  assert.equal(s.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(s.quantityReconciliation.currentQuantity, 0);
  assert.equal(s.terminalValue, 0);
  assert.ok(Math.abs(s.realizedGain! - 43383.840625) < 1e-6);
  assert.ok(Math.abs(s.xirrPct! - 15.3023638324) < 1e-6);
  assert.deepEqual(s.flows.map(f => [f.date, f.amount]), [
    [review.purchaseDate, -review.purchaseAmount], [review.saleDate, review.saleAmount],
  ]);
  assert.deepEqual(s.workingHistory?.issues, []);
  assert.match(s.historyEvidenceNote!, /User-confirmed purchase/);
  assert.match(s.historyEvidenceNote!, /original average cost and reported gain remain unchanged/);
  assert.equal(JSON.stringify(sale), before);
});

test("closed evidence is idempotent and never attaches to a same-name current position", () => {
  const current = [{ id: "new-entry", portfolioId: sale.portfolioId, entityId: sale.entityId,
    companyName: sale.name, currency: "INR", quantity: 50, purchaseValue: 5000,
    currentValue: 6000, purchaseDate: "2026-09-15" }];
  const before = JSON.stringify(current);
  const projected = projectReviewedClosedStockPurchases(current, [sale]);
  assert.equal(projected.length, 2);
  assert.equal(projected[0], sale);
  assert.equal(projected[1].appliedHoldingId, review.holdingId);
  assert.deepEqual(projectReviewedClosedStockPurchases(current, projected), projected);
  assert.equal(prepareDirectStockWorkingHistory(current, projected)
    .filter(row => row.id.startsWith("reviewed-purchase:")).length, 1);
  assert.equal(JSON.stringify(current), before);
  assert.equal(projectReviewedClosedStockPurchases([{ ...current[0], id: review.holdingId }], [sale]).length, 1);
});

test("changed scope, amounts, taxes, identity, source or corrections invalidate the approved evidence", () => {
  for (const change of [
    { tenantId: "foreign" }, { entityId: "foreign" }, { portfolioId: "foreign" },
    { appliedHoldingId: "foreign" }, { appliedSnapshotId: "foreign" },
    { portfolioType: "SHORT_TERM_FUNDS" }, { assetType: "short_term_fund" },
    { currency: "USD" }, { amount: sale.amount + 1 }, { price: 62 },
    { quantity: 1703 }, { tradeDate: "2026-09-02" }, { action: "BUY" },
    { avgCostAtSale: 35.7 }, { realizedGain: 1 }, { charges: 1 }, { signedCashAmount: 1 },
    { grossAmount: 1 }, { withholdingTax: 1 }, { isin: "SOME-ISIN" },
    { contractNoteImportId: "import" }, { entryMode: "HISTORY_ONLY" },
    { positionLinkSourceMissing: false }, { positionLinkBlocked: false },
    { positionLinkSourceVerified: true }, { positionLinkHistorical: true },
    { correctionOfTransactionId: "old" }, { reversalOfTransactionId: "old" },
  ]) {
    const changed = { ...sale, ...change };
    assert.deepEqual(projectReviewedClosedStockPurchases([], [changed]), [changed], JSON.stringify(change));
  }
  for (const extra of [
    { ...sale, id: "another-sale" },
    { ...sale, id: "correction", appliedHoldingId: null, correctionOfTransactionId: sale.id },
    { ...sale, id: "reversal", appliedHoldingId: null, reversalOfTransactionId: sale.id },
  ]) {
    assert.equal(projectReviewedClosedStockPurchases([], [sale, extra]).length, 2);
  }
});

test("unrelated sale-only histories remain blocked and do not acquire purchase evidence", () => {
  const other = { ...sale, id: "unreviewed", appliedHoldingId: "unreviewed-source" };
  const result = report([sale, other]);
  assert.equal(result.currencies[0].securities.length, 2);
  const blocked = result.currencies[0].securities.find(s => s.name === other.name && s.xirrPct === null)!;
  assert.ok(blocked);
  assert.equal(blocked.realizedGain, null);
  assert.equal(blocked.historyEvidenceNote, undefined);
  assert.notEqual(result.currencies[0].consolidated.xirrPct, null);
  assert.deepEqual(result.currencies[0].consolidated.xirrCoverage, {
    includedPositionCount: 1, excludedPositionCount: 1, totalPositionCount: 2,
  });
});

test("dated closed-cycle calculations are available without invented prices, but held-period marks remain required", async () => {
  const securities = report().currencies[0].securities;
  const result = await buildDatedStockHistory({ securities, from: "2022-11-20", to: "2026-10-08",
    today: "2026-10-08", value: async () => { throw new Error("Zero positions require no quote"); } });
  const row = result.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.currentHoldingId, null);
  assert.equal(row.openingQuantity, 0);
  assert.equal(row.closingQuantity, 0);
  assert.equal(row.startValue, 0);
  assert.equal(row.endValue, 0);
  assert.ok(Math.abs(row.gain! - 43383.840625) < 1e-6);
  assert.ok(Math.abs(row.irrPct! - 15.3023638324) < 1e-6);
  assert.match(row.historyEvidenceNote!, /User-confirmed/);
  const held = await buildDatedStockHistory({ securities, from: "2026-04-01", to: "2026-10-08",
    today: "2026-10-08", value: async () => null });
  assert.equal(held.investments[0].openingQuantity, 1704);
  assert.equal(held.investments[0].closingQuantity, 0);
  assert.equal(held.investments[0].status, "unavailable");
  assert.equal(held.investments[0].gain, null);
  assert.equal(held.investments[0].irrPct, null);
});
