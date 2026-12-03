import assert from "node:assert/strict";
import test from "node:test";
import { projectDemergerLinkCheckpoints, projectDemergerDisplayDates } from "./stock-demerger-history-links";
import { projectStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const scope = { tenantId: "tenant", portfolioId: "book", entityId: "owner", currency: "INR" };
const before = { ...scope, id: "current", companyName: "Original Company", quantity: 200,
  purchaseValue: 10000, purchaseDate: "2025-01-15", rawRowJson: {} };
const source = { ...before, id: "older-statement" };
const parent = { ...before, purchaseValue: 7000, currentValue: 16000, rawRowJson: { mergerEventId: "event" } };
const child = { ...scope, id: "child", companyName: "New Company", quantity: 200,
  purchaseValue: 3000, currentValue: 6000, purchaseDate: before.purchaseDate };
const merger = { actionType: "DEMERGER", oldQuantity: 200, originalCost: 10000, costAllocationPercent: 30,
  receivedQuantity: 200, mergerDate: "2026-08-01", eligibilityDate: "2026-07-31", fractionalCash: 0, cashDate: null };
const leg = { ...scope, linkedEventId: "event", amount: 0, entryMode: "APPLIED", quantity: 200,
  name: parent.companyName, appliedHoldingId: parent.id, tradeDate: "2026-07-31",
  evidenceJson: { merger, carriedCost: 3000, fractionalCost: 0 } };
const trades = [
  { ...scope, id: "purchase", action: "BUY", name: before.companyName, appliedHoldingId: source.id,
    tradeDate: before.purchaseDate, quantity: 200, amount: 10000, entryMode: "HISTORY_ONLY" },
  { ...scope, id: "dividend", action: "DIVIDEND", name: before.companyName, appliedHoldingId: source.id,
    tradeDate: "2026-02-01", quantity: 0, amount: 100, entryMode: "HISTORY_ONLY" },
  { ...leg, id: "out", action: "MERGER_OUT" },
  { ...leg, id: "retained", action: "MERGER_IN",
    evidenceJson: { ...leg.evidenceJson, carriedCost: 7000, demergerLeg: "RETAINED" } },
  { ...leg, id: "received", action: "MERGER_IN", appliedHoldingId: child.id,
    name: child.companyName, tradeDate: merger.mergerDate },
];
const corrections = [{ tenantId: scope.tenantId, holdingId: parent.id, beforeValues: before, afterValues: parent }];

test("a copied retained position uses its original approved pre-demerger checkpoint for linking only", () => {
  const copy = { ...parent, id: "copied-parent", positionId: parent.id };
  const [checkpoint] = projectDemergerLinkCheckpoints(scope.tenantId, [copy, child], trades, corrections);
  assert.equal(checkpoint.id, copy.id);
  assert.equal((checkpoint as any).purchaseValue, before.purchaseValue);
  assert.equal((checkpoint as any).quantity, before.quantity);
  assert.equal(copy.purchaseValue, parent.purchaseValue);
});

test("allotment date display preserves original dates, financial fields and XIRR even when cost coverage is unavailable", () => {
  const holdings = [parent, child];
  const display = projectDemergerDisplayDates(scope.tenantId, holdings, trades);
  assert.equal(display[0], parent);
  assert.equal(display[1].demergerAllotmentDate, merger.mergerDate);
  assert.equal(display[1].purchaseDate, before.purchaseDate);
  assert.deepEqual({ ...display[1], demergerAllotmentDate: undefined },
    { ...child, demergerAllotmentDate: undefined });
  const args = { ledgerRows: prepareDirectStockWorkingHistory(holdings, trades), terminalDate: "2026-08-08" };
  assert.deepEqual(buildDirectEquityCompleteHistory({ ...args, holdings: display }),
    buildDirectEquityCompleteHistory({ ...args, holdings }));
  assert.equal(child.purchaseDate, "2025-01-15");
});

test("allotment metadata cannot come from another owner, book, tenant, invalid date, conflicting event or reversed receipt", () => {
  for (const changes of [
    { tenantId: "other" }, { entityId: "other" }, { portfolioId: "other" }, { currency: "USD" },
    { positionLinkBlocked: true }, { tradeDate: "2026-08-02" },
    { evidenceJson: { merger: { ...merger, mergerDate: "invalid" } } },
    { evidenceJson: { merger: { ...merger, actionType: "CONVERSION" } } },
  ]) {
    const rows = trades.map(row => row.id === "received" ? { ...row, ...changes } : row);
    assert.equal(projectDemergerDisplayDates(scope.tenantId, [child], rows)[0].demergerAllotmentDate, undefined);
  }
  const conflicting = [...trades, { ...trades[4], id: "conflict", linkedEventId: "another-event" }];
  assert.equal(projectDemergerDisplayDates(scope.tenantId, [child], conflicting)[0].demergerAllotmentDate, undefined);
  const reversed = [...trades, { ...trades[4], id: "undo", entryKind: "REVERSAL",
    supersedesId: "received", reversalOfId: "received" }];
  assert.equal(projectDemergerDisplayDates(scope.tenantId, [child], reversed)[0].demergerAllotmentDate, undefined);
});

test("saved pre-demerger checkpoint restores legacy history links and both XIRRs without changing financial records", () => {
  const originals = structuredClone({ parent, child, trades, corrections });
  const ordinary = projectStockLedgerSnapshotLinks([parent, child], [source], trades);
  assert.equal(ordinary.find(r => r.id === "purchase")!.positionLinkBlocked, true);
  const checkpoints = projectDemergerLinkCheckpoints(scope.tenantId, [parent, child], trades, corrections);
  const linked = projectStockLedgerSnapshotLinks(checkpoints, [source], trades);
  assert.equal(linked.find(r => r.id === "purchase")!.appliedHoldingId, parent.id);
  const report = buildDirectEquityCompleteHistory({
    holdings: [parent, child], ledgerRows: prepareDirectStockWorkingHistory([parent, child], linked),
    terminalDate: "2026-08-08", includeWorkingHistory: true,
  });
  const result = report.currencies[0];
  assert.equal(result.securities.length, 2);
  for (const security of result.securities) {
    assert.equal(security.demergerFlowsVerified, true, JSON.stringify(security.reconciliation));
    assert.notEqual(security.xirrPct, null);
    assert.notEqual(security.currentHoldingsXirrPct, null);
  }
  const flows = result.securities.flatMap(s => s.flows);
  assert.equal(flows.filter(f => f.date === before.purchaseDate).reduce((n, f) => n + f.amount, 0), -10000);
  assert.equal(flows.filter(f => f.date === "2026-02-01").reduce((n, f) => n + f.amount, 0), 100);
  assert.equal(flows.some(f => f.date === merger.mergerDate), false);
  assert.notEqual(result.consolidated.xirrPct, null);
  assert.deepEqual({ parent, child, trades, corrections }, originals);
});

test("Triveni receiving XIRR retains verified purchases and broker sales after its predecessor fully exits", () => {
  const oldName = "Triveni Engineering & Industries Ltd.";
  const oldIsin = "INE256C01024";
  const newIsin = "INE2WKE01011";
  const sources = [
    { ...source, companyName: oldName, isin: null, ticker: null },
    { ...parent, companyName: oldName, isin: null, ticker: null },
  ];
  const receiving = { ...child, companyName: "Triveni Power Transmission Ltd", isin: newIsin };
  const ledger = trades.map(row => ({
    ...row,
    name: row.id === "received" ? receiving.companyName : oldName,
    isin: row.id === "received" ? newIsin : null,
    evidenceJson: row.evidenceJson ? {
      ...row.evidenceJson, merger: { ...merger, newIsin },
    } : undefined,
  }));
  const sale = { ...scope, id: "broker-exit", name: oldName, isin: oldIsin, action: "SELL",
    tradeDate: "2026-08-02", quantity: 200, amount: 14000, contractNoteImportId: "exit-note" };
  const allRows = [...ledger, sale];
  const original = structuredClone({ sources, receiving, allRows });
  const linked = projectStockLedgerSnapshotLinks([receiving], sources, allRows);
  const report = buildDirectEquityCompleteHistory({
    holdings: [receiving], ledgerRows: prepareDirectStockWorkingHistory([receiving], linked),
    terminalDate: "2026-08-08",
  });
  const result = report.currencies[0];
  const target = result.securities.find(s => s.name === receiving.companyName)!;
  const predecessor = result.securities.find(s => s.name !== receiving.companyName)!;
  assert.equal(result.securities.length, 2);
  assert.equal(predecessor.quantityReconciliation.currentQuantity, 0);
  assert.equal(predecessor.quantityReconciliation.status, "MATCHED");
  assert.equal(target.demergerFlowsVerified, true, JSON.stringify(target.reconciliation));
  assert.notEqual(target.xirrPct, null);
  assert.notEqual(target.currentHoldingsXirrPct, null);
  assert.equal(target.flows.find(f => f.date === before.purchaseDate)!.amount, -3000);
  assert.equal(target.flows.some(f => f.date === merger.mergerDate), false);
  assert.deepEqual({ sources, receiving, allRows }, original);

  // Conflicting corporate-action ownership cannot identify the old sources.
  for (const change of [{ entityId: "foreign" }, { tenantId: "foreign" },
    { currency: "USD" }, { positionLinkBlocked: true }]) {
    const invalid = allRows.map(row => row.id === "received" ? { ...row, ...change } : row);
    const blocked = projectStockLedgerSnapshotLinks([receiving], sources, invalid);
    assert.equal(blocked.find(row => row.id === "purchase")!.positionLinkHistorical, undefined);
  }
});

test("missing, conflicting, foreign or changed-identity checkpoints cannot rescue a history association", () => {
  for (const rows of [
    [],
    [...corrections, ...corrections],
    [{ ...corrections[0], tenantId: "other-tenant" }],
    [{ ...corrections[0], beforeValues: { ...before, entityId: "other-owner" } }],
    [{ ...corrections[0], beforeValues: { ...before, companyName: "Different Company" } }],
    [{ ...corrections[0], beforeValues: { ...before, purchaseDate: "2024-01-01" } }],
    [{ ...corrections[0], beforeValues: { ...before, purchaseValue: NaN } }],
  ]) {
    assert.deepEqual(projectDemergerLinkCheckpoints(scope.tenantId, [parent, child], trades, rows), [parent, child]);
  }
  assert.deepEqual(projectDemergerLinkCheckpoints("other-tenant", [parent, child], trades, corrections), [parent, child]);
});

test("ambiguous legacy copies and earlier rejected links stay blocked after a checkpoint is available", () => {
  const checkpoints = projectDemergerLinkCheckpoints(scope.tenantId, [parent, child], trades, corrections);
  const competing = { ...before, id: "different-position" };
  const ambiguous = projectStockLedgerSnapshotLinks([...checkpoints, competing], [source], trades);
  assert.equal(ambiguous.find(r => r.id === "purchase")!.positionLinkBlocked, true);
  const rejected = trades.map(r => r.id === "purchase" ? { ...r, positionLinkBlocked: true } : r);
  assert.equal(projectStockLedgerSnapshotLinks(checkpoints, [source], rejected)
    .find(r => r.id === "purchase")!.positionLinkBlocked, true);
});

test("read-time XIRR ignores immaterial INR cost gaps, but preserves actual cash and rejects material or foreign gaps", () => {
  for (const [gap, currency, available] of [
    [70, "INR", true], [1999, "INR", true], [2000, "INR", false],
    [103053.72, "INR", false], [70, "USD", false],
  ] as const) {
    const holdings = [parent, child].map(h => ({ ...h, currency }));
    const ledger = trades.map(row => ({ ...row, currency,
      amount: row.id === "purchase" ? 10000 + gap : row.amount }));
    const beforeCopy = { ...source, currency };
    const audit = corrections.map(c => ({ ...c,
      beforeValues: { ...before, currency }, afterValues: { ...parent, currency } }));
    const checkpoints = projectDemergerLinkCheckpoints(scope.tenantId, holdings, ledger, audit);
    const linked = projectStockLedgerSnapshotLinks(checkpoints, [beforeCopy], ledger);
    const report = buildDirectEquityCompleteHistory({
      holdings, ledgerRows: prepareDirectStockWorkingHistory(holdings, linked), terminalDate: "2026-08-08",
    });
    const result = report.currencies[0];
    assert.equal(result.securities.every(s => s.demergerFlowsVerified && s.xirrPct !== null), available,
      JSON.stringify({ gap, currency, reasons: result.securities.map(s => s.reconciliation.warnings) }));
    assert.equal(result.securities.flatMap(s => s.flows).filter(f => f.date === before.purchaseDate)
      .reduce((sum, f) => sum + f.amount, 0), -(10000 + gap));
    assert.equal(parent.purchaseValue, 7000);
    assert.equal(child.purchaseValue, 3000);
  }
});
