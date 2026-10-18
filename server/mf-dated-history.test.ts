import test from "node:test";
import assert from "node:assert/strict";
import { buildDatedMfHistory } from "./mf-dated-history";
import { RetryableMfNavError } from "./historical-gains-valuation";
import { approvedFundRows, restoredFundPosition } from "./test-fixtures/approved-fund-restoration";
import { projectApprovedFundRestorationLinks } from "./approved-fund-restoration";
import { balancedRepair } from "./approved-balanced-advantage-repair";
const holding = { id: "h", portfolioId: "book", companyName: "Equity Fund", isin: "INFTEST",
  currency: "INR", entityId: "owner", entityName: "Owner", quantity: 80, currentValue: 1600,
  valuation: { asOfDate: "2026-09-18" } };
const trade = (id: string, action: string, tradeDate: string, quantity: number, amount: number) => ({
  id, action, tradeDate, quantity, amount, portfolioId: "book", entityId: "owner", currency: "INR", appliedHoldingId: "h",
});
const trades = [trade("buy", "BUY", "2026-08-01", 100, 1000), trade("sell", "SELL", "2026-09-05", 20, 300)];
test("equity ETF bridge reuses ledger units and flows, stays disjoint from funds and preserves fractional units", async () => {
  const h = { ...holding, companyName: "Nippon India Nifty BeES", quantity: 80.125 };
  const txns = [trade("buy", "BUY", "2026-08-01", 100.125, 1000), trade("sell", "SELL", "2026-09-05", 20, 300)];
  const r = await run({ holding: h, transactions: txns, assetClass: "EQUITY_ETF" });
  assert.equal(r.investments[0].assetClass, "EQUITY_ETF");
  assert.equal(r.investments[0].openingUnits, 100.125);
  assert.equal(r.investments[0].closingUnits, 80.125);
  assert.equal(r.investments[0].redemptions, 300);
  assert.equal(r.totals[0].assetClass, "EQUITY_ETF");
  assert.equal((await run({ holding: h, transactions: txns })).investments.length, 0);
  for (const companyName of ["Liquid BeES", "Gold ETF", "Bharat Bond ETF", "Ordinary Equity Fund"]) {
    assert.equal((await run({ holding: { ...holding, companyName }, assetClass: "EQUITY_ETF" })).investments.length, 0);
  }
});

test("ETF saved entries, exits and missing prices follow fund safeguards", async () => {
  const h = { ...holding, companyName: "Nifty 50 ETF", purchaseDate: "2026-08-01", purchaseValue: 800 };
  const saved = await run({ holding: h, transactions: [], assetClass: "EQUITY_ETF" });
  assert.equal(saved.investments[0].historyBasis, "saved_entries");
  assert.equal(saved.investments[0].status, "ok");
  const missing = await run({ holding: h, transactions: [], assetClass: "EQUITY_ETF", value: async () => null });
  assert.equal(missing.totals[0].complete, false);
  const exited = await run({ holding: { ...h, quantity: 0 }, assetClass: "EQUITY_ETF", position: { closed: true },
    transactions: [trade("buy", "BUY", "2026-08-01", 100, 1000), trade("sell", "SELL", "2026-09-05", 100, 1500)] });
  assert.equal(exited.investments[0].closingUnits, 0);
  assert.equal(exited.investments[0].endValue, 0);
  assert.equal(exited.investments[0].redemptions, 1500);
});
test("temporary NAV failures are retryable and excluded, then recover without changing entries", async () => {
  const failed = await run({ to: "2026-09-01", value: async () => { throw new RetryableMfNavError(); } });
  const row = failed.investments[0];
  assert.equal(row.retryable, true);
  assert.equal(row.status, "unavailable");
  assert.equal(row.endValue, null);
  assert.equal(failed.totals[0].complete, false);
  assert.equal(row.reasons.length, 1);
  assert.match(row.reasons[0], /not a confirmed historical pricing gap/);
  const recovered = await run({ to: "2026-09-01" });
  assert.equal(recovered.investments[0].retryable, false);
  assert.equal(recovered.investments[0].endValue, 1200);
});

test("confirmed missing dated NAV remains distinct from a retryable lookup", async () => {
  const r = await run({ to: "2026-09-01", value: async () => null });
  assert.equal(r.investments[0].retryable, false);
  assert.match(r.investments[0].reasons[0], /Verified NAV unavailable/);
});

test("report budget exhaustion is retryable, not a missing historical NAV", async (t) => {
  let calls = 0;
  t.mock.method(Date, "now", () => calls++ === 0 ? 0 : 26_000);
  const r = await run({ to: "2026-09-01", value: async () => { assert.fail("expired report must not start more requests"); } });
  assert.equal(r.investments[0].retryable, true);
  assert.match(r.investments[0].reasons[0], /report time limit/);
});
function run(changes: Record<string, any> = {}) {
  const transactions = changes.transactions || trades;
  const h = changes.holding || holding;
  const p = { ...h, ledgerIds: transactions.map((t: any) => t.id), flows: null, reason: null,
    valuationDate: h.valuation?.asOfDate || "2026-09-18", ...changes.position };
  return buildDatedMfHistory({ from: "2026-09-01", to: "2026-09-21", today: "2026-09-21",
    holdings: [h], positions: [p], transactions,
    value: async (_h, units, date) => ({ marketValue: units * 12, priceDate: date, source: "historical_mf_nav" }),
    ...changes });
}
test("custom period uses its own opening NAV, excludes start-day cash flows, and changes XIRR with the start date", async () => {
  const transactions = [
    trade("early-buy", "BUY", "2025-01-01", 80, 800),
    trade("start-day-buy", "BUY", "2026-01-01", 20, 200),
    trade("late-sell", "SELL", "2026-08-01", 20, 300),
  ];
  const before = structuredClone(transactions);
  const value = async (_h: any, units: number, date: string) => ({
    marketValue: units * (date === "2026-01-01" ? 10 : date === "2026-04-01" ? 11 : 12.1),
    priceDate: date, source: "historical_mf_nav" as const,
  });
  for (const [from, opening, days] of [
    ["2026-01-01", 1000, 181], ["2026-04-01", 1100, 91],
  ] as const) {
    const result = await run({ from, to: "2026-07-01", transactions, value });
    const row = result.investments[0];
    assert.equal(row.status, "ok");
    assert.equal(result.from, from);
    assert.equal(row.openingUnits, 100);
    assert.equal(row.closingUnits, 100);
    assert.equal(row.startValue, opening);
    assert.equal(row.endValue, 1210);
    assert.deepEqual(row.flows, [], "start-day purchase is in opening units; later sale is outside the period");
    assert.ok(Math.abs(row.irrPct! - ((1210 / opening) ** (365 / days) - 1) * 100) < 0.0001);
  }
  assert.deepEqual(transactions, before, "selecting a period never mutates the ledger");
  const missing = await run({ from: "2026-01-01", to: "2026-07-01", transactions,
    value: async (h: any, units: number, date: string) =>
      date === "2026-01-01" ? null : value(h, units, date) });
  assert.equal(missing.investments[0].irrPct, null);
  assert.match(missing.investments[0].reasons.join(" "), /NAV unavailable.*2026-01-01/);
});
test("dated MF units and market movement reconcile, and today retains the current dated mark", async () => {
  const r = await run(); const row = r.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.openingUnits, 100); assert.equal(row.closingUnits, 80);
  assert.equal(row.startValue, 1200); assert.equal(row.endValue, 1600);
  assert.equal(row.endValuationDate, "2026-09-18");
  assert.equal(row.redemptions, 300); assert.equal(row.marketMovement, 700);
  assert.equal(row.gain, 700); assert.equal(r.totals[0].complete, true);
});
test("dated purchase columns follow the selected date rather than today's cost or later sale", async () => {
  const source = { ...holding, purchaseDate: "2026-08-01", purchaseValue: 999999, avgCost: 999 };
  const beforeSale = (await run({ holding: source, to: "2026-09-01" })).investments[0];
  assert.equal(beforeSale.purchaseDate, "2026-08-01");
  assert.equal(beforeSale.purchaseValue, 1000);
  assert.equal(beforeSale.avgCost, 10);
  assert.equal(beforeSale.gainValue, 200);
  assert.equal(beforeSale.gainPct, 20);
  const afterSale = (await run({ holding: source, to: "2026-09-06" })).investments[0];
  assert.equal(afterSale.purchaseValue, 800);
  assert.equal(afterSale.avgCost, 10);
  assert.equal(afterSale.gainValue, 160);
  assert.equal(source.purchaseValue, 999999, "the original source is never rewritten");
});
test("saved-entry purchase metadata and cost survive date changes without using future purchases", async () => {
  const source = { ...holding, purchaseDate: "2026-08-01", purchaseValue: 800 };
  const row = (await run({ holding: source, transactions: [], to: "2026-09-01" })).investments[0];
  assert.equal(row.historyBasis, "saved_entries");
  assert.equal(row.purchaseDate, "2026-08-01");
  assert.equal(row.purchaseValue, 800);
  assert.equal(row.avgCost, 10);
  assert.equal(row.gainValue, 160);
  const beforePurchase = (await run({ holding: source, transactions: [],
    from: "2026-07-01", to: "2026-07-31" })).investments[0];
  assert.equal(beforePurchase.purchaseDate, null);
  assert.equal(beforePurchase.closingUnits, 0);
  assert.equal(beforePurchase.purchaseValue, 0);
});
test("missing NAV does not erase supported purchase evidence, but gains stay unavailable", async () => {
  const row = (await run({ to: "2026-09-01", value: async () => null })).investments[0];
  assert.equal(row.purchaseDate, "2026-08-01");
  assert.equal(row.purchaseValue, 1000);
  assert.equal(row.avgCost, 10);
  assert.equal(row.gainValue, null);
  assert.equal(row.gainPct, null);
});
test("mixed purchase costs with redemptions do not invent a remaining lot allocation", async () => {
  const txns = [
    trade("first", "BUY", "2026-08-01", 50, 500),
    trade("second", "BUY", "2026-08-02", 50, 1000),
    trades[1],
  ];
  const beforeSale = (await run({ transactions: txns, to: "2026-09-01" })).investments[0];
  assert.equal(beforeSale.purchaseValue, 1500);
  assert.equal(beforeSale.avgCost, 15);
  const afterSale = (await run({ transactions: txns, to: "2026-09-06" })).investments[0];
  assert.equal(afterSale.purchaseDate, "2026-08-01");
  assert.equal(afterSale.purchaseValue, null);
  assert.equal(afterSale.avgCost, null);
  assert.equal(afterSale.gainValue, null);
  assert.match(afterSale.costBasisNote!, /lot-cost allocation/);
});
test("unreconciled history retains the saved date without borrowing the current cost", async () => {
  const row = (await run({
    holding: { ...holding, purchaseDate: "2026-08-01", purchaseValue: 800 },
    transactions: [trades[1]],
  })).investments[0];
  assert.equal(row.purchaseDate, "2026-08-01");
  assert.equal(row.purchaseValue, null);
  assert.equal(row.avgCost, null);
  assert.match(row.costBasisNote!, /reconciled/);
});
test("Digital India's individually approved unit difference no longer blocks dated history", async () => {
  const h = { ...restoredFundPosition(), valuation: { asOfDate: "2026-09-18" } };
  const txns = projectApprovedFundRestorationLinks([h], approvedFundRows());
  const before = structuredClone({ h, txns });
  const row = (await run({ holding: h, transactions: txns, from: "2026-04-01", to: "2026-07-10" })).investments[0];
  assert.equal(row.status, "ok");
  assert.ok(row.closingUnits! > 37792 && row.closingUnits! < 37793);
  assert.ok(row.endValue! > 0);
  assert.notEqual(row.irrPct, null);
  assert.match(row.basisNote!, /user-approved 0.971-unit/);
  assert.deepEqual({ h, txns }, before);
  const notApproved = (await run({ holding: { ...h, rawRowJson: {} }, transactions: txns,
    from: "2026-04-01", to: "2026-07-10" })).investments[0];
  assert.equal(notApproved.closingUnits, null);
  assert.match(notApproved.reasons.join(" "), /do not reconcile/);
});
test("fully redeemed funds appear before exit and have zero units afterward", async () => {
  const r = await run({ holding: { ...holding, quantity: 0, currentValue: 0 },
    position: { closed: true }, transactions: [trades[0], trade("exit", "SELL", "2026-09-05", 100, 1500)] });
  assert.equal(r.investments[0].openingUnits, 100); assert.equal(r.investments[0].endValue, 0);
  assert.equal(r.investments[0].gain, 300); assert.equal(r.investments[0].currentHoldingId, null);
});
test("approved INR fund roundoff reconciles a tiny final unit residual to a zero terminal value", async () => {
  const roundoff = { savedUnits: 0.068, savedValue: 1.45, savedPurchaseValue: 1.186,
    ledgerUnits: -0.02, terminalDate: "2026-09-15" };
  const holdingRow = { ...holding, quantity: 0, currentValue: 0, purchaseValue: 0, roundoff,
    valuation: { asOfDate: roundoff.terminalDate } };
  const txns = [
    trade("lot-1", "BUY", "2022-06-02", 881992.8, 10001799),
    trade("lot-2", "BUY", "2024-02-19", 701923.06, 14600000),
    trade("lot-3", "BUY", "2024-07-02", 438022.97, 10679000),
    trade("sale-1", "SELL", "2026-09-15", 881829, 18194866),
    trade("sale-2", "SELL", "2026-09-15", 438107.1, 9039507),
    trade("sale-3", "SELL", "2026-09-15", 702002.75, 14484493),
  ];
  const r = await run({ holding: holdingRow, transactions: txns,
    position: { closed: true, valuationDate: roundoff.terminalDate } });
  const row = r.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.openingUnits, 2021938.83);
  assert.equal(row.closingUnits, 0);
  assert.equal(row.endValue, 0);
  assert.equal(r.totals[0].complete, true);
});
test("missing purchases, negative daily balances, currencies and corporate actions fail closed", async () => {
  for (const transactions of [[], [trades[1]], [trade("buy", "BUY", "2026-09-10", 100, 1000), trades[1]],
    [{ ...trades[0], currency: "USD" }, trades[1]], [...trades, trade("split", "SPLIT", "2026-09-10", 1, 0)]]) {
    const r = await run({ transactions });
    assert.equal(r.investments[0].status, "unavailable");
    assert.equal(r.totals[0].investmentCount, 0);
  }
});
test("switches are shown separately, while reinvestment distribution and buy cancel external cash", async () => {
  const r = await run({ holding: { ...holding, quantity: 105 },
    transactions: [trades[0], { ...trade("out", "SWITCH_OUT", "2026-09-03", 10, 120), switchPairId: "pair", switchLinkState: "LINKED" },
      { ...trade("in", "SWITCH_IN", "2026-09-03", 10, 120), switchPairId: "pair", switchLinkState: "LINKED" },
      trade("distribution", "DIVIDEND", "2026-09-05", 0, 60), trade("reinvest", "BUY", "2026-09-05", 5, 60)] });
  const row = r.investments[0];
  assert.equal(row.status, "ok"); assert.equal(row.switchOut, 120); assert.equal(row.switchIn, 120);
  assert.equal(row.distributions, 60); assert.equal(row.purchases, 60);
  assert.equal(row.invested - row.withdrawn, 0); assert.equal(row.gain, row.endValue! - row.startValue!);
});
test("unpaired switches remain unresolved, never recorded as fresh contributions or gains", async () => {
  const r = await run({ holding: { ...holding, quantity: 90 }, to: "2026-09-10",
    transactions: [trades[0], trade("out", "SWITCH_OUT", "2026-09-03", 10, 120)] });
  assert.equal(r.investments[0].status, "unavailable");
  assert.match(r.investments[0].reasons.join(" "), /switch/);
  assert.equal(r.investments[0].closingUnits, 90);
  assert.equal(r.investments[0].endValue, 1080);
  assert.equal(r.investments[0].purchaseValue, 900);
  assert.equal(r.investments[0].gain, null);
  assert.equal(r.investments[0].irrPct, null);
  assert.equal(r.totals[0].complete, false);
});

test("approved Balanced Advantage cost and units survive unmatched switch links after the reviewed movements", async () => {
  const h = { ...holding, id: balancedRepair.holdingId, portfolioId: balancedRepair.portfolioId,
    entityId: balancedRepair.entityId, quantity: balancedRepair.quantity,
    purchaseValue: balancedRepair.purchaseValue,
    rawRowJson: { approvedBalancedAdvantageRepair: { repairId: balancedRepair.id } } };
  const transactions = [
    trade("first", "SWITCH_IN", "2026-04-20", 40000, 22000000),
    trade("second", "SWITCH_IN", "2026-06-16", 25000, 14500000),
    trade("redemption", "SELL", "2026-06-16", 639.87, 250000),
  ].map(t => ({ ...t, appliedHoldingId: h.id, portfolioId: h.portfolioId, entityId: h.entityId }));
  const args = { holding: h, transactions, from: "2026-04-01", to: "2026-07-10" };
  const row = (await run(args)).investments[0];
  assert.ok(Math.abs(row.closingUnits! - balancedRepair.quantity) < 0.0001);
  assert.equal(row.purchaseValue, balancedRepair.purchaseValue);
  assert.ok(row.endValue! > 0);
  assert.ok(Number.isFinite(row.avgCost) && Number.isFinite(row.gainValue));
  assert.equal(row.purchaseDate, "2026-04-20");
  assert.equal(row.irrPct, null);
  assert.equal(row.status, "unavailable");
  assert.equal(row.boundaryValuesIndependent, true);
  assert.equal(row.startValue, 0);
  assert.ok(row.endValue! > 0);
  assert.match(row.costBasisNote!, /original saved purchase basis/);
  // Neither dates before completion, other holdings nor subsequently changed
  // cost may borrow the reviewed final position's remaining purchase basis.
  for (const patch of [{ to: "2026-05-01" },
    { holding: { ...h, id: "other" } },
    { holding: { ...h, purchaseValue: h.purchaseValue + 1000 } },
    { holding: { ...h, rawRowJson: {} } },
    { holding: { ...h, quantity: h.quantity + 100 } }]) {
    const candidate = (await run({ ...args, ...patch })).investments[0];
    assert.notEqual(candidate.purchaseValue, balancedRepair.purchaseValue);
  }
});
test("future or stale NAVs are never substituted; a missing price is not zero", async () => {
  for (const priceDate of ["2026-09-02", "2026-08-20"]) {
    const r = await run({ value: async () => ({ marketValue: 12, priceDate, source: "historical_mf_nav" }) });
    assert.equal(r.investments[0].status, "unavailable"); assert.equal(r.investments[0].startValue, null);
  }
});
test("correction/reversal chains are selected before unit reconstruction", async () => {
  const r = await run({ transactions: [...trades, { ...trade("correction", "BUY", "2026-08-01", 100, 900), correctionOfTransactionId: "buy" }] });
  assert.equal(r.investments[0].status, "ok"); assert.equal(r.investments[0].openingUnits, 100);
});
test("duplicate folio claims cannot double count and ETFs stay excluded", async () => {
  const p = { ...holding, ledgerIds: ["buy", "sell"], flows: null, reason: null, valuationDate: "2026-09-18" };
  const r = await run({ positions: [p, { ...p, id: "second" }] });
  assert.ok(r.investments.every(row => row.status === "unavailable"));
  const etf = await run({ positions: [{ ...p, companyName: "Nifty 50 ETF" }] });
  assert.equal(etf.investments.length, 0);
});

test("saved purchase entries reconcile without persisting or claiming verified ledger history", async () => {
  const h = { ...holding, purchaseDate: "16-06-2016", purchaseValue: 1000 };
  const input = JSON.stringify(h);
  const r = await run({ holding: h, transactions: [] });
  const row = r.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.historyBasis, "saved_entries");
  assert.match(row.basisNote!, /assumption/);
  assert.equal(row.openingUnits, 80);
  assert.equal(row.closingUnits, 80);
  assert.equal(row.endValue, holding.currentValue);
  assert.equal(r.totals[0].complete, true);
  assert.equal(JSON.stringify(h), input);
});

test("saved-entry purchase is included only when crossing its saved date", async () => {
  const h = { ...holding, purchaseDate: "2026-09-05", purchaseValue: 1000 };
  const r = await run({ holding: h, transactions: [] });
  assert.equal(r.investments[0].startValue, 0);
  assert.equal(r.investments[0].purchases, 1000);
  assert.equal(r.investments[0].gain, 600);
  const before = await run({ holding: h, transactions: [], from: "2026-09-01", to: "2026-09-02" });
  assert.equal(before.investments[0].endValue, 0);
  assert.equal(before.investments[0].purchases, 0);
});

test("saved entries do not replace partial, reversed, or rejected ledger history", async () => {
  const h = { ...holding, purchaseDate: "2016-06-16", purchaseValue: 1000 };
  for (const transactions of [
    [trades[1]],
    [trades[0], { ...trades[0], id: "reverse", reversalOfTransactionId: "buy" }],
    [{ ...trades[0], positionLinkBlocked: true }],
  ]) {
    const r = await run({ holding: h, transactions });
    assert.equal(r.investments[0].status, "unavailable");
    assert.equal(r.investments[0].historyBasis, "ledger");
  }
  const r = await run({ holding: h, transactions: [
    { ...trades[0], appliedHoldingId: "old", isin: holding.isin, positionLinkBlocked: true },
  ], position: { ledgerIds: [] } });
  assert.equal(r.investments[0].historyBasis, "ledger");
  assert.equal(r.investments[0].status, "unavailable");
});

test("saved entries need valid dates, positive units and purchase value, and a dated NAV", async () => {
  for (const patch of [
    { purchaseDate: null }, { purchaseDate: "2027-01-01" },
    { purchaseValue: 0 }, { quantity: 0 }, { purchaseValue: NaN },
  ]) {
    const r = await run({ transactions: [], holding: {
      ...holding, purchaseDate: "2016-06-16", purchaseValue: 1000, ...patch,
    } });
    assert.equal(r.investments[0].status, "unavailable");
  }
  const r = await run({ transactions: [], holding: {
    ...holding, purchaseDate: "2016-06-16", purchaseValue: 1000,
  }, value: async () => null });
  assert.equal(r.investments[0].historyBasis, "saved_entries");
  assert.equal(r.investments[0].startValue, null);
  assert.equal(r.totals[0].investmentCount, 0);
});

test("complete recorded history remains authoritative over saved purchase summaries", async () => {
  const r = await run({ holding: { ...holding, purchaseDate: "2026-09-15", purchaseValue: 99 } });
  assert.equal(r.investments[0].historyBasis, "ledger");
  assert.equal(r.investments[0].basisNote, null);
  assert.equal(r.investments[0].openingUnits, 100);
  assert.equal(r.investments[0].redemptions, 300);
});