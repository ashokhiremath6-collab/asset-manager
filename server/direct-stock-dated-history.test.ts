import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDirectEquityCompleteHistory, type DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { buildDashboardBridge } from "@shared/dashboard-bridge";
import { projectStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";

const holding = { id: "position", portfolioId: "book", entityId: "owner", companyName: "Example", ticker: "EXAMPLE",
  currency: "INR", quantity: 70, currentValue: 1400 };
const event = (id: string, action: string, date: string, quantity: number, amount: number): DirectEquityLedgerRow => ({
  id, action, tradeDate: date, quantity, amount, entityId: "owner", currency: "INR", portfolioId: "book", appliedHoldingId: holding.id,
});
const ledger = [
  event("first", "BUY", "2026-08-10", 60, 600), event("second", "BUY", "2026-09-01", 40, 400),
  event("sale", "SELL", "2026-09-03", 50, 750), event("later", "BUY", "2026-11-01", 20, 240),
  event("dividend", "DIVIDEND", "2026-12-01", 0, 30), event("fee", "FEE", "2026-12-02", 0, 5),
];
const securities = (rows = ledger, holdings: any[] = [holding]) =>
  buildDirectEquityCompleteHistory({ ledgerRows: rows, holdings, terminalDate: "2027-01-01",
    includeWorkingHistory: true }).currencies.flatMap(c => c.securities);
const setCurrentPosition = (security: any, quantity: number | null) => {
  security.workingHistory.currentPositionQuantity = quantity;
  return security;
};
const value = async (_s: any, q: number, date: string) => ({
  marketValue: q * (date === "2026-09-01" ? 12 : 20), priceDate: date, source: "historical_stock_close" as const,
});

test("in January, September positions exclude subsequent trades and include trades on the requested date", async () => {
  const original = structuredClone(ledger);
  assert.equal(securities()[0].workingHistory?.currentPositionQuantity, 70);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2026-09-01", today: "2027-01-01", securities: securities(), value });
  assert.equal(r.investments[0].closingQuantity, 100);
  assert.equal(r.investments[0].endValue, 1200);
  assert.equal(r.investments[0].events.length, 0);
  assert.equal(r.investments[0].netWorthMovement, 0);
  assert.deepEqual(ledger, original);
  assert.equal(holding.quantity, 70);
});

test("bridge closes exactly; purchases, sales, income and fees are not confused with value movement", async () => {
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: securities(), value });
  const s = r.investments[0];
  assert.equal(s.openingQuantity, 100); assert.equal(s.closingQuantity, 70);
  assert.equal(s.purchases, 240); assert.equal(s.sales, 750);
  assert.equal(s.income, 30); assert.equal(s.fees, 5);
  assert.equal(s.marketMovement, 710); assert.equal(s.netWorthMovement, 200); assert.equal(s.gain, 735);
  assert.equal(s.startValue! + s.purchases - s.sales + s.marketMovement!, s.endValue);
  const bridge = buildDashboardBridge({ startDate: r.from, openingDate: r.from, endDate: r.to,
    investments: r.investments, assetClasses: r.totals, totals: r.totals, warnings: [], excludedAssetClasses: [] });
  assert.equal(bridge.assetClasses[0].totalDelta, 200);
  assert.equal(bridge.assetClasses[0].details[0].marketMovement, 710);
  // A sale credited to bank cash is a transfer: -360 stock +450 cash =90 gain.
  assert.equal(-360 + 450, 90);
});

test("fully exited recorded stocks remain in earlier positions and contribute their exit to the bridge", async () => {
  const rows = [event("buy", "BUY", "2026-08-01", 30, 300), event("sell", "SELL", "2026-10-01", 30, 450)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(rows, []), value });
  assert.equal(r.investments[0].openingQuantity, 30); assert.equal(r.investments[0].closingQuantity, 0);
  assert.equal(r.investments[0].endValue, 0); assert.equal(r.investments[0].netWorthMovement, -360);
  assert.equal(r.investments[0].gain, 90);
});

