import test from "node:test";
import assert from "node:assert/strict";
import { buildDatedStfHistory } from "./stf-dated-history";

// Synthetic identities and amounts; the four-fill unit pattern exercises
// the reviewed closed ETF case without committing production records.
const sourceId = "closed-etf-source";
const ownerId = "exited-owner";
const name = "Example Liquid ETF";
const trades = [
  { id: "purchase", action: "BUY", tradeDate: "2026-08-11", quantity: 12400, amount: 1240000 },
  { id: "sale-one", action: "SELL", tradeDate: "2026-08-24", quantity: 4466, amount: 491260 },
  { id: "sale-two", action: "SELL", tradeDate: "2026-09-09", quantity: 3474, amount: 382140 },
  { id: "sale-three", action: "SELL", tradeDate: "2026-09-09", quantity: 4460, amount: 490600 },
].map(row => ({
  ...row, tenantId: "example-workspace", entityId: ownerId, currency: "INR",
  appliedHoldingId: sourceId, portfolioId: null, entryMode: "APPLIED",
  name, isin: null, ticker: null,
}));
const input = {
  from: "2026-04-01", to: "2026-10-08", today: "2026-10-08",
  holdings: [] as any[], owners: [{ id: ownerId, name: "Exited owner" }],
  transactions: trades, cashFlows: [], valuations: [],
  value: async () => { throw new Error("Zero-unit boundaries must not request a NAV"); },
};

test("a four-fill ETF cycle remains separate closed history without a source holding or ISIN", async () => {
  const before = JSON.stringify(input);
  const report = await buildDatedStfHistory(input);
  assert.equal(report.investments.length, 1);
  const row = report.investments[0];
  assert.equal(row.key, sourceId);
  assert.equal(row.entityId, ownerId);
  assert.equal(row.historyBasis, "ledger");
  assert.equal(row.status, "ok");
  assert.equal(row.currentHoldingId, null);
  assert.equal(row.currentUnits, 0);
  assert.equal(row.currentValue, 0);
  assert.equal(row.openingUnits, 0);
  assert.equal(row.closingUnits, 0);
  assert.equal(row.startValue, 0);
  assert.equal(row.endValue, 0);
  assert.equal(row.purchases, 1240000);
  assert.equal(row.redemptions, 1364000);
  assert.equal(row.gain, 124000);
  assert.equal(row.flows?.length, 4);
  assert.equal(JSON.stringify(input), before);
});

test("a same-name current ETF owned by someone else is not a replacement for the exited source", async () => {
  const current = {
    id: "current-etf", bucket: "STF", name, entityName: "Current owner",
    quantity: 5320, purchaseValue: 532000, currentValue: 585200,
    purchaseDate: "2026-08-21", rawRowJson: { asOfDate: input.today },
  };
  const data = { ...input, holdings: [current],
    owners: [...input.owners, { id: "current-owner", name: "Current owner" }] };
  const before = JSON.stringify(data);
  const report = await buildDatedStfHistory(data);
  assert.equal(report.investments.length, 2);
  const exited = report.investments.find(row => row.key === sourceId)!;
  const live = report.investments.find(row => row.key === current.id)!;
  assert.equal(exited.currentHoldingId, null);
  assert.equal(exited.currentValue, 0);
  assert.equal(exited.redemptions, 1364000);
  assert.equal(live.entityId, "current-owner");
  assert.equal(live.currentHoldingId, current.id);
  assert.equal(live.currentUnits, current.quantity);
  assert.equal(live.currentValue, current.currentValue);
  assert.equal(live.redemptions, 0);
  assert.equal(JSON.stringify(data), before);
});

test("closed unit evidence does not invent a NAV for a boundary while the ETF was still held", async () => {
  const report = await buildDatedStfHistory({ ...input, from: "2026-09-01", value: async () => null });
  const row = report.investments[0];
  assert.equal(row.currentHoldingId, null);
  assert.equal(row.currentUnits, 0);
  assert.equal(row.openingUnits, 7934);
  assert.equal(row.closingUnits, 0);
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, 0);
  assert.equal(row.status, "unavailable");
  assert.match(row.reasons.join(" "), /Verified NAV unavailable/);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
});

test("an incomplete or reversed cycle is not accepted as a closed investment", async () => {
  for (const transactions of [
    trades.slice(0, 3),
    [...trades, { ...trades[0], id: "reverse-purchase", reversalOfTransactionId: trades[0].id }],
  ]) {
    const report = await buildDatedStfHistory({ ...input, transactions });
    assert.equal(report.investments[0].status, "unavailable");
    assert.equal(report.investments[0].endValue, null);
    assert.equal(report.investments[0].gain, null);
  }
});
