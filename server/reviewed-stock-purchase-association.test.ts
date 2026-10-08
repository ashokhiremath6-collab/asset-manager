import assert from "node:assert/strict";
import test from "node:test";
import { approvedStockPurchaseAssociation as r, projectReviewedStockPurchaseAssociation } from "./reviewed-stock-purchase-association";
import { projectStockLedgerSnapshotLinks, resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { reviewedPurchaseFixture } from "./test-fixtures/reviewed-stock-purchase-association";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { approvedEstimatedClosedStockPurchase } from "./reviewed-estimated-closed-stock-purchase";
import { buildDatedStockHistory } from "./direct-stock-dated-history";

test("R009 is linked read-only, counted once, with original corrections and balances retained", () => {
  const { rows, holding, otherHolding } = reviewedPurchaseFixture();
  const holdings = [holding, otherHolding];
  const original = structuredClone({ rows, holdings });
  const linked = projectStockLedgerSnapshotLinks(holdings, [], rows);
  const purchase = linked.find(row => row.id === r.purchaseId)!;
  assert.equal(purchase.appliedHoldingId, holding.id);
  assert.equal(purchase.positionLinkBlocked, false);
  assert.equal(purchase.positionLinkSourceMissing, false);
  assert.match(purchase.positionLinkReason!, /₹7/);
  assert.equal(selectCurrentLedgerVersions(linked).length, 1);
  for (const row of rows.filter(row => row.id !== r.purchaseId)) {
    assert.equal(linked.find(l => l.id === row.id)!.appliedHoldingId, r.sourceId);
  }
  const prepared = prepareDirectStockWorkingHistory(holdings, linked);
  const report = buildDirectEquityCompleteHistory({ holdings, ledgerRows: prepared,
    terminalDate: "2026-10-08", includeWorkingHistory: true });
  const target = report.currencies[0].securities.find(s => s.name === holding.companyName)!;
  assert.equal(target.quantityReconciliation.status, "MATCHED");
  assert.equal(target.quantityReconciliation.currentQuantity, 64650);
  assert.equal(target.terminalValue, holding.currentValue);
  assert.deepEqual(target.flows.map(f => [f.date, f.amount]),
    [["2022-04-01", -347396768], ["2026-10-08", holding.currentValue]]);
  assert.notEqual(target.xirrPct, null);
  assert.deepEqual({ rows, holdings }, original);
  assert.deepEqual(projectStockLedgerSnapshotLinks(holdings, [], linked), linked);
});

test("R009 association follows a unique unchanged target lineage, including the database resolver", async () => {
  const { rows, holding } = reviewedPurchaseFixture();
  const next = { ...holding, id: "next-snapshot", positionId: holding.id };
  const linked = projectStockLedgerSnapshotLinks([next], [], rows);
  assert.equal(linked.find(row => row.id === r.purchaseId)!.appliedHoldingId, next.id);
  const tx = { select: () => ({ from: () => ({ innerJoin: () => ({
    innerJoin: () => ({ where: async () => [] }),
  }) }) }) };
  assert.deepEqual(await resolveStockLedgerSnapshotLinks(tx, r.tenantId, [next], rows), linked);
});

test("changed correction-chain facts, scope or additional source evidence fail closed", () => {
  const { rows, holding } = reviewedPurchaseFixture();
  const blocked = projectStockLedgerSnapshotLinks([], [], rows);
  for (const row of blocked) {
    for (const change of [
      { tenantId: "different" }, { portfolioId: "different" }, { entityId: "different" },
      { currency: "USD" }, { quantity: 64651 }, { price: 5374 }, { amount: row.amount + 32 },
      { tradeDate: "2022-04-02" }, { ticker: "OTHER" }, { isin: "OTHER" },
      { appliedHoldingId: "OTHER" }, { appliedSnapshotId: "OTHER" },
      { correctionOfTransactionId: "OTHER" }, { reversalOfTransactionId: "OTHER" },
      { entryMode: "HISTORY_ONLY" }, { action: "DIVIDEND" }, { assetType: "mutual_fund" },
      { portfolioType: "LRS" }, { contractNoteImportId: "note" }, { sourceFileHash: "file" },
      { charges: 0 }, { grossAmount: 1 }, { withholdingTax: 1 }, { accountId: "OTHER" },
      { realizedGain: 1 }, { avgCostAtSale: 1 }, { signedCashAmount: 1 },
      { nativeDebit: 1 }, { nativeCredit: 1 }, { taxJurisdiction: "OTHER" },
      { sourceReference: "reference" }, { tableSource: "table" }, { evidenceJson: {} },
      { reconciliationJson: {} }, { exchange: "OTHER" }, { series: "OTHER" },
      { brokerTradeId: "trade" }, { brokerOrderId: "order" },
      { valueDate: "2022-04-02" }, { linkedEventId: "event" }, { legKind: "CASH" },
      { needsReview: true }, { reconciliationStatus: "CONFLICT" },
      { positionLinkBlocked: false }, { positionLinkSourceMissing: false },
      { positionLinkHistorical: true }, { positionLinkSourceVerified: true },
    ]) {
      const changed = blocked.map(b => b.id === row.id ? { ...b, ...change } : b);
      assert.deepEqual(projectReviewedStockPurchaseAssociation([holding], changed), changed,
        `${row.id} ${JSON.stringify(change)}`);
    }
  }
  for (const changed of [
    blocked.slice(1), [...blocked, { ...blocked[0], id: "extra-source-row" }],
    [...blocked, { ...blocked[0], id: "new-correction", appliedHoldingId: "OTHER",
      correctionOfTransactionId: r.purchaseId }],
    [...blocked, { ...blocked[0], id: "new-reversal", appliedHoldingId: "OTHER",
      reversalOfTransactionId: r.purchaseId }],
  ]) assert.deepEqual(projectReviewedStockPurchaseAssociation([holding], changed), changed);
});

test("PostgreSQL REAL decimal serialization matches without rewriting the ledger amount", () => {
  const { rows, holding } = reviewedPurchaseFixture();
  const returned = rows.map(row => ({ ...row, amount: row.amount > 0 ? 347396770 : -347396770 }));
  const original = structuredClone(returned);
  const linked = projectStockLedgerSnapshotLinks([holding], [], returned);
  const purchase = linked.find(row => row.id === r.purchaseId)!;
  assert.equal(purchase.positionLinkBlocked, false);
  assert.equal(purchase.amount, 347396770);
  assert.deepEqual(returned, original);
});

test("changed, ambiguous, removed, foreign or contradictory positions remain blocked", () => {
  const { rows, holding } = reviewedPurchaseFixture();
  for (const change of [
    { id: "new-root" }, { positionId: "new-root" }, { securityId: "OTHER" },
    { portfolioId: "OTHER" }, { entityId: "OTHER" }, { currency: "USD" },
    { ticker: "OTHER" }, { isin: "OTHER" }, { accountId: "OTHER" },
    { quantity: 64649 }, { avgCost: 5374 }, { purchaseValue: 347396768 },
    { purchaseDate: "2026-08-28" }, { rawRowJson: { __removedDirectStock: true } },
  ]) assert.equal(projectStockLedgerSnapshotLinks([{ ...holding, ...change }], [], rows)
    .find(row => row.id === r.purchaseId)!.positionLinkBlocked, true, JSON.stringify(change));
  const twin = { ...holding, id: "ambiguous", positionId: holding.id };
  assert.equal(projectStockLedgerSnapshotLinks([holding, twin], [], rows)
    .find(row => row.id === r.purchaseId)!.positionLinkBlocked, true);
  const contradictory = { ...holding, id: r.sourceId, entityId: "other-owner" };
  assert.equal(projectStockLedgerSnapshotLinks([holding], [contradictory], rows)
    .find(row => row.id === r.purchaseId)!.positionLinkBlocked, true);
});

test("R007–R008 remain separate estimated closed history after associating R009", () => {
  const { rows, holding, otherHolding } = reviewedPurchaseFixture();
  const e = approvedEstimatedClosedStockPurchase;
  const sales = e.sales.map(s => ({
    tenantId: e.tenantId, portfolioId: e.portfolioId, entityId: e.entityId,
    id: s.id, name: "Example exited investment", appliedHoldingId: e.holdingId,
    appliedSnapshotId: e.snapshotId, portfolioType: "DIRECT_EQUITY", assetType: "equity",
    currency: "INR", action: "SELL", entryMode: "APPLIED", tradeDate: s.date,
    quantity: s.quantity, price: Math.fround(s.price), amount: s.amount,
    avgCostAtSale: e.averageCost, realizedGain: s.reportedGain,
  }));
  const holdings = [holding, otherHolding];
  const combined = [...rows, ...sales];
  const original = structuredClone({ combined, holdings });
  const prepared = prepareDirectStockWorkingHistory(holdings,
    projectStockLedgerSnapshotLinks(holdings, [], combined));
  const report = buildDirectEquityCompleteHistory({ holdings, ledgerRows: prepared,
    terminalDate: "2026-10-08", includeWorkingHistory: true });
  const exited = report.currencies[0].securities.find(s => s.historyEstimated)!;
  assert.equal(exited.quantityReconciliation.currentQuantity, 0);
  assert.equal(exited.quantityReconciliation.status, "MATCHED");
  assert.ok(Math.abs(exited.realizedGain! - 229181042.6755371) < 1e-6);
  assert.ok(Math.abs(exited.xirrPct! - 33.13105420601129) < 1e-6);
  const target = report.currencies[0].securities.find(s => s.name === holding.companyName)!;
  assert.equal(target.quantityReconciliation.currentQuantity, 64650);
  assert.equal(target.flows.length, 2);
  assert.deepEqual({ combined, holdings }, original);
});

test("dated positions retain their shares without repeated acquisition or correction flows", async () => {
  const { rows, holding } = reviewedPurchaseFixture();
  const linked = projectStockLedgerSnapshotLinks([holding], [], rows);
  const report = buildDirectEquityCompleteHistory({ holdings: [holding],
    ledgerRows: prepareDirectStockWorkingHistory([holding], linked),
    terminalDate: "2026-10-08", includeWorkingHistory: true });
  const dated = await buildDatedStockHistory({
    from: "2026-04-01", to: "2026-10-08", today: "2026-10-08",
    securities: report.currencies.flatMap(c => c.securities),
    value: async (_security, quantity, date) => ({
      marketValue: quantity * 5500, priceDate: date, source: "historical_stock_close",
    }),
  });
  assert.equal(dated.investments.length, 1);
  assert.equal(dated.investments[0].status, "ok");
  assert.equal(dated.investments[0].events.length, 0);
  assert.equal(dated.investments[0].openingQuantity, 64650);
  assert.equal(dated.investments[0].closingQuantity, 64650);
  assert.equal(dated.investments[0].startValue, 64650 * 5500);
});
