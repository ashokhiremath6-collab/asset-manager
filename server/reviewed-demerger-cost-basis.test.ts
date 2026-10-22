import assert from "node:assert/strict";
import test from "node:test";
import { reviewedFifoDemerger as approval, reviewedDemergerCostBasis, isReviewedDemergerLeg } from "./reviewed-demerger-cost-basis";
import { replayDemergerHistory, datedDemergerProjection } from "./stock-demerger-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { projectLockedStockLedger } from "./stock-history-locks";
import { projectDemergerDisplayDates } from "./stock-demerger-history-links";
import { demergerStockAssignments } from "./demerger-stock-category";
import { calculateXIRR } from "@shared/xirr";

const scope = { tenantId: approval.tenantId, entityId: approval.entityId,
  portfolioId: approval.portfolioId, currency: "INR" };
function fixture(gap = 0) {
  const parent = { ...scope, id: approval.sourceHoldingId, companyName: "Original Company",
    securityId: "original-security",
    quantity: 24900, purchaseValue: 8641935.24, purchaseDate: "2024-06-12", currentValue: 4031310 };
  const child = { ...scope, id: approval.receivingHoldingId, companyName: "Receiving Company",
    isin: "INE2WKE01011", ticker: "TRIVENIPT",
    quantity: 8300, purchaseValue: 1337204.76, purchaseDate: "2024-06-12", currentValue: 5393340 };
  const merger = { actionType: "DEMERGER", oldQuantity: 24900, originalCost: 9979140,
    sourceHoldingId: approval.sourceHoldingId, newIsin: "INE2WKE01011",
    costAllocationPercent: 13.4, receivedQuantity: 8300, eligibilityDate: "2026-07-22",
    mergerDate: "2026-07-28", fractionalCash: 0, cashDate: null };
  const purchases = [
    ["2024-06-12", 14800, 5475704],
    ["2024-06-19", 18500, 7750945],
    ["2024-06-24", 10562, 4227546.12],
    ["2024-06-25", 5000, 2048050 + gap],
    ["2024-06-26", 15000, 5969850],
  ] as const;
  const rows = purchases.map(([tradeDate, quantity, amount], i) => ({
    ...scope, id: `buy-${i}`, action: "BUY", tradeDate, quantity, amount,
    appliedHoldingId: parent.id, name: parent.companyName, entryMode: "HISTORY_ONLY",
  }));
  rows.push(
    { ...scope, id: "sale-1", action: "SELL", tradeDate: "2026-03-04", quantity: 33786,
      amount: 13709683.08, appliedHoldingId: parent.id, name: parent.companyName, entryMode: "HISTORY_ONLY" },
    { ...scope, id: "sale-2", action: "SELL", tradeDate: "2026-03-05", quantity: 5176,
      amount: 2088774.80, appliedHoldingId: parent.id, name: parent.companyName, entryMode: "HISTORY_ONLY" },
  );
  const base = { ...scope, linkedEventId: approval.linkedEventId, amount: 0, entryMode: "APPLIED",
    appliedHoldingId: parent.id, name: parent.companyName, quantity: 24900, tradeDate: merger.eligibilityDate,
    evidenceJson: { merger, carriedCost: child.purchaseValue, fractionalCost: 0 } };
  const out = { ...base, id: approval.sourceTransactionId, action: "MERGER_OUT" };
  const retained = { ...base, id: approval.retainedTransactionId, action: "MERGER_IN",
    evidenceJson: { ...base.evidenceJson, carriedCost: parent.purchaseValue, demergerLeg: "RETAINED" } };
  const receiving = { ...base, id: approval.receivingTransactionId, action: "MERGER_IN", appliedHoldingId: child.id,
    name: child.companyName, quantity: child.quantity, tradeDate: merger.mergerDate };
  return { holdings: [parent, child], trades: [...rows, out, retained, receiving], rows, out, receiving };
}
function report(f = fixture()) {
  return buildDirectEquityCompleteHistory({ holdings: f.holdings,
    ledgerRows: prepareDirectStockWorkingHistory(f.holdings, f.trades),
    terminalDate: "2026-09-15", includeWorkingHistory: true });
}

test("protected source cash history keeps the exact approved demerger, both XIRRs and allotment date", () => {
  const f = fixture();
  const original = structuredClone(f);
  const lock = { ...scope, version: 2, positionId: approval.sourceHoldingId,
    holdingId: approval.sourceHoldingId, throughDate: "2026-10-13", baseline: {},
    transactions: f.rows, retiredTransactionIds: [], confirmedAt: "2026-10-13", fingerprint: "test" };
  const unapproved = { ...f.rows[0], id: "unapproved-backdated-buy" };
  const locked = projectLockedStockLedger(f.holdings, [...f.trades, unapproved], [lock]);
  assert.equal(locked.find(r => r.id === unapproved.id)?.reconciliationLockExcluded, true);
  for (const id of [approval.sourceTransactionId, approval.retainedTransactionId, approval.receivingTransactionId])
    assert.notEqual(locked.find(r => r.id === id)?.reconciliationLockExcluded, true);
  const result = buildDirectEquityCompleteHistory({ holdings: f.holdings,
    ledgerRows: prepareDirectStockWorkingHistory(f.holdings, locked),
    terminalDate: "2026-09-15", includeWorkingHistory: true });
  assert.equal(result.currencies[0].securities.length, 2);
  for (const s of result.currencies[0].securities) {
    assert.equal(s.demergerFlowsVerified, true, JSON.stringify(s.reconciliation));
    assert.notEqual(s.xirrPct, null);
    assert.notEqual(s.currentHoldingsXirrPct, null);
  }
  assert.equal(projectDemergerDisplayDates(scope.tenantId, f.holdings, locked)[1]
    .demergerAllotmentDate, "2026-07-28");
  assert.deepEqual(f, original);
});

test("the lock exemption cannot approve another event, owner, book, currency, modified or incomplete legs", () => {
  const f = fixture();
  assert.equal(isReviewedDemergerLeg(f.out, f.trades, f.holdings), true);
  for (const changed of [
    { id: "another" }, { linkedEventId: "another" }, { entityId: "another" },
    { tenantId: "another" }, { portfolioId: "another" }, { currency: "USD" },
    { amount: 1 }, { action: "BUY" }, { quantity: 24901 },
    { correctionOfTransactionId: "other" }, { reversalOfTransactionId: "other" },
  ]) {
    const row = { ...f.out, ...changed };
    assert.equal(isReviewedDemergerLeg(row, f.trades.map(t => t.id === f.out.id ? row : t), f.holdings), false);
  }
  assert.equal(isReviewedDemergerLeg(f.out, f.trades.slice(0, -1), f.holdings), false);
  assert.equal(isReviewedDemergerLeg(f.out, f.trades, f.holdings.slice(0, 1)), false);
  assert.equal(isReviewedDemergerLeg(f.out, [...f.trades, { ...f.receiving, id: "duplicate" }], f.holdings), false);
});

test("receiving Triveni shares default to the owner's full Stocks India 2 allocation without changing saved assignments", () => {
  const f = fixture();
  const assignments = [{ securityId: "original-security", normalizedIsin: null, normalizedTicker: null,
    categoryId: "stocks-two", categoryName: "Stocks India 2", ownerKey: `id:${scope.entityId}`, allocatedQuantity: 24900 }];
  const original = structuredClone(assignments);
  const [parent, child] = f.holdings;
  assert.deepEqual(demergerStockAssignments(scope.tenantId, parent, f.holdings, f.trades, assignments), assignments);
  const derived = demergerStockAssignments(scope.tenantId, child, f.holdings, f.trades, assignments);
  assert.equal(derived[0]?.categoryName, "Stocks India 2");
  assert.equal(derived[0]?.allocatedQuantity, 8300);
  const explicit = { ...assignments[0], securityId: null, normalizedIsin: child.isin!,
    categoryId: "explicit-choice", categoryName: "Another group", allocatedQuantity: 8300 };
  assert.deepEqual(demergerStockAssignments(scope.tenantId, child, f.holdings, f.trades,
    [...assignments, explicit]), [explicit]);
  for (const changes of [{ ownerKey: "id:another" }, { allocatedQuantity: 100 },
    { categoryName: "Another group" }, { ownerKey: null }]) {
    assert.deepEqual(demergerStockAssignments(scope.tenantId, child, f.holdings, f.trades,
      assignments.map(a => ({ ...a, ...changes }))), []);
  }
  assert.deepEqual(demergerStockAssignments("another-tenant", child, f.holdings, f.trades, assignments), []);
  assert.deepEqual(assignments, original);
});

test("reviewed FIFO approval is bound to the exact tenant, owner, book, event, currency and both immutable action legs", () => {
  const f = fixture();
  assert.equal(reviewedDemergerCostBasis(f.out, f.receiving), "FIFO");
  for (const changed of [
    { tenantId: "another" }, { entityId: "another" }, { portfolioId: "another" },
    { linkedEventId: "another" }, { currency: "USD" }, { positionLinkBlocked: true },
    { appliedHoldingId: null }, { action: "BUY" }, { id: "another" },
    { evidenceJson: { merger: { sourceHoldingId: "another" } } },
  ]) {
    assert.equal(reviewedDemergerCostBasis({ ...f.out, ...changed }, f.receiving), "AVERAGE");
    assert.equal(reviewedDemergerCostBasis(f.out, { ...f.receiving, ...changed }), "AVERAGE");
  }
});

test("identity-safe snapshot replacements retain the method approval without approving new actions", () => {
  const f = fixture();
  const replacements = new Map(f.holdings.map((h, i) => [h.id, `replacement-${i}`]));
  const remapped = {
    ...f, holdings: f.holdings.map(h => ({ ...h, id: replacements.get(h.id)! })),
    trades: f.trades.map(row => ({ ...row, appliedHoldingId: replacements.get(row.appliedHoldingId!)! })),
  };
  assert.equal(report(remapped).currencies[0].securities.every(s => s.demergerFlowsVerified), true);
});

test("corrected FIFO history reconciles to within 34 rupees and preserves actual dated cash and all saved records", () => {
  const f = fixture(), original = structuredClone(f);
  const replay = replayDemergerHistory(f.rows, "2026-07-22", 13.4, undefined, "FIFO");
  assert.ok(Math.abs(replay.eligible.cost - 9979174) < 0.00001);
  assert.equal(replay.eligible.quantity, 24900);
  assert.deepEqual(replay.allocatedLots.filter(l => l.quantity > 0).map(l => [l.date, l.quantity]),
    [["2024-06-24", 4900], ["2024-06-25", 5000], ["2024-06-26", 15000]]);
  const result = report(f).currencies[0];
  for (const security of result.securities) {
    assert.equal(security.demergerFlowsVerified, true, JSON.stringify(security.reconciliation));
    assert.notEqual(security.xirrPct, null);
    assert.notEqual(security.currentHoldingsXirrPct, null);
    assert.equal(security.workingHistory?.demerger?.costBasis, "FIFO");
    const dated = datedDemergerProjection(security.workingHistory!.demerger!, "2026-09-15");
    assert.equal(dated.quantity, security.quantityReconciliation.currentQuantity);
    const sumByDate = (flows: typeof dated.flows) => {
      const amounts = new Map<string, number>();
      for (const flow of flows) amounts.set(flow.date, (amounts.get(flow.date) || 0) + flow.amount);
      return amounts;
    };
    const expected = sumByDate(security.flows.filter(f =>
      !f.sourceTransactionIds.some(id => id.startsWith("terminal:"))));
    const actual = sumByDate(dated.flows);
    assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort());
    for (const [date, amount] of expected) assert.ok(Math.abs(actual.get(date)! - amount) < 1e-6);
  }
  assert.deepEqual(result.securities.map(s => s.positionCost).sort((a, b) => a! - b!),
    [1337204.76, 8641935.24]);
  for (const trade of f.rows) {
    const combined = result.securities.flatMap(s => s.flows).filter(flow => flow.date === trade.tradeDate)
      .reduce((sum, flow) => sum + flow.amount, 0);
    assert.ok(Math.abs(combined - trade.amount * (trade.action === "BUY" ? -1 : 1)) < 1e-6);
  }
  assert.notEqual(result.consolidated.xirrPct, null);
  assert.deepEqual(f, original);
});

test("other events keep the average-cost result and a material FIFO gap still blocks the approved pair", () => {
  const f = fixture();
  const other = structuredClone(f);
  other.trades = other.trades.map(row => "linkedEventId" in row
    ? { ...row, linkedEventId: "unapproved-event" } : row);
  assert.equal(report(other).currencies[0].securities.some(s => s.demergerFlowsVerified), false);
  assert.equal(report(fixture(3000)).currencies[0].securities.some(s => s.demergerFlowsVerified), false);
  const average = replayDemergerHistory(f.rows, "2026-07-22");
  assert.ok(Math.abs(average.eligible.cost - 9931652.13253578) < 0.00001);
});

test("FIFO fails closed on unknown same-day purchase ordering and oversales", () => {
  const f = fixture();
  assert.throws(() => replayDemergerHistory([
    { ...f.rows[0], id: "a", quantity: 1, amount: 100 },
    { ...f.rows[0], id: "b", quantity: 1, amount: 200 },
  ], "2026-07-22", 0, undefined, "FIFO"), /execution order/);
  assert.throws(() => replayDemergerHistory([
    f.rows[0], { ...f.rows[5], quantity: 20000 },
  ], "2026-07-22", 0, undefined, "FIFO"), /Sales exceed/);
});

test("a cost allocation gap keeps individual returns unavailable, but does not erase actual cash from portfolio XIRR", () => {
  const f = fixture(3000);
  const result = report(f).currencies[0];
  assert.ok(result.securities.every(s => s.xirrPct == null && s.demergerPortfolioFlowsVerified));
  const expected = calculateXIRR([
    ...f.rows.map(r => ({ date: new Date(`${r.tradeDate}T00:00:00Z`),
      amount: r.action === "BUY" ? -r.amount : r.amount })),
    { date: new Date("2026-09-15T00:00:00Z"), amount: f.holdings.reduce((n, h) => n + h.currentValue, 0) },
  ]);
  assert.notEqual(expected, null);
  assert.ok(Math.abs(result.consolidated.xirrPct! - expected! * 100) < 1e-8);
  const incomplete = report({ ...f, holdings: f.holdings.map(h => ({ ...h, quantity: h.quantity + 1 })) });
  assert.equal(incomplete.currencies[0].securities.some(s => s.demergerPortfolioFlowsVerified), false);
});

test("the exact approved demerger stays permitted after its positions are copied with explicit roots", () => {
  const f = fixture();
  const copied = f.holdings.map(h => ({ ...h, id: `copy:${h.id}`, positionId: h.id }));
  const rows = f.trades.map(r => ({ ...r, appliedHoldingId: `copy:${r.appliedHoldingId}` }));
  const legs = rows.filter(r => "linkedEventId" in r);
  assert.ok(legs.every(leg => isReviewedDemergerLeg(leg, rows, copied)));
  assert.equal(isReviewedDemergerLeg(legs[0], rows,
    [...copied, { ...copied[0], id: "second-copy" }]), false);
  assert.equal(isReviewedDemergerLeg(legs[0], rows,
    copied.map(h => ({ ...h, entityId: "foreign-owner" }))), false);
});
