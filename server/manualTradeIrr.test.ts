/**
 * Regression tests for the manual-trade IRR recompute
 * (open-position XIRR after Record Buy/Sell).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeOpenPositionIrr, normalizeDateToIso } from "./xirr";

const isoDaysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString().slice(0, 10);

test("normalizeDateToIso accepts ISO and dd-MMM-yyyy, rejects junk", () => {
  assert.equal(normalizeDateToIso("2026-07-01"), "2026-07-01"); // must NOT be mangled
  assert.equal(normalizeDateToIso("27-Jul-2026"), "2026-07-27");
  assert.equal(normalizeDateToIso("4-Aug-2026"), "2026-08-04");
  assert.equal(normalizeDateToIso("not a date"), null);
  assert.equal(normalizeDateToIso(null), null);
});

test("buy on an existing year-old position yields a sane IRR", () => {
  // 100k a year ago + 50k today-ish trade… use trade 30 days ago to avoid same-day guard.
  const irr = computeOpenPositionIrr({
    oldPurchaseValue: 100000,
    purchaseDate: isoDaysAgo(365),
    tradeAmount: 50000,
    tradeDateIso: isoDaysAgo(30),
    newCurrentValue: 165000,
  });
  assert.ok(irr != null && irr > 0 && irr < 40, `IRR should be a sane positive %, got ${irr}`);
});

test("dd-MMM-yyyy purchase dates work (statement display format)", () => {
  const d = new Date(Date.now() - 365 * 24 * 3600 * 1000);
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  const disp = `${String(d.getUTCDate()).padStart(2, "0")}-${mon}-${d.getUTCFullYear()}`;
  const irr = computeOpenPositionIrr({
    oldPurchaseValue: 100000, purchaseDate: disp,
    tradeAmount: null, tradeDateIso: null, newCurrentValue: 110000,
  });
  assert.ok(irr != null && irr > 8 && irr < 12, `~10% expected, got ${irr}`);
});

test("same-day trades return null — annualized intraday is meaningless", () => {
  assert.equal(computeOpenPositionIrr({
    oldPurchaseValue: null, purchaseDate: null,
    tradeAmount: 50000, tradeDateIso: isoDaysAgo(0), newCurrentValue: 51000,
  }), null);
});

test("a finite but unrepresentable short-period XIRR does not reject manual trades", () => {
  const result = computeOpenPositionIrr({
    oldPurchaseValue: 1000, purchaseDate: isoDaysAgo(2),
    tradeAmount: null, tradeDateIso: null, newCurrentValue: 2000,
  });
  assert.equal(result, null);
});

test("unparseable purchase date with no trade flow clears IRR (null)", () => {
  assert.equal(computeOpenPositionIrr({
    oldPurchaseValue: 100000, purchaseDate: "garbage",
    tradeAmount: null, tradeDateIso: null, newCurrentValue: 120000,
  }), null);
});

test("partial sell: reduced basis + reduced value, no proceeds flow", () => {
  const irr = computeOpenPositionIrr({
    oldPurchaseValue: 50000, purchaseDate: isoDaysAgo(365),
    tradeAmount: null, tradeDateIso: null, newCurrentValue: 55000,
  });
  assert.ok(irr != null && irr > 8 && irr < 12, `~10% expected, got ${irr}`);
});
