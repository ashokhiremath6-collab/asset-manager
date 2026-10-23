import test from "node:test";
import assert from "node:assert/strict";
import { antelopusPurchases, antelopusClosingCost, canPrepareReviewedAntelopus } from "../client/src/lib/reviewed-antelopus-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

test("the approved draft has precisely the three dated cash settlements and 8,600 shares", () => {
  assert.equal(antelopusPurchases.length, 3);
  assert.equal(antelopusPurchases.reduce((n, p) => n + Number(p.quantity), 0), 8600);
  assert.equal(antelopusPurchases.reduce((n, p) => n + Math.round(Number(p.settlement) * 100), 0),
    Math.round(Number(antelopusClosingCost) * 100));
  const scoped = { id: "5ce904ac-9aa8-41a0-ad7c-b3fa65264184",
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62", isin: "INE818A01017",
    currency: "INR", quantity: 11650, purchaseValue: 9575076.30 };
  assert.equal(canPrepareReviewedAntelopus(scoped), true);
  for (const change of [{ id: "another" }, { entityId: "another" }, { isin: "another" },
    { currency: "USD" }, { quantity: 8600 }, { purchaseValue: 7090545.16 }])
    assert.equal(canPrepareReviewedAntelopus({ ...scoped, ...change }), false);
});

test("XIRR for the approved history agrees with an independent discounted-cash-flow root", () => {
  const holding = { id: "position", portfolioId: "book", entityId: "owner", currency: "INR",
    companyName: "Antelopus", quantity: 8600, purchaseValue: Number(antelopusClosingCost),
    purchaseDate: "2026-07-27", currentValue: 8649020 };
  const ledgerRows = antelopusPurchases.map((p, i) => ({ id: `buy-${i}`, tenantId: "tenant",
    portfolioId: "book", entityId: "owner", currency: "INR", action: "BUY",
    appliedHoldingId: holding.id, name: holding.companyName, tradeDate: p.tradeDate,
    quantity: Number(p.quantity), price: Number(p.price), amount: Number(p.settlement),
    entryMode: "HISTORY_ONLY" }));
  const result = buildDirectEquityCompleteHistory({ holdings: [holding], ledgerRows,
    terminalDate: "2026-10-22", includeWorkingHistory: false }).currencies[0];
  const flows = [...antelopusPurchases.map(p => ({ date: p.tradeDate, amount: -Number(p.settlement) })),
    { date: "2026-10-22", amount: 8649020 }];
  const origin = Date.parse("2026-07-27");
  const npv = (rate: number) => flows.reduce((sum, f) =>
    sum + f.amount / Math.pow(1 + rate, (Date.parse(f.date) - origin) / 86400000 / 365), 0);
  let low = 0, high = 10;
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    if (npv(mid) > 0) low = mid; else high = mid;
  }
  assert.equal(result.consolidated.xirrCoverage.excludedPositionCount, 0);
  assert.ok(Math.abs(result.consolidated.xirrPct! - (low + high) / 2 * 100) < 0.000001);
  assert.ok(Math.abs(npv(result.consolidated.xirrPct! / 100)) < 0.01);
});
