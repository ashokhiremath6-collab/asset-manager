import test from "node:test";
import assert from "node:assert/strict";
import { prepareDirectStockWorkingHistory, markDirectStockIdentityConflicts } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { calculateStockHoldingPerformance } from "./stock-holding-performance";

const holding = { id: "h", portfolioId: "p", entityId: "owner", companyName: "Example", isin: "ISIN1",
  currency: "INR", quantity: 100, currentValue: 12000, purchaseValue: 10000, purchaseDate: "2024-01-01", terminalDate: "2024-12-31" };
const buy = { id: "buy", portfolioId: "p", entityId: "owner", appliedHoldingId: "h", isin: "ISIN1",
  currency: "INR", action: "BUY", quantity: 100, amount: 10000, tradeDate: "2024-01-01" };
test("verified broker alias does not block separate Triveni allotment and purchase lots", () => {
  const lots = markDirectStockIdentityConflicts([
    { ...holding, id: "allotment", companyName: "Triveni Power Transmission Ltd", isin: "INE2WKE01011", quantity: 7533 },
    { ...holding, id: "new-buy", companyName: "TRIVENI POWER TRANSM", isin: "INE2WKE01011", quantity: 11000 },
  ]);
  assert.equal(lots.length, 2);
  assert.equal(lots[0].workingHistoryIssue, undefined);
  assert.equal(lots[1].workingHistoryIssue, undefined);
  assert.equal(lots.reduce((sum, row) => sum + row.quantity, 0), 18533);
  const conflicting = markDirectStockIdentityConflicts([
    lots[0], { ...lots[1], companyName: "Triveni Engineering & Industries Ltd." },
  ]);
  assert.ok(conflicting.every(row => row.workingHistoryIssue));
});
function parity(rows: any[], h = holding) {
  const position = calculateStockHoldingPerformance({
    holding: h, portfolioId: "p", transactions: rows, allowIdentityMatch: true,
    snapshotDate: h.terminalDate, currency: "INR",
  });
  const report = buildDirectEquityCompleteHistory({ holdings: [h],
    ledgerRows: prepareDirectStockWorkingHistory([h], rows), terminalDate: h.terminalDate });
  const security = report.currencies[0].securities.find(s => s.entityId === h.entityId)!;
  assert.equal(position.calculatedXirr, security.xirrPct);
  assert.equal(position.terminalValue, security.terminalValue);
  return { position, security, report };
}
test("list/detail/report use one working-history pipeline through edits, reversals and baseline restoration", () => {
  for (const rows of [
    [], [buy],
    [buy, { ...buy, id: "replacement", amount: 9000, correctionOfTransactionId: "buy" }],
    [buy, { ...buy, id: "reversal", reversalOfTransactionId: "buy" }],
    [buy, { ...buy, id: "partial", quantity: 50, correctionOfTransactionId: "buy" }],
  ]) parity(rows);
});
test("net dividends, fees and later distributions have identical inclusion rules", () => {
  const rows = [buy,
    { ...buy, id: "dividend", action: "DIVIDEND", quantity: 0, amount: 80, tradeDate: "2024-06-01" },
    { ...buy, id: "fee", action: "FEE", quantity: 0, amount: 5, tradeDate: "2024-06-02" },
    { ...buy, id: "later", action: "DIVIDEND", quantity: 0, amount: 1000, tradeDate: "2025-01-01" },
  ];
  const { position, security } = parity(rows);
  assert.equal(position.afterValuationFlowCount, 1);
  assert.equal(security.flows.reduce((n, f) => n + f.amount, 0), 2075);
});
test("final matching quantity never hides an earlier oversell on the position page", () => {
  const { position, security } = parity([
    { ...buy, id: "sale", action: "SELL", quantity: 10, amount: 1100, tradeDate: "2023-12-31" },
    { ...buy, quantity: 110, amount: 11000 },
  ]);
  assert.equal(position.calculatedXirr, null);
  assert.equal(security.quantityReconciliation.status, "MATCHED");
  assert.match(position.unavailableReason!, /exceeds acquired/);
});
test("future purchase dates block both position and report, rather than silently reusing a baseline", () => {
  assert.equal(parity([{ ...buy, tradeDate: "2025-01-01" }]).position.calculatedXirr, null);
});
test("legacy manual linking is unique and owner/book scoped; imported names are never auto-linked", () => {
  const legacy = { ...holding, isin: null };
  const manual = { ...buy, isin: null, name: "Example", appliedHoldingId: null };
  const result = prepareDirectStockWorkingHistory([legacy], [manual]);
  assert.equal(result[0].appliedHoldingId, "h");
  for (const changes of [{ entityId: null }, { entityId: "other" }, { portfolioId: "other" }, { contractNoteImportId: "note" }]) {
    assert.equal(prepareDirectStockWorkingHistory([legacy], [{ ...manual, ...changes }])[0].appliedHoldingId, null);
  }
  assert.equal(prepareDirectStockWorkingHistory([legacy, { ...legacy, id: "h2" }], [manual])[0].appliedHoldingId, null);
});
test("portfolio return is calculated from dated flows, not averaged security percentages", () => {
  const other = { ...holding, id: "h2", isin: "ISIN2", currentValue: 40000, quantity: 200, purchaseValue: 20000 };
  const rows = [buy, { ...buy, id: "b2", appliedHoldingId: "h2", isin: "ISIN2", quantity: 200, amount: 20000 }];
  const result = buildDirectEquityCompleteHistory({ holdings: [holding, other],
    ledgerRows: prepareDirectStockWorkingHistory([holding, other], rows), terminalDate: holding.terminalDate });
  const currency = result.currencies[0];
  assert.ok(Math.abs(currency.consolidated.xirrPct! - (52000 / 30000 - 1) * 100) < 0.3);
  assert.notEqual(currency.consolidated.xirrPct, currency.securities.reduce((n, s) => n + s.xirrPct!, 0) / 2);
});

test("conflicting current identities fail closed instead of pooling different companies", () => {
  const guarded = markDirectStockIdentityConflicts([holding, { ...holding, id: "other", companyName: "Different Company" }]);
  assert.ok(guarded.every(h => /Conflicting security identity/.test(h.workingHistoryIssue || "")));
  const rows = prepareDirectStockWorkingHistory(guarded, [buy]);
  assert.equal(rows.filter(r => r.id.startsWith("saved-purchase:")).length, 0);
  for (const h of guarded) {
    const position = calculateStockHoldingPerformance({
      holding: h, portfolioId: "p", transactions: [buy], snapshotDate: h.terminalDate,
      currency: "INR", allowIdentityMatch: false,
    });
    assert.equal(position.calculatedXirr, null);
  }
});

test("an unassigned legacy overlap is explicit and never silently assigned, merged or given a synthetic purchase", () => {
  const guarded = markDirectStockIdentityConflicts([holding, { ...holding, id: "legacy", entityId: null }]);
  assert.equal(guarded[0].workingHistoryIssue, undefined);
  assert.match(guarded[1].workingHistoryIssue!, /Legacy unassigned/);
  assert.equal(guarded[1].entityId, null);
  const prepared = prepareDirectStockWorkingHistory(guarded, []);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].appliedHoldingId, holding.id);
});