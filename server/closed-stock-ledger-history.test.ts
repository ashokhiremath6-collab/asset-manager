import test from "node:test";
import assert from "node:assert/strict";
import { projectStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { manualEvidenceSignature, projectManualEvidenceLinks } from "./contract-note-evidence-links";

const scope = { tenantId: "tenant", portfolioId: "stocks", entityId: "owner", entityName: "Owner", currency: "INR" };
const buy = { ...scope, id: "buy", name: "Example", appliedHoldingId: "missing-source",
  action: "BUY", tradeDate: "2024-01-01", quantity: 100, amount: 10000, entryMode: "HISTORY_ONLY" };
const sell = { ...buy, id: "sell", action: "SELL", tradeDate: "2025-01-01", amount: 11000 };
const calculate = (rows: any[], sources: any[] = [], current: any[] = []) =>
  buildDirectEquityCompleteHistory({
    holdings: current,
    ledgerRows: prepareDirectStockWorkingHistory(current, projectStockLedgerSnapshotLinks(current, sources, rows)),
    terminalDate: "2026-01-01",
  }).currencies[0];

test("a closed manual ledger survives missing snapshot rows without creating or linking a current holding", () => {
  const originals = [buy, sell];
  const before = structuredClone(originals);
  const report = calculate(originals);
  assert.equal(report.securities.length, 1);
  assert.equal(report.securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(report.consolidated.terminalValue, 0);
  assert.equal(report.consolidated.realizedGain, 1000);
  assert.ok(Math.abs(report.consolidated.xirrPct! - 10) < 0.1);
  assert.deepEqual(originals, before);
});

test("reviewed broker fills join the exact closed manual cycle, counted only once", () => {
  const fills = Array.from({ length: 10 }, (_, i) => ({
    ...scope, id: `fill-${i}`, name: "BROKER SHORT NAME", action: "SELL",
    tradeDate: sell.tradeDate, quantity: 10, amount: 1100, isin: "ISIN1",
    contractNoteImportId: "note", reconciliationStatus: "RECORDED_NEW",
  }));
  const other = [{ ...buy, id: "other-buy", appliedHoldingId: "another-missing-source" },
    { ...sell, id: "other-sell", appliedHoldingId: "another-missing-source" }];
  const note = { id: "note", manualEvidenceLinks: [{
    manualId: sell.id, fillIds: fills.map(f => f.id), manualSignature: manualEvidenceSignature(sell),
  }] };
  const originals = [buy, sell, ...other, ...fills];
  const before = structuredClone(originals);
  const report = calculate(projectManualEvidenceLinks(originals, [note]));
  assert.equal(report.securities.length, 2, "no separate evidence-only blocker");
  assert.ok(report.securities.every(s => s.xirrPct != null));
  assert.equal(report.consolidated.realizedGain, 2000);
  assert.equal(report.consolidated.reconciliation.matchedContractRows, 10);
  assert.deepEqual(report.consolidated.flows, calculate([buy, sell, ...other]).consolidated.flows);
  assert.deepEqual(originals, before, "stored fills and manual rows remain unchanged");
  const changed = calculate(projectManualEvidenceLinks(
    [{ ...buy }, { ...sell, amount: 11500 }, ...fills], [note],
  ));
  assert.ok(changed.securities.some(row => row.xirrPct == null),
    "changed reviewed evidence stays unavailable at position level");
  assert.ok(changed.consolidated.xirrCoverage.excludedPositionCount > 0);
  assert.notEqual(changed.consolidated.xirrPct, null, "eligible manual history is not suppressed by excluded evidence");
});

test("partial, reversed, corrected, oversold and conflicting missing-source histories still block XIRR", () => {
  for (const rows of [
    [buy],
    [buy, { ...sell, quantity: 99 }],
    [buy, sell, { ...sell, id: "reverse", reversalOfTransactionId: sell.id }],
    [buy, sell, { ...sell, id: "replacement", correctionOfTransactionId: sell.id, quantity: 99 }],
    [buy, { ...sell, tradeDate: "2023-01-01" }],
    [{ ...buy, isin: "ISIN1" }, { ...sell, isin: "ISIN2" }],
    [buy, { ...sell, entityId: "other-owner" }],
    [buy, { ...sell, portfolioId: "other-book" }],
    [buy, { ...sell, currency: "USD" }],
    [buy, { ...sell, amount: 0 }],
  ]) assert.ok(calculate(rows).securities.every(s => s.xirrPct == null));
});

test("known source rejections cannot qualify as missing-source closed history", () => {
  const source = { id: buy.appliedHoldingId, ...scope, isin: "ISIN1" };
  for (const rejected of [
    { ...source, entityId: "other-owner" },
    { ...source, portfolioId: "other-book" },
    { ...source, currency: "USD" },
    { ...source, rawRowJson: { __removedDirectStock: true } },
  ]) assert.equal(calculate([buy, sell], [rejected]).consolidated.xirrPct, null);
});

test("a fresh same-ISIN position keeps its own history, and correction chains resolve before checking exits", () => {
  const current = { ...scope, id: "fresh", companyName: "Example", isin: "ISIN1",
    quantity: 10, purchaseValue: 1000, purchaseDate: "2025-06-01", currentValue: 1200, terminalDate: "2026-01-01" };
  const corrected = { ...sell, id: "replacement", correctionOfTransactionId: sell.id };
  const report = calculate([{ ...buy, isin: "ISIN1" }, { ...sell, quantity: 90 }, corrected], [], [current]);
  assert.equal(report.securities.length, 2);
  assert.ok(report.securities.every(s => s.xirrPct != null));
  assert.equal(report.consolidated.terminalValue, 1200);
});