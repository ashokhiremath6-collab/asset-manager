/**
 * Regression tests for AMFI scheme-name matching in the live NAV overlay.
 * Uses the exported test hook so no network/AMFI fetch is needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeMfName, __testMatchSchemes, isAmfiNavDateStale, computeMfLiveDelta, type MfLiveNavOverlay } from "./mfLiveNav";
import { aggregateHoldingInrProjection } from "./live-holding-valuation";

// Miniature AMFI feed covering the failure modes we guard against.
const FEED: Array<[code: string, name: string, nav: number]> = [
  ["118989", "HDFC Mid Cap Fund - Growth Option - Direct Plan", 236.372],
  ["105758", "HDFC Mid Cap Fund - Growth Plan", 213.239],
  ["118988", "HDFC Mid Cap Fund - IDCW Option - Direct Plan", 83.931],
  ["130498", "HDFC Large and Mid Cap Fund - Growth Option - Direct Plan", 100],
  ["130496", "HDFC Large and Mid Cap Fund - Growth Option", 90],
  ["144461", "Franklin India Equity Savings Fund- Growth", 17.0825],
  ["103024", "SBI LARGE & MIDCAP FUND- REGULAR PLAN -Growth", 659.3712],
  ["119721", "SBI LARGE & MIDCAP FUND -DIRECT PLAN -Growth", 721.5855],
  ["118632", "Nippon India Large Cap Fund - Direct Plan Growth Plan - Growth Option", 101.9903],
  ["118633", "Nippon India Large Cap Fund - Direct Plan Growth Plan - Bonus Option", 101.9903],
  ["102920", "CANARA ROBECO LARGE AND MID CAP FUND - REGULAR PLAN - GROWTH OPTION", 261.43],
  ["112090", "Kotak Flexicap Fund - Growth", 86.422],
  ["101834", "UTI - Master Equity Plan Unit Scheme", 226.1136],
  ["111569", "BANDHAN ELSS Tax Saver Fund - Regular Plan - Growth", 156.711],
  ["100999", "Nippon India ETF Nifty 50 BeES", 301.52],
];

const match = (name: string) => __testMatchSchemes(name, FEED);

test("abbreviated statement names match the right scheme", () => {
  assert.equal(match("HDFC Mid Cap Fund-Growth Option-Direct Plan")?.code, "118989");
  assert.equal(match("SBI Large & Midcap Fund-Reg(G)")?.code, "103024");
  assert.equal(match("Kotak Flexi Cap Fund(G)")?.code, "112090"); // flexi cap ↔ flexicap
});

test("specificity tie-break picks the narrower fund, not a broader relative", () => {
  // Must NOT match HDFC Large and Mid Cap.
  assert.equal(match("HDFC Mid Cap Fund-Growth Option-Direct Plan")?.code, "118989");
  // Bonus vs Growth option: unique minimal extras picks Growth.
  assert.equal(match("Nippon India Large Cap Fund(G)-Direct Plan")?.code, "118632");
});

test("plan and payout must agree — Direct never matches Regular, Growth never IDCW", () => {
  assert.equal(match("HDFC Mid Cap Fund-Reg(G)")?.code, "105758");
  assert.equal(match("HDFC Mid Cap Fund(D)-Direct Plan")?.code, "118988");
  assert.equal(match("SBI Large & Midcap Fund-Direct(G)")?.code, "119721");
});

test("wrong/merged funds stay unmatched — stale beats wrong", () => {
  // Merged away; "Equity Savings" must not be treated as "Equity Advantage".
  assert.equal(match("Franklin India Equity Advantage Fund(G)-Direct Plan"), null);
  // Private holding not in AMFI.
  assert.equal(match("Kotak Pre IPO Class A2 Direct"), null);
});

test("known renames and shorthands resolve via aliases", () => {
  assert.equal(match("Canara Rob Emerg Equities Fund-Reg(G)")?.code, "102920");
  assert.equal(match("UTI MEPUS")?.code, "101834");
  assert.equal(match("Bandhan Tax Advt(ELSS) Fund-Reg(G)")?.code, "111569");
  assert.equal(match("Nippon India ETF Nifty BeES")?.code, "100999");
});

test("normalizeMfName expands shorthand and drops noise", () => {
  assert.deepEqual(normalizeMfName("SBI Large & Midcap Fund-Reg(G)").sort(),
    ["growth", "large", "midcap", "regular", "sbi"]);
});

test("AMFI freshness allows a weekend-sized delay but flags an old or invalid NAV date", () => {
  const monday = new Date(Date.UTC(2026, 7, 17));
  assert.equal(isAmfiNavDateStale("14-Aug-2026", monday), false);
  assert.equal(isAmfiNavDateStale("13-Aug-2026", monday), true);
  assert.equal(isAmfiNavDateStale(null, monday), true);
  assert.equal(isAmfiNavDateStale("not a date", monday), true);
  assert.equal(isAmfiNavDateStale("32-Aug-2026", monday), true);
  assert.equal(isAmfiNavDateStale("18-Aug-2026", monday), true);
  const afterHoliday = new Date("2026-09-15T18:15:00Z");
  assert.equal(isAmfiNavDateStale("11-Sep-2026", afterHoliday), false,
    "The same Friday NAV accepted by XIRR must remain eligible for the overlay after Monday's holiday");
  assert.equal(isAmfiNavDateStale("10-Sep-2026", afterHoliday), true);
  assert.equal(isAmfiNavDateStale("11-Sep-2026", new Date("2026-09-15T18:30:00Z")), true,
    "The limit advances at midnight in India");
});

test("AMFI INR NAVs never reprice a foreign-currency portfolio", () => {
  const overlay: MfLiveNavOverlay = {
    active: true,
    cacheState: "fresh",
    cacheUpdatedAt: Date.now(),
    refreshPending: false,
    lookup: () => ({ nav: 25, date: "21-Aug-2026" }),
  };
  const usdHolding = { quantity: 10, currentValue: 100, marketPrice: 10 };
  const usdResult = computeMfLiveDelta(overlay, [usdHolding], {
    mutateHoldings: true,
    portfolioCurrency: "USD",
  });
  assert.deepEqual(usdResult, { delta: 0, eligibleHoldings: 1, pricedLive: 0, latestNavDate: null });
  assert.equal(usdHolding.currentValue, 100);
  assert.equal(usdHolding.marketPrice, 10);

  const inrResult = computeMfLiveDelta(overlay, [{ quantity: 10, currentValue: 100 }], {
    portfolioCurrency: "INR",
  });
  assert.equal(inrResult.delta, 150);
  assert.equal(inrResult.eligibleHoldings, 1);
  assert.equal(inrResult.pricedLive, 1);
});

test("zero-unit MF rows do not make a fully cached portfolio look mixed", () => {
  const overlay: MfLiveNavOverlay = {
    active: true,
    cacheState: "fresh",
    cacheUpdatedAt: Date.now(),
    refreshPending: false,
    lookup: (holding) => holding.quantity && holding.quantity > 0
      ? { nav: 25, date: "21-Aug-2026" }
      : null,
  };
  const result = computeMfLiveDelta(overlay, [
    { quantity: 10, currentValue: 100 },
    { quantity: 0, currentValue: 0 },
  ], { portfolioCurrency: "INR" });

  assert.equal(result.eligibleHoldings, 1);
  assert.equal(result.pricedLive, 1);
  assert.equal(result.pricedLive >= result.eligibleHoldings, true);
});

test("shared MF NAV totals subtract only approved roundoff and retain nonqualifying small rows", () => {
  const roundoff = { savedUnits: 0.068, savedValue: 1.45, savedPurchaseValue: 1.186,
    ledgerUnits: -0.02, terminalDate: "2026-09-15" };
  const closed: any = { quantity: 0.068, currentValue: 1.45, purchaseValue: 1.186 };
  const overlay: MfLiveNavOverlay = {
    active: true,
    cacheState: "fresh",
    cacheUpdatedAt: null,
    refreshPending: false,
    lookup: () => ({ nav: 22, date: "15-Sep-2026" }),
  };
  const result = computeMfLiveDelta(overlay, [closed], {
    mutateHoldings: true,
    portfolioCurrency: "INR",
    now: new Date("2026-09-18T12:00:00Z"),
    qualifyRoundoff: () => roundoff,
  });
  assert.equal(result.delta, -1.45);
  assert.equal(result.eligibleHoldings, 0);
  assert.equal(result.pricedLive, 0);
  assert.equal(closed.quantity, 0);
  assert.equal(closed.currentValue, 0);
  assert.equal(closed.purchaseValue, 0);
  assert.equal(closed.statementCurrentValue, 1.45);
  assert.equal(closed.roundoff, roundoff);
  assert.equal(closed.valuation?.asOfDate, roundoff.terminalDate);
  const familyTotal = aggregateHoldingInrProjection({
    holdings: [closed], snapshotValue: 1.45, snapshotCurrency: "INR", snapshotFxRate: 1,
  });
  assert.equal(familyTotal.knownValueInr, 0);
  assert.equal(familyTotal.residualValueInr, 0);

  const inactiveHolding: any = { quantity: 0.068, currentValue: 1.45, purchaseValue: 1.186 };
  const offline = computeMfLiveDelta({ ...overlay, active: false }, [inactiveHolding], {
    mutateHoldings: true,
    portfolioCurrency: "INR",
    now: new Date("2026-09-18T12:00:00Z"),
    qualifyRoundoff: () => roundoff,
  });
  assert.equal(offline.delta, -1.45);
  assert.equal(inactiveHolding.currentValue, 0);
  assert.equal(inactiveHolding.quantity, 0);

  const unqualified = { quantity: 0.068, currentValue: 1.45, purchaseValue: 1.186 };
  const unchanged = computeMfLiveDelta(overlay, [unqualified], {
    mutateHoldings: true,
    portfolioCurrency: "INR",
    now: new Date("2026-09-18T12:00:00Z"),
    qualifyRoundoff: () => null,
  });
  assert.ok(Math.abs(unchanged.delta - 0.046) < 1e-9);
  assert.equal(unchanged.eligibleHoldings, 1);
  assert.equal(unchanged.pricedLive, 1);
  assert.equal(unqualified.quantity, 0.068);
  assert.equal(unqualified.purchaseValue, 1.186);
  assert.equal(unqualified.currentValue, 1.5);
  assert.equal(unqualified.statementCurrentValue, 1.45);
  const foreignHolding: any = { quantity: 0.068, currentValue: 1.45, purchaseValue: 1.186 };
  computeMfLiveDelta(overlay, [foreignHolding], {
    mutateHoldings: true,
    portfolioCurrency: "USD",
    qualifyRoundoff: () => roundoff,
  });
  assert.equal(foreignHolding.currentValue, 1.45);
  assert.equal(foreignHolding.quantity, 0.068);
});

test("an older NAV keeps a fresher dated statement value and emits statement metadata", () => {
  const holding = {
    quantity: 10,
    currentValue: 500,
    asOfDate: "2026-08-21",
  };
  const overlay: MfLiveNavOverlay = {
    active: true,
    cacheState: "fresh",
    cacheUpdatedAt: null,
    refreshPending: false,
    lookup: () => ({ nav: 25, date: "20-Aug-2026" }),
  };
  const result = computeMfLiveDelta(overlay, [holding], {
    mutateHoldings: true,
    portfolioCurrency: "INR",
    now: new Date("2026-08-24T12:00:00Z"),
  });
  assert.equal(result.pricedLive, 0);
  assert.equal(result.delta, 0);
  assert.equal(holding.currentValue, 500);
  assert.equal(holding.valuation?.source, "statement");
  assert.equal(holding.valuation?.asOfDate, "2026-08-21");
});