test("a verified original manual position without an ISIN can still prove a separate full exit", async () => {
  const rows = [event("old-buy", "BUY", "2026-08-01", 30, 300), event("old-sale", "SELL", "2026-10-01", 30, 450)];
  const source = { ...holding, ticker: null };
  const linked = projectStockLedgerSnapshotLinks([], [source], rows);
  const prepared = prepareDirectStockWorkingHistory([], linked);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(prepared, []), value });
  assert.equal(r.investments[0].openingQuantity, 30);
  assert.equal(r.investments[0].closingQuantity, 0);
  assert.equal(r.investments[0].sales, 450);
  assert.equal(r.investments[0].events.length, 1);
  assert.equal(r.investments[0].events[0].id, "old-sale");
  assert.equal(r.investments[0].flows.length, 1);
  for (const change of [{ entityId: "another-owner" }, { rawRowJson: { __removedDirectStock: true } }]) {
    const blocked = prepareDirectStockWorkingHistory([], projectStockLedgerSnapshotLinks([], [{ ...source, ...change }], rows));
    assert.ok(blocked.every(row => !row.positionLinkHistorical));
  }
});

test("missing prices preserve verified quantities but cannot produce a complete wealth bridge", async () => {
  for (const price of [null, { marketValue: 1200, priceDate: "2026-09-02", source: "historical_stock_close" as const },
    { marketValue: 1200, priceDate: "invalid", source: "historical_stock_close" as const }]) {
    const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2026-09-01", today: "2027-01-01",
      securities: securities(), value: async () => price });
    assert.equal(r.investments[0].closingQuantity, 100);
    assert.equal(r.investments[0].endValue, null); assert.equal(r.complete, false);
    assert.equal(r.totals[0].excludedCount, 1);
  }
});

test("older available closes automatically provide estimated valuations, totals and aligned period returns", async () => {
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(), value: async (_s, q) => ({
      marketValue: q * 10, priceDate: "2026-08-01", source: "historical_stock_close",
    }) });
  const row = r.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000);
  assert.equal(row.endValue, 700);
  assert.equal(row.startValuationDate, "2026-08-01");
  assert.equal(row.valuationEstimated, true);
  assert.equal(r.totals[0].estimatedCount, 1);
  assert.equal(r.totals[0].complete, true);
  assert.ok(Math.abs(row.irrPct! - r.totals[0].irrPct!) < 1e-8);
  assert.ok(r.warnings.some(w => w.includes("estimates")));
});

test("current shares anchor later positions despite missing older opening purchases, but rejected identity remains blocked", async () => {
  const rows = [event("sell-only", "SELL", "2026-10-01", 30, 450)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(rows), value });
  assert.equal(r.investments[0].openingQuantity, 100);
  assert.equal(r.investments[0].closingQuantity, 70);
  assert.equal(r.investments[0].sales, 450);
  assert.equal(r.investments[0].quantityStatus, "verified");

  const rejected = securities(rows);
  rejected[0].workingHistory!.issues.push("Unresolved owner identity.");
  const blocked = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: rejected, value });
  assert.equal(blocked.investments[0].closingQuantity, null);
  assert.equal(blocked.investments[0].quantityStatus, "unavailable");
});

test("a genuine current position anchors a no-transaction history; synthetic purchase summaries are ignored", async () => {
  const empty = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities([], [holding]), value });
  assert.equal(empty.investments[0].openingQuantity, 70);
  assert.equal(empty.investments[0].closingQuantity, 70);
  assert.equal(empty.investments[0].quantityStatus, "verified");
  assert.equal(empty.investments[0].purchases, 0);
  assert.equal(empty.investments[0].events.length, 0);

  const synthetic = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities([event("saved-purchase:position", "BUY", "2026-10-01", 70, 700)]), value });
  assert.equal(synthetic.investments[0].openingQuantity, 70);
  assert.equal(synthetic.investments[0].closingQuantity, 70);
  assert.equal(synthetic.investments[0].purchases, 0);
  assert.equal(synthetic.investments[0].flows.length, 0);
  assert.equal(synthetic.investments[0].events.length, 0);
});

test("a genuine zero current position is distinct from an absent current-position anchor", async () => {
  const zeroHolding = { ...holding, quantity: 0, currentValue: 0 };
  const zero = securities([], [zeroHolding])[0];
  const anchored = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: [zero], value });
  assert.equal(anchored.investments[0].openingQuantity, 0);
  assert.equal(anchored.investments[0].closingQuantity, 0);
  assert.equal(anchored.investments[0].quantityStatus, "verified");

  const partialExit = setCurrentPosition(securities([event("unanchored-sale", "SELL", "2026-10-01", 30, 450)], [])[0], null);
  const unanchored = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: [partialExit], value });
  assert.equal(unanchored.investments[0].closingQuantity, null);
  assert.equal(unanchored.investments[0].quantityStatus, "unavailable");
  assert.equal(unanchored.investments[0].netWorthMovement, null);
});

test("a negative reconstructed daily close makes an otherwise current-anchored position unavailable", async () => {
  const security = setCurrentPosition(securities([event("later-buy", "BUY", "2026-10-01", 20, 200)])[0], 10);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2026-10-01", today: "2027-01-01",
    securities: [security], value });
  assert.equal(r.investments[0].openingQuantity, null);
  assert.equal(r.investments[0].closingQuantity, null);
  assert.equal(r.investments[0].quantityStatus, "unavailable");
  assert.match(r.investments[0].reasons.join(" "), /negative|exceed/i);
});

test("dated quantity and cash-flow boundaries are end-of-day and movements are (from, to]", async () => {
  const rows = [
    event("on-from", "BUY", "2026-10-01", 10, 100),
    event("between", "SELL", "2026-11-01", 5, 75),
    event("on-to", "BUY", "2026-12-01", 3, 36),
    event("on-today", "BUY", "2027-01-01", 2, 24),
  ];
  const security = securities(rows)[0];
  security.workingHistory!.events.push({ id: "after-today", action: "BUY", date: "2027-01-02", quantity: 100, amount: 1000 });
  const r = await buildDatedStockHistory({ from: "2026-10-01", to: "2026-12-01", today: "2027-01-01",
    securities: [security], value });
  const row = r.investments[0];
  assert.equal(row.openingQuantity, 70);
  assert.equal(row.closingQuantity, 68);
  assert.equal(row.purchases, 36);
  assert.equal(row.sales, 75);
  assert.deepEqual(row.events.map(e => e.id), ["between", "on-to"]);
  assert.deepEqual(row.flows.map(f => f.amount), [75, -36]);
});

test("corrected history and matched broker evidence contribute a period transaction once", async () => {
  const rows = [
    { ...event("old-buy", "BUY", "2026-10-01", 50, 500) },
    { ...event("correct-buy", "BUY", "2026-10-01", 70, 700), correctionOfTransactionId: "old-buy" },
    { ...event("broker", "BUY", "2026-10-01", 70, 700), contractNoteImportId: "note",
      reconciliationStatus: "MATCHED_EXISTING", reconciliationJson: { matchedTransactionIds: ["correct-buy"] } },
  ];
  const s = securities(rows);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2026-12-01", today: "2027-01-01",
    securities: s, value });
  assert.equal(r.investments[0].openingQuantity, 0);
  assert.equal(r.investments[0].closingQuantity, 70);
  assert.equal(r.investments[0].purchases, 700);
  assert.equal(r.investments[0].flows.length, 1);
  assert.equal(r.investments[0].events.length, 1);
  assert.equal(r.investments[0].events[0].id, "correct-buy");
  assert.equal(r.investments[0].performance.purchaseValue, 700);
  assert.equal(r.investments[0].performance.costReasons.length, 0);
});

test("a broker reconciliation conflict still blocks current-anchored dated history", async () => {
  const rows = [
    event("manual-buy", "BUY", "2026-10-01", 70, 700),
    { ...event("conflicting-broker-buy", "BUY", "2026-10-01", 70, 700), contractNoteImportId: "conflict-note",
      reconciliationStatus: "CONFLICT" as any },
  ];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(rows), value });
  assert.equal(r.investments[0].closingQuantity, null);
  assert.equal(r.investments[0].quantityStatus, "unavailable");
  assert.match(r.investments[0].reasons.join(" "), /broker|conflict/i);
});

test("invalid current-position quantities cannot anchor dated history", async () => {
  for (const quantity of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const security = setCurrentPosition(securities()[0], quantity);
    const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
      securities: [security], value });
    assert.equal(r.investments[0].openingQuantity, null);
    assert.equal(r.investments[0].closingQuantity, null);
    assert.equal(r.investments[0].quantityStatus, "unavailable");
  }
});

test("same security history remains anchored to its own owner", async () => {
  const otherHolding = { ...holding, id: "other-position", entityId: "another-owner", quantity: 120, currentValue: 2400 };
  const otherRows = ledger.map(row => ({ ...row, id: `other-${row.id}`, entityId: "another-owner", appliedHoldingId: otherHolding.id }));
  const bothOwners = securities([...ledger, ...otherRows], [holding, otherHolding]);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: bothOwners, value });
  assert.equal(r.investments.length, 2);
  assert.equal(r.investments.find(row => row.entityId === "owner")!.closingQuantity, 70);
  assert.equal(r.investments.find(row => row.entityId === "another-owner")!.closingQuantity, 120);
  assert.equal(r.investments.find(row => row.entityId === "owner")!.openingQuantity, 100);
  assert.equal(r.investments.find(row => row.entityId === "another-owner")!.openingQuantity, 150);
});

test("split quantities are explicit; adjusted-price assumptions cannot invent an exact historical value", async () => {
  const rows = [event("buy", "BUY", "2026-08-01", 35, 700), event("split", "SPLIT", "2026-10-01", 35, 0)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: securities(rows), value });
  assert.equal(r.investments[0].openingQuantity, 35); assert.equal(r.investments[0].closingQuantity, 70);
  assert.equal(r.investments[0].endValue, null);
  assert.match(r.investments[0].reasons.join(" "), /unadjusted/);
});

test("a corporate action before the requested window does not block dated valuation", async () => {
  const rows = [event("old-split", "SPLIT", "2026-08-01", 35, 0)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(rows), value });
  assert.equal(r.investments[0].openingQuantity, 70);
  assert.equal(r.investments[0].closingQuantity, 70);
  assert.equal(r.investments[0].status, "ok");
  assert.equal(r.investments[0].startValue, 840);
  assert.equal(r.investments[0].endValue, 1400);
});

test("a fallback close dated before a pre-window split cannot value post-split shares", async () => {
  const rows = [event("old-split", "SPLIT", "2026-08-01", 35, 0)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: securities(rows), value: async (_s, q) => ({
      marketValue: q * 10, priceDate: "2026-07-01", source: "historical_stock_close",
    }) });
  const row = r.investments[0];
  assert.equal(row.openingQuantity, 70);
  assert.equal(row.closingQuantity, 70);
  assert.equal(row.quantityStatus, "verified");
  assert.equal(row.endValue, null);
  assert.equal(row.status, "unavailable");
  assert.match(row.reasons.join(" "), /price.*share basis|share basis.*price/i);
});

test("an invalid current anchor cannot be replaced by a complete zero-net exit ledger", async () => {
  const rows = [event("exit-buy", "BUY", "2026-08-01", 30, 300), event("exit-sale", "SELL", "2026-10-01", 30, 450)];
  const security = setCurrentPosition(securities(rows, [])[0], Number.NaN);
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: [security], value });
  assert.equal(r.investments[0].openingQuantity, null);
  assert.equal(r.investments[0].closingQuantity, null);
  assert.equal(r.investments[0].quantityStatus, "unavailable");
});

test("corrected versions and matched broker evidence count once; currencies remain separate", async () => {
  const rows = [event("old-buy", "BUY", "2026-08-01", 50, 500),
    { ...event("correct-buy", "BUY", "2026-08-01", 70, 700), correctionOfTransactionId: "old-buy" },
    { ...event("broker", "BUY", "2026-08-01", 70, 700), contractNoteImportId: "note",
      reconciliationStatus: "MATCHED_EXISTING", reconciliationJson: { matchedTransactionIds: ["correct-buy"] } },
  ];
  const s = securities(rows);
  const other = structuredClone(s[0]); other.currency = "USD"; other.entityId = "another-owner";
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: [...s, other], value });
  assert.equal(r.investments[0].openingQuantity, 70);
  assert.equal(r.totals.length, 2);
  assert.ok(r.totals.every(t => t.complete));
});

test("a foreign-currency income event cannot silently disappear from the holding's measured return", async () => {
  const s = securities();
  const foreignIncome = structuredClone(s[0]);
  foreignIncome.currency = "USD";
  foreignIncome.quantityReconciliation.currentQuantity = 0;
  foreignIncome.workingHistory!.events = [{ id: "foreign-dividend", action: "DIVIDEND", date: "2026-12-01", quantity: 0, amount: 10 }];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01",
    securities: [...s, foreignIncome], value });
  assert.ok(r.investments.every(row => row.status === "unavailable" && row.gain === null));
  assert.equal(r.investments.find(row => row.currency === "INR")!.closingQuantity, 70);
});