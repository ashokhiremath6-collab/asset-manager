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
const value = async (_s: any, q: number, date: string) => ({
  marketValue: q * (date === "2026-09-01" ? 12 : 20), priceDate: date, source: "historical_stock_close" as const,
});

test("in January, September positions exclude subsequent trades and include trades on the requested date", async () => {
  const original = structuredClone(ledger);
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

test("quantity gaps, saved purchase summaries and rejected identities are never fabricated history", async () => {
  for (const rows of [
    [event("only-buy", "BUY", "2026-08-01", 20, 200)],
    [event("saved-purchase:position", "BUY", "2026-08-01", 70, 700)],
    [event("sell-first", "SELL", "2026-07-01", 30, 300), event("buy-after", "BUY", "2026-08-01", 100, 1000)],
  ]) {
    const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: securities(rows), value });
    assert.equal(r.investments[0].closingQuantity, null);
    assert.equal(r.investments[0].netWorthMovement, null);
  }
  const rows = securities();
  rows[0].workingHistory!.issues.push("Unresolved owner identity.");
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: rows, value });
  assert.equal(r.investments[0].quantityStatus, "unavailable");
});

test("split quantities are explicit; adjusted-price assumptions cannot invent an exact historical value", async () => {
  const rows = [event("buy", "BUY", "2026-08-01", 35, 700), event("split", "SPLIT", "2026-10-01", 35, 0)];
  const r = await buildDatedStockHistory({ from: "2026-09-01", to: "2027-01-01", today: "2027-01-01", securities: securities(rows), value });
  assert.equal(r.investments[0].openingQuantity, 35); assert.equal(r.investments[0].closingQuantity, 70);
  assert.equal(r.investments[0].endValue, null);
  assert.match(r.investments[0].reasons.join(" "), /unadjusted/);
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