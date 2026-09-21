import test from "node:test";
import assert from "node:assert/strict";
import { buildDatedMfHistory } from "./mf-dated-history";
const holding = { id: "h", portfolioId: "book", companyName: "Equity Fund", isin: "INFTEST",
  currency: "INR", entityId: "owner", entityName: "Owner", quantity: 80, currentValue: 1600,
  valuation: { asOfDate: "2026-09-18" } };
const trade = (id: string, action: string, tradeDate: string, quantity: number, amount: number) => ({
  id, action, tradeDate, quantity, amount, portfolioId: "book", entityId: "owner", currency: "INR", appliedHoldingId: "h",
});
const trades = [trade("buy", "BUY", "2026-08-01", 100, 1000), trade("sell", "SELL", "2026-09-05", 20, 300)];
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
test("dated MF units and market movement reconcile, and today retains the current dated mark", async () => {
  const r = await run(); const row = r.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.openingUnits, 100); assert.equal(row.closingUnits, 80);
  assert.equal(row.startValue, 1200); assert.equal(row.endValue, 1600);
  assert.equal(row.endValuationDate, "2026-09-18");
  assert.equal(row.redemptions, 300); assert.equal(row.marketMovement, 700);
  assert.equal(row.gain, 700); assert.equal(r.totals[0].complete, true);
});
test("fully redeemed funds appear before exit and have zero units afterward", async () => {
  const r = await run({ holding: { ...holding, quantity: 0, currentValue: 0 },
    position: { closed: true }, transactions: [trades[0], trade("exit", "SELL", "2026-09-05", 100, 1500)] });
  assert.equal(r.investments[0].openingUnits, 100); assert.equal(r.investments[0].endValue, 0);
  assert.equal(r.investments[0].gain, 300); assert.equal(r.investments[0].currentHoldingId, null);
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
  const r = await run({ holding: { ...holding, quantity: 90 },
    transactions: [trades[0], trade("out", "SWITCH_OUT", "2026-09-03", 10, 120)] });
  assert.equal(r.investments[0].status, "unavailable");
  assert.match(r.investments[0].reasons.join(" "), /switch/);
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