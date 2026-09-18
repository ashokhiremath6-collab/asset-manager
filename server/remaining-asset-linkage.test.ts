import assert from "node:assert/strict";
import { test } from "node:test";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { calculatePmsStatementPerformance } from "./pms-statement-performance";
import { debtFundPerformance } from "./debt-fund-performance";
import { loadEffectiveLrsRecordHistory, loadEffectiveLrsLedgerCashFlows, type LrsHistoryReadSnapshot } from "./lrs-record-history";

const opening = {
  id: "opening", date: "2024-01-01", amount: 100, type: "INVESTMENT",
  currency: "USD", entityId: "owner", portfolioId: "fund",
};
const scope = { currency: "USD", entityId: "owner", portfolioIds: ["fund"] };

test("PMS and Alternatives reject conflicting owner, currency and investment-account links", () => {
  for (const conflict of [{ currency: "INR" }, { entityId: "other-owner" }, { portfolioId: "other-fund" }]) {
    const result = calculatePmsXirrComparison({
      scope, flows: [opening, { ...opening, id: "wrong", type: "CONTRIBUTION", ...conflict }],
      currentValue: 120, terminalDate: "2025-01-01", includeCashFlows: true,
    });
    assert.equal(result.calculatedXirr, null);
    assert.equal(result.postTaxAbsoluteGain, null);
    assert.equal(result.invalidFlowCount, 1);
    assert.ok(result.linkageIssue);
    assert.deepEqual(result.xirrCashFlows, []);
  }
});

test("a corrected currency retires the bad original; a reversed correction never resurrects it", () => {
  const original = { ...opening, currency: "INR" };
  const correction = { ...opening, id: "corrected", supersedesId: original.id, entryKind: "CORRECTION" };
  const result = calculatePmsXirrComparison({
    scope, flows: [original, correction], currentValue: 120, terminalDate: "2025-01-01",
  });
  assert.equal(result.linkageIssue, null);
  assert.equal(result.includedFlowCount, 1);
  assert.ok(result.calculatedXirr != null);
  const reversed = calculatePmsXirrComparison({
    scope, flows: [original, correction, { ...correction, id: "reversal", entryKind: "REVERSAL", supersedesId: correction.id }],
    currentValue: 120, terminalDate: "2025-01-01",
  });
  assert.equal(reversed.activeFlowCount, 0);
  assert.equal(reversed.calculatedXirr, null);
});

test("closed alternative investments retain distributions and withholding without inventing terminal proceeds", () => {
  const result = calculatePmsXirrComparison({
    scope,
    flows: [opening,
      { ...opening, id: "income", date: "2024-06-01", type: "INTEREST", amount: 8, grossAmount: 10, withholdingTax: 2 },
      { ...opening, id: "exit", date: "2025-01-01", type: "PRINCIPAL_REPAYMENT", amount: 110 }],
    currentValue: 0, terminalDate: "2025-01-01", includeCashFlows: true,
  });
  assert.ok(result.calculatedPostTaxXirr != null);
  assert.equal(result.totalReturned, 118);
  assert.equal(result.totalTaxPaid, 2);
  assert.equal(result.postTaxAbsoluteGain, 18);
  assert.equal(result.xirrCashFlows?.length, 3);
});

test("PMS statement continuity preserves the ledger conflict instead of reporting a partial return", () => {
  const result = calculatePmsStatementPerformance({
    currency: "USD", entityId: "owner", purchaseDate: "2024-01-01",
    entries: [{ latest: { sourceName: "PMS Statement", asOfDate: "2025-01-01", totalValue: 120 }, holdings: [] }],
    flows: [opening, { ...opening, id: "foreign", currency: "EUR", type: "CONTRIBUTION" }],
  });
  assert.equal(result.calculationStatus, "incomplete");
  assert.match(result.unavailableReason!, /currency conflicts/i);
  assert.deepEqual(result.xirrCashFlows, []);
});

test("debt history and valuations cannot cross owner or native currency boundaries", () => {
  const fund = { entityId: "owner", purchaseDate: "2024-01-01", investedAmount: 100, currentValue: 120, sourceAsOfDate: "2025-01-01" };
  const validFlow = { ...opening, currency: "INR" };
  for (const conflict of [{ currency: "USD" }, { entityId: "other-owner" }]) {
    const result = debtFundPerformance(fund, [validFlow, { ...validFlow, id: "bad", ...conflict }]);
    assert.equal(result.calculatedXirr, null);
    assert.match(result.unavailableReason!, /conflicts/i);
    const valuationResult = debtFundPerformance(fund, [validFlow], [{
      id: "value", amount: 120, valuationDate: "2025-01-01", currency: "INR", entityId: "owner", ...conflict,
    }]);
    assert.equal(valuationResult.calculatedXirr, null);
    assert.match(valuationResult.unavailableReason!, /conflicts/i);
  }
});

const trade = {
  id: "buy", tenantId: "tenant", portfolioId: "portfolio", entityId: "owner",
  appliedHoldingId: "holding", currency: "USD", action: "BUY", tradeDate: "2024-01-01",
  quantity: 10, price: 10, amount: 100, legKind: "SECURITY",
};
function snapshot(trades: any[], events: any[] = []): LrsHistoryReadSnapshot {
  const holding = { id: "holding", entityId: "owner", companyName: "Example", currency: "USD", quantity: 10, currentValue: 120 };
  return {
    tenantId: "tenant", trades, events,
    rows: [{ holding, metadata: null, portfolio: { id: "portfolio", tenantId: "tenant", entityId: "owner", currency: "USD", type: "FOREIGN_STOCKS" }, snapshotAsOfDate: "2025-01-01" }],
    correctedHoldings: new Map([[holding.id, holding]]),
  } as LrsHistoryReadSnapshot;
}

test("LRS resolves correction chains before selecting a holding or action", async () => {
  for (const successor of [
    { id: "reversal", reversalOfTransactionId: trade.id },
    { id: "elsewhere", correctionOfTransactionId: trade.id, appliedHoldingId: "other-holding" },
    { id: "different-action", correctionOfTransactionId: trade.id, action: "FEE" },
  ]) {
    const evidence = snapshot([trade, { ...trade, ...successor }], [{
      recordId: trade.id, sourceTradeTransactionId: trade.id, holdingId: "holding",
      version: 1, action: "BUY", amount: 105, quantity: 10, tradeDate: "2024-01-01", currency: "USD",
    }]);
    const history = await loadEffectiveLrsRecordHistory(null as any, "tenant", "holding", evidence);
    assert.deepEqual(history, [], JSON.stringify(successor));
  }
});

test("LRS quantity/cash projection does not revive a trade corrected onto another holding", async () => {
  const evidence = snapshot([trade, {
    ...trade, id: "corrected", correctionOfTransactionId: trade.id, appliedHoldingId: "other-holding",
  }]);
  const projection = await loadEffectiveLrsLedgerCashFlows(null as any, "tenant", "holding", undefined, undefined, { snapshot: evidence });
  assert.deepEqual(projection?.cashFlows, []);
  assert.equal(projection?.purchasedQuantity, 0);
});

test("LRS wrong-currency-only history is unavailable rather than relabelled", async () => {
  const diagnostics: any[] = [];
  const evidence = snapshot([{ ...trade, currency: "EUR" }]);
  const projection = await loadEffectiveLrsLedgerCashFlows(
    null as any, "tenant", "holding", row => diagnostics.push(row), undefined, { nativeOnly: true, snapshot: evidence },
  );
  assert.deepEqual(projection?.cashFlows, []);
  assert.match(diagnostics[0].reasonCode, /recorded in EUR.*holding currency is USD/i);
});