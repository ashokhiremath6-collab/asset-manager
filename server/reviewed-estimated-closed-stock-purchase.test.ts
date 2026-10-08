import test from "node:test";
import assert from "node:assert/strict";
import { approvedEstimatedClosedStockPurchase as review, projectReviewedEstimatedClosedStockPurchases as project } from "./reviewed-estimated-closed-stock-purchase";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { aggregatePeriodRows } from "@shared/period-report";

// Exact approval guard facts; synthetic names, no private source documents.
export const estimatedSales = review.sales.map(s => ({
  id: s.id, tenantId: review.tenantId, portfolioId: review.portfolioId,
  entityId: review.entityId, appliedHoldingId: review.holdingId,
  appliedSnapshotId: review.snapshotId, portfolioType: "DIRECT_EQUITY", assetType: "equity",
  name: "Example exited security", action: "SELL", entryMode: "APPLIED", currency: "INR",
  tradeDate: s.date, quantity: s.quantity, price: Math.fround(s.price), amount: s.amount,
  avgCostAtSale: review.averageCost, realizedGain: s.reportedGain,
  positionLinkBlocked: true, positionLinkSourceMissing: true,
}));
const complete = (rows: any[] = estimatedSales, holdings: any[] = []) =>
  buildDirectEquityCompleteHistory({ holdings, ledgerRows: prepareDirectStockWorkingHistory(holdings, rows),
    terminalDate: "2026-10-08", includeWorkingHistory: true });

test("only the approved two-sale exit receives disclosed estimated acquisition evidence", () => {
  const before = JSON.stringify(estimatedSales);
  const result = complete(), row = result.currencies[0].securities[0];
  assert.equal(row.quantityReconciliation.status, "MATCHED");
  assert.equal(row.quantityReconciliation.currentQuantity, 0);
  assert.equal(row.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(row.terminalValue, 0);
  assert.equal(row.historyEstimated, true);
  assert.match(row.historyEvidenceNote!, /assumed purchase date 21 November 2022/);
  assert.match(row.historyEvidenceNote!, /complete dividend\/fee coverage are unavailable/);
  assert.match(row.historyEvidenceNote!, /not a verified purchase or a persisted transaction/);
  assert.ok(Math.abs(row.realizedGain! - 229181042.6755371) < 1e-6);
  assert.ok(row.xirrPct! > 33 && row.xirrPct! < 34);
  assert.deepEqual(row.flows.map(f => [f.date, f.amount]), [
    ["2022-11-21", -117953901.32446289], ["2026-08-25", 200559696], ["2026-09-03", 146575248],
  ]);
  assert.equal(result.currencies[0].consolidated.historyEstimated, true);
  assert.equal(result.currencies[0].entities[0].historyEstimated, true);
  assert.match(result.currencies[0].consolidated.reconciliation.warnings.join(" "), /not verified returns/);
  assert.deepEqual(row.workingHistory?.issues, []);
  assert.equal(JSON.stringify(estimatedSales), before);
});

test("projection is idempotent and retained reversal evidence is not another economic sale", () => {
  const reversal: any = { ...estimatedSales[0], id: "old-purchase-reversal",
    amount: -135699816, reversalOfTransactionId: "old-purchase" };
  const original: any = { ...reversal, id: "old-purchase", action: "BUY",
    amount: 135699816, reversalOfTransactionId: null };
  const rows = [...estimatedSales, original, reversal];
  const before = JSON.stringify(rows), projected = project([], rows);
  assert.equal(projected.length, rows.length + 1);
  assert.deepEqual(project([], projected), projected);
  assert.equal(complete(rows).currencies[0].securities[0].flows.length, 3);
  assert.equal(JSON.stringify(rows), before);
});

test("both sales must retain their exact reviewed scope, financial facts and missing-source state", () => {
  for (const index of [0, 1]) {
    for (const change of [
      { id: "changed" }, { tenantId: "foreign" }, { portfolioId: "foreign" }, { entityId: "foreign" },
      { appliedHoldingId: "foreign" }, { appliedSnapshotId: "foreign" },
      { portfolioType: "MUTUAL_FUND" }, { assetType: "mutual_fund" }, { currency: "USD" },
      { tradeDate: "2026-10-01" }, { action: "BUY" }, { entryMode: "HISTORY_ONLY" },
      { quantity: estimatedSales[index].quantity + 1 }, { amount: estimatedSales[index].amount + 100 },
      { price: 1 }, { avgCostAtSale: 1 }, { realizedGain: 1 }, { charges: 1 },
      { signedCashAmount: 1 }, { withholdingTax: 1 }, { grossAmount: 1 },
      { isin: "new-identity" }, { ticker: "new-ticker" }, { accountId: "new-account" },
      { contractNoteImportId: "import" }, { legKind: "CASH" }, { linkedEventId: "event" },
      { sourceFileHash: "new-source" }, { valueDate: "2026-09-04" },
      { positionLinkBlocked: false }, { positionLinkSourceMissing: false },
      { positionLinkHistorical: true }, { positionLinkSourceVerified: true },
      { correctionOfTransactionId: "old" }, { reversalOfTransactionId: "old" },
    ]) {
      const rows = estimatedSales.map((s, i) => i === index ? { ...s, ...change } : s);
      assert.equal(project([], rows), rows, JSON.stringify({ index, change }));
    }
  }
  for (const extra of [
    { ...estimatedSales[0], id: "additional-active-sale" },
    { ...estimatedSales[0], id: "sale-reversal", appliedHoldingId: "other",
      reversalOfTransactionId: estimatedSales[0].id },
    { ...estimatedSales[0], id: "sale-correction", appliedHoldingId: "other",
      correctionOfTransactionId: estimatedSales[0].id },
  ]) {
    const rows = [...estimatedSales, extra];
    assert.equal(project([], rows), rows);
  }
  assert.equal(project([], estimatedSales.slice(0, 1)).length, 1);
  assert.equal(project([{ id: review.holdingId }], estimatedSales), estimatedSales);
  assert.equal(project([{ id: "replacement", positionId: review.holdingId } as any], estimatedSales), estimatedSales);
});

test("separate purchase and both current positions are unchanged, not silently associated or excluded", () => {
  const holdings = [64650, 37352].map((quantity, i) => ({
    id: `current-${i}`, entityId: review.entityId, portfolioId: review.portfolioId,
    companyName: estimatedSales[0].name, quantity, currency: "INR", currentValue: quantity * 5000,
    purchaseValue: quantity * 2000, purchaseDate: "2022-04-01",
  }));
  const separate: any = { ...estimatedSales[0], id: "6b13c08b-6d60-4d9a-951e-09d333560ae4",
    action: "BUY", appliedHoldingId: "9348184e-28fe-431a-9732-8e15e5bb32e7",
    quantity: 64650, amount: 347396768, tradeDate: "2022-04-01" };
  const rows = [...estimatedSales, separate], before = JSON.stringify({ holdings, rows });
  const result = complete(rows, holdings);
  const exited = result.currencies[0].securities.find(s => s.historyEstimated)!;
  assert.equal(exited.quantityReconciliation.currentQuantity, 0);
  assert.ok(exited.xirrPct);
  const prepared = prepareDirectStockWorkingHistory(holdings, rows);
  assert.equal(prepared.find(r => r.id === separate.id)?.appliedHoldingId, separate.appliedHoldingId);
  assert.equal(prepared.find(r => r.id === separate.id)?.positionLinkBlocked, true);
  assert.notEqual(result.currencies[0].consolidated.xirrPct, null);
  assert.ok(result.currencies[0].consolidated.xirrCoverage.excludedPositionCount > 0);
  assert.equal(JSON.stringify({ holdings, rows }), before);
});

test("dated results and filtered aggregates retain estimate provenance without substituting missing prices", async () => {
  const securities = complete().currencies[0].securities;
  const report = await buildDatedStockHistory({ securities, from: "2022-11-20", to: "2026-10-08",
    today: "2026-10-08", value: async () => { throw new Error("Closed zero boundaries require no quote"); } });
  const row = report.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.currentHoldingId, null);
  assert.equal(row.historyEstimated, true);
  assert.equal(row.valuationEstimated, false);
  assert.equal(row.openingQuantity, 0);
  assert.equal(row.closingQuantity, 0);
  assert.equal(report.totals[0].estimatedCount, 1);
  assert.equal(aggregatePeriodRows([row], "DIRECT_EQUITY", "INR", report.from, report.to).estimatedCount, 1);
  assert.match(report.warnings.join(" "), /assumed purchase dates/);
  const held = await buildDatedStockHistory({ securities, from: "2026-04-01", to: "2026-10-08",
    today: "2026-10-08", value: async () => null });
  assert.equal(held.investments[0].openingQuantity, 64650);
  assert.equal(held.investments[0].historyEstimated, true);
  assert.equal(held.investments[0].status, "unavailable");
  assert.equal(held.investments[0].gain, null);
  assert.equal(held.investments[0].irrPct, null);
});
