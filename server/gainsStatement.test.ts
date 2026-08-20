/**
 * Tests for server/gains-statement.ts
 *
 * Run with: npx tsx --test server/gainsStatement.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidIso,
  addDaysIso,
  indianFyFromStartYear,
  currentIndianFyStartYear,
  currentIndianFy,
  periodPresetBounds,
  parseSnapshotAsOf,
  selectSnapshotOnOrBefore,
  aggregateRealizedGains,
  mergeUnrealizedChange,
  type SnapshotLike,
  type TradeTxnLike,
  type UnrealizedByCurrency,
  type RealizedGainsByCurrency,
} from "./gains-statement";

// ─── isValidIso ───────────────────────────────────────────────────────────────

test("isValidIso: accepts normal dates", () => {
  assert.ok(isValidIso("2024-04-01"));
  assert.ok(isValidIso("2025-03-31"));
  assert.ok(isValidIso("2000-01-01"));
  assert.ok(isValidIso("2024-02-29")); // leap year
});

test("isValidIso: rejects invalid calendar days", () => {
  assert.equal(isValidIso("2023-02-29"), false); // not a leap year
  assert.equal(isValidIso("2024-04-31"), false); // April has 30 days
  assert.equal(isValidIso("2024-13-01"), false); // month 13
  assert.equal(isValidIso("2024-00-01"), false); // month 0
});

test("isValidIso: rejects non-ISO strings", () => {
  assert.equal(isValidIso("01-Apr-2024"), false);
  assert.equal(isValidIso("2024/04/01"), false);
  assert.equal(isValidIso(""), false);
  assert.equal(isValidIso("not-a-date"), false);
  assert.equal(isValidIso("2024-4-1"), false); // no zero-padding
});

// ─── addDaysIso ───────────────────────────────────────────────────────────────

test("addDaysIso: adds days across month boundary without drift", () => {
  assert.equal(addDaysIso("2024-01-31", 1), "2024-02-01");
  assert.equal(addDaysIso("2024-12-31", 1), "2025-01-01");
});

test("addDaysIso: subtracts days correctly", () => {
  assert.equal(addDaysIso("2024-03-01", -1), "2024-02-29"); // 2024 is leap
  assert.equal(addDaysIso("2025-03-01", -1), "2025-02-28"); // 2025 not leap
  assert.equal(addDaysIso("2024-04-01", -1), "2024-03-31");
});

test("addDaysIso: 31 Mar to 1 Apr (Indian FY boundary)", () => {
  assert.equal(addDaysIso("2024-03-31", 1), "2024-04-01");
  assert.equal(addDaysIso("2024-04-01", -1), "2024-03-31");
});

test("addDaysIso: leap year — 28 Feb +1 = 29 Feb in leap year", () => {
  assert.equal(addDaysIso("2024-02-28", 1), "2024-02-29");
  assert.equal(addDaysIso("2023-02-28", 1), "2023-03-01"); // non-leap
});

test("addDaysIso: large positive and negative offsets are stable", () => {
  assert.equal(addDaysIso("2024-01-01", 365), "2024-12-31"); // 2024 is leap, 366 days
  assert.equal(addDaysIso("2024-01-01", 366), "2025-01-01");
  assert.equal(addDaysIso("2025-01-01", -365), "2024-01-02");
});

test("addDaysIso: throws on invalid input", () => {
  assert.throws(() => addDaysIso("not-a-date", 1), /invalid ISO date/);
  assert.throws(() => addDaysIso("2023-02-29", 1), /invalid ISO date/); // invalid calendar day
});

// ─── Indian FY helpers ────────────────────────────────────────────────────────

test("indianFyFromStartYear: FY 2024-25 boundaries", () => {
  const fy = indianFyFromStartYear(2024);
  assert.equal(fy.label, "FY 2024-25");
  assert.equal(fy.start, "2024-04-01");
  assert.equal(fy.end, "2025-03-31");
});

test("indianFyFromStartYear: FY 2023-24 boundaries", () => {
  const fy = indianFyFromStartYear(2023);
  assert.equal(fy.label, "FY 2023-24");
  assert.equal(fy.start, "2023-04-01");
  assert.equal(fy.end, "2024-03-31");
});

test("currentIndianFyStartYear: Apr 1 starts a new FY", () => {
  assert.equal(currentIndianFyStartYear("2024-04-01"), 2024);
  assert.equal(currentIndianFyStartYear("2024-12-31"), 2024);
});

test("currentIndianFyStartYear: Mar 31 still belongs to the previous FY", () => {
  assert.equal(currentIndianFyStartYear("2024-03-31"), 2023);
  assert.equal(currentIndianFyStartYear("2024-01-15"), 2023);
});

test("currentIndianFy: Apr 1 today → FY starts this year", () => {
  const fy = currentIndianFy("2025-04-01");
  assert.equal(fy.label, "FY 2025-26");
  assert.equal(fy.start, "2025-04-01");
  assert.equal(fy.end, "2026-03-31");
});

test("currentIndianFy: Mar 31 today → FY started previous year", () => {
  const fy = currentIndianFy("2025-03-31");
  assert.equal(fy.label, "FY 2024-25");
  assert.equal(fy.start, "2024-04-01");
  assert.equal(fy.end, "2025-03-31");
});

// ─── periodPresetBounds ───────────────────────────────────────────────────────

test("periodPresetBounds: current_fy is FY-to-date — ends at todayIso, not future Mar 31", () => {
  // Mid-FY: today is 15 Jul 2025 (FY 2025-26 started Apr 1 2025).
  const r = periodPresetBounds({ kind: "current_fy" }, "2025-07-15");
  assert.equal(r.start, "2025-04-01");
  assert.equal(r.end, "2025-07-15"); // NOT 2026-03-31
});

test("periodPresetBounds: current_fy on Apr 1 — start equals end (first day of FY)", () => {
  const r = periodPresetBounds({ kind: "current_fy" }, "2025-04-01");
  assert.equal(r.start, "2025-04-01");
  assert.equal(r.end, "2025-04-01"); // todayIso, the FY's own first day
});

test("periodPresetBounds: current_fy on Mar 31 — last day of the FY, end = today", () => {
  const r = periodPresetBounds({ kind: "current_fy" }, "2025-03-31");
  assert.equal(r.start, "2024-04-01");
  assert.equal(r.end, "2025-03-31"); // todayIso (coincidentally the last day of the FY)
});

test("periodPresetBounds: last_1_year is 365-day window ending today", () => {
  const r = periodPresetBounds({ kind: "last_1_year" }, "2025-04-01");
  assert.equal(r.end, "2025-04-01");
  assert.equal(r.start, "2024-04-01"); // 365 days back from Apr 1 2025 = Apr 1 2024
});

test("periodPresetBounds: specific_fy for 2022", () => {
  const r = periodPresetBounds({ kind: "specific_fy", fyStartYear: 2022 }, "2025-06-01");
  assert.equal(r.start, "2022-04-01");
  assert.equal(r.end, "2023-03-31");
});

test("periodPresetBounds: custom range is returned as-is", () => {
  const r = periodPresetBounds({ kind: "custom", start: "2024-07-01", end: "2024-12-31" }, "2025-01-15");
  assert.equal(r.start, "2024-07-01");
  assert.equal(r.end, "2024-12-31");
});

test("periodPresetBounds: custom reversed range throws", () => {
  assert.throws(
    () => periodPresetBounds({ kind: "custom", start: "2024-12-31", end: "2024-07-01" }, "2025-01-01"),
    /start.*after end/,
  );
});

test("periodPresetBounds: throws on invalid todayIso", () => {
  assert.throws(
    () => periodPresetBounds({ kind: "current_fy" }, "not-a-date"),
    /invalid todayIso/,
  );
});

test("periodPresetBounds: throws on invalid custom start/end", () => {
  assert.throws(
    () => periodPresetBounds({ kind: "custom", start: "bad", end: "2024-12-31" }, "2025-01-01"),
    /invalid custom start/,
  );
  assert.throws(
    () => periodPresetBounds({ kind: "custom", start: "2024-01-01", end: "bad" }, "2025-01-01"),
    /invalid custom end/,
  );
});

// ─── parseSnapshotAsOf ────────────────────────────────────────────────────────

test("parseSnapshotAsOf: ISO dates pass through unchanged", () => {
  assert.equal(parseSnapshotAsOf("2024-03-31"), "2024-03-31");
  assert.equal(parseSnapshotAsOf("2024-04-01"), "2024-04-01");
});

test("parseSnapshotAsOf: dd-MMM-yyyy is parsed correctly", () => {
  assert.equal(parseSnapshotAsOf("31-Mar-2024"), "2024-03-31");
  assert.equal(parseSnapshotAsOf("01-Apr-2024"), "2024-04-01");
  assert.equal(parseSnapshotAsOf("27-Jul-2026"), "2026-07-27");
  assert.equal(parseSnapshotAsOf("4-Aug-2026"), "2026-08-04");
});

test("parseSnapshotAsOf: returns null for unrecognised formats", () => {
  assert.equal(parseSnapshotAsOf("garbage"), null);
  assert.equal(parseSnapshotAsOf(null), null);
  assert.equal(parseSnapshotAsOf(undefined), null);
  assert.equal(parseSnapshotAsOf("2024/03/31"), null);
});

test("parseSnapshotAsOf: rejects invalid calendar days", () => {
  assert.equal(parseSnapshotAsOf("2023-02-29"), null); // non-leap year
  assert.equal(parseSnapshotAsOf("30-Feb-2023"), null);
});

// ─── selectSnapshotOnOrBefore ─────────────────────────────────────────────────

const makeSnap = (
  id: string,
  asOfDate: string,
  createdAt: Date | string,
  totalValue?: number,
): SnapshotLike => ({ id, asOfDate, createdAt, totalValue });

test("selectSnapshotOnOrBefore: picks the snapshot on the boundary", () => {
  const snaps = [
    makeSnap("a", "2024-03-31", new Date("2024-04-05T10:00:00Z")),
    makeSnap("b", "2024-06-30", new Date("2024-07-05T10:00:00Z")),
  ];
  const r = selectSnapshotOnOrBefore(snaps, "2024-03-31");
  assert.equal(r?.id, "a");
});

test("selectSnapshotOnOrBefore: picks the latest asOfDate on or before boundary", () => {
  const snaps = [
    makeSnap("a", "2024-01-31", new Date("2024-02-01T10:00:00Z")),
    makeSnap("b", "2024-03-15", new Date("2024-03-20T10:00:00Z")),
    makeSnap("c", "2024-06-30", new Date("2024-07-01T10:00:00Z")),
  ];
  const r = selectSnapshotOnOrBefore(snaps, "2024-04-01");
  assert.equal(r?.id, "b");
});

test("selectSnapshotOnOrBefore: tie-breaks by createdAt (latest wins)", () => {
  const snaps = [
    makeSnap("older", "2024-03-31", new Date("2024-04-01T08:00:00Z")),
    makeSnap("newer", "2024-03-31", new Date("2024-04-03T08:00:00Z")),
    makeSnap("oldest", "2024-03-31", new Date("2024-03-31T08:00:00Z")),
  ];
  const r = selectSnapshotOnOrBefore(snaps, "2024-03-31");
  assert.equal(r?.id, "newer");
});

test("selectSnapshotOnOrBefore: returns null when all snapshots are after boundary", () => {
  const snaps = [
    makeSnap("a", "2024-06-30", new Date("2024-07-01T10:00:00Z")),
  ];
  assert.equal(selectSnapshotOnOrBefore(snaps, "2024-03-31"), null);
});

test("selectSnapshotOnOrBefore: returns null for empty list", () => {
  assert.equal(selectSnapshotOnOrBefore([], "2024-03-31"), null);
});

test("selectSnapshotOnOrBefore: handles dd-MMM-yyyy asOfDate fields", () => {
  const snaps = [
    makeSnap("a", "31-Mar-2024", new Date("2024-04-05T10:00:00Z")),
    makeSnap("b", "30-Jun-2024", new Date("2024-07-05T10:00:00Z")),
  ];
  const r = selectSnapshotOnOrBefore(snaps, "2024-03-31");
  assert.equal(r?.id, "a");
});

test("selectSnapshotOnOrBefore: createdAt as ISO string is handled", () => {
  const snaps = [
    makeSnap("a", "2024-03-31", "2024-04-01T08:00:00Z"),
    makeSnap("b", "2024-03-31", "2024-04-03T08:00:00Z"),
  ];
  const r = selectSnapshotOnOrBefore(snaps, "2024-03-31");
  assert.equal(r?.id, "b");
});

test("selectSnapshotOnOrBefore: throws on invalid boundary", () => {
  assert.throws(
    () => selectSnapshotOnOrBefore([], "not-a-date"),
    /invalid boundary/,
  );
});

// ─── aggregateRealizedGains ───────────────────────────────────────────────────

const makeTx = (over: Partial<TradeTxnLike> & Pick<TradeTxnLike, "id" | "action" | "name" | "tradeDate">): TradeTxnLike => ({
  quantity: 10,
  currency: "INR",
  ticker: null,
  isin: null,
  realizedGain: null,
  reversalOfTransactionId: null,
  ...over,
});

test("aggregateRealizedGains: basic SELL accumulation", () => {
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-07-01", realizedGain: 5000, isin: "INE001A01036" }),
    makeTx({ id: "2", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-09-01", realizedGain: 3000, isin: "INE001A01036" }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  assert.ok(inr);
  const alpha = inr.get("INE001A01036")!;
  assert.equal(alpha.sellCount, 2);
  assert.equal(alpha.realizedGain, 8000);
});

test("aggregateRealizedGains: BUY rows are ignored", () => {
  const txns = [
    makeTx({ id: "1", action: "BUY", name: "Alpha Ltd", tradeDate: "2024-07-01", realizedGain: null }),
    makeTx({ id: "2", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-07-15", realizedGain: 2000 }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  const alpha = inr.get("Alpha Ltd")!;
  assert.equal(alpha.sellCount, 1);
  assert.equal(alpha.realizedGain, 2000);
});

test("aggregateRealizedGains: rows outside range are excluded", () => {
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-03-31", realizedGain: 9999 }),
    makeTx({ id: "2", action: "SELL", name: "Alpha Ltd", tradeDate: "2025-04-01", realizedGain: 9999 }),
    makeTx({ id: "3", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-04-01", realizedGain: 1000 }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  const alpha = inr.get("Alpha Ltd")!;
  assert.equal(alpha.sellCount, 1);
  assert.equal(alpha.realizedGain, 1000);
});

test("aggregateRealizedGains: SELL reversal row decrements sellCount and adds signed gain", () => {
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-07-01", realizedGain: 5000, isin: "INE001A01036" }),
    // Reversal row appended as SELL with a negative realizedGain.
    makeTx({ id: "2", action: "SELL", name: "Alpha Ltd", tradeDate: "2024-07-10", realizedGain: -5000, isin: "INE001A01036", reversalOfTransactionId: "1" }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  const alpha = inr.get("INE001A01036")!;
  // sellCount: +1 for original, -1 for reversal = 0
  assert.equal(alpha.sellCount, 0);
  // realizedGain: 5000 + (-5000) = 0
  assert.equal(alpha.realizedGain, 0);
});

test("aggregateRealizedGains: BUY reversal row (action=BUY, reversalOfTransactionId set, realizedGain non-null) is included", () => {
  // The contract-note undo path appends an inverse BUY row. Its action is "BUY"
  // but it carries a signed realizedGain that must net out the original SELL.
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Beta Ltd", tradeDate: "2024-07-01", realizedGain: 8000, isin: "INE002B01024" }),
    // Undo appends a BUY reversal with the negated realizedGain.
    makeTx({ id: "2", action: "BUY",  name: "Beta Ltd", tradeDate: "2024-07-12", realizedGain: -8000, isin: "INE002B01024", reversalOfTransactionId: "1" }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  const beta = inr.get("INE002B01024")!;
  assert.equal(beta.sellCount, 0);    // +1 SELL, -1 BUY reversal
  assert.equal(beta.realizedGain, 0); // 8000 + (−8000)
});

test("aggregateRealizedGains: plain BUY with no realizedGain is still excluded", () => {
  // A regular (non-reversal) BUY must never participate, even if it somehow
  // had a realizedGain value — only reversal BUYs are the exception.
  const txns = [
    makeTx({ id: "1", action: "BUY", name: "Gamma Ltd", tradeDate: "2024-07-01", realizedGain: null }),
    makeTx({ id: "2", action: "BUY", name: "Gamma Ltd", tradeDate: "2024-07-02", realizedGain: null, reversalOfTransactionId: null }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  assert.equal(result.size, 0); // nothing included
});

test("aggregateRealizedGains: multiple currencies are kept separate", () => {
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Apple Inc", tradeDate: "2024-07-01", realizedGain: 500, currency: "USD", isin: "US0378331005" }),
    makeTx({ id: "2", action: "SELL", name: "Infosys", tradeDate: "2024-07-01", realizedGain: 10000, currency: "INR", isin: "INE009A01021" }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  assert.ok(result.has("USD"));
  assert.ok(result.has("INR"));
  assert.equal(result.get("USD")!.get("US0378331005")!.realizedGain, 500);
  assert.equal(result.get("INR")!.get("INE009A01021")!.realizedGain, 10000);
  // Each should only appear in its own currency bucket.
  assert.equal(result.get("USD")!.has("INE009A01021"), false);
  assert.equal(result.get("INR")!.has("US0378331005"), false);
});

test("aggregateRealizedGains: currency codes are normalized to uppercase", () => {
  const result = aggregateRealizedGains([
    makeTx({ id: "1", action: "SELL", name: "Alpha", tradeDate: "2024-07-01", currency: "inr", realizedGain: 100 }),
    makeTx({ id: "2", action: "SELL", name: "Beta", tradeDate: "2024-07-02", currency: " INR ", realizedGain: 50 }),
  ], "2024-04-01", "2025-03-31");

  assert.deepEqual(Array.from(result.keys()), ["INR"]);
  assert.equal(Array.from(result.get("INR")!.values())
    .reduce((sum, row) => sum + row.realizedGain, 0), 150);
});

test("aggregateRealizedGains: isin preferred over ticker over name for key", () => {
  // Same ISIN, different name strings (display variation) → merged.
  const txns = [
    makeTx({ id: "1", action: "SELL", name: "Infosys Ltd", tradeDate: "2024-07-01", realizedGain: 1000, isin: "INE009A01021", ticker: "INFY" }),
    makeTx({ id: "2", action: "SELL", name: "INFOSYS LIMITED", tradeDate: "2024-08-01", realizedGain: 2000, isin: "INE009A01021", ticker: "INFY" }),
  ];
  const result = aggregateRealizedGains(txns, "2024-04-01", "2025-03-31");
  const inr = result.get("INR")!;
  assert.equal(inr.size, 1);
  assert.equal(inr.get("INE009A01021")!.realizedGain, 3000);
});

test("aggregateRealizedGains: throws on invalid/reversed range", () => {
  assert.throws(
    () => aggregateRealizedGains([], "2025-03-31", "2024-04-01"),
    /start.*after end/,
  );
  assert.throws(
    () => aggregateRealizedGains([], "not-a-date", "2025-03-31"),
    /invalid rangeStart/,
  );
});

// ─── mergeUnrealizedChange ────────────────────────────────────────────────────

const emptyRealized = (): RealizedGainsByCurrency => new Map();

test("mergeUnrealizedChange: basic gain computation", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", 100000]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 120000]]);
  const realized = emptyRealized();
  const { unrealizedChange, totalPeriodGain } = mergeUnrealizedChange(opening, closing, realized);

  const inrChange = unrealizedChange.get("INR")!;
  assert.equal(inrChange.opening, 100000);
  assert.equal(inrChange.closing, 120000);
  assert.equal(inrChange.change, 20000);

  const inrTotal = totalPeriodGain.get("INR")!;
  assert.equal(inrTotal.realizedGain, 0);
  assert.equal(inrTotal.unrealizedChange, 20000);
  assert.equal(inrTotal.totalGain, 20000);
});

test("mergeUnrealizedChange: null opening → change is null (unavailable)", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", null]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 120000]]);
  const { unrealizedChange, totalPeriodGain } = mergeUnrealizedChange(opening, closing, emptyRealized());

  const inrChange = unrealizedChange.get("INR")!;
  assert.equal(inrChange.opening, null);
  assert.equal(inrChange.closing, 120000);
  assert.equal(inrChange.change, null);

  const inrTotal = totalPeriodGain.get("INR")!;
  assert.equal(inrTotal.unrealizedChange, null);
  assert.equal(inrTotal.totalGain, null); // cannot compute total with null leg
});

test("mergeUnrealizedChange: null closing → change is null (unavailable)", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", 100000]]);
  const closing: UnrealizedByCurrency = new Map([["INR", null]]);
  const { unrealizedChange } = mergeUnrealizedChange(opening, closing, emptyRealized());
  assert.equal(unrealizedChange.get("INR")!.change, null);
});

test("mergeUnrealizedChange: currency only in closing (no opening snapshot)", () => {
  const opening: UnrealizedByCurrency = new Map();
  const closing: UnrealizedByCurrency = new Map([["USD", 5000]]);
  const { unrealizedChange, totalPeriodGain } = mergeUnrealizedChange(opening, closing, emptyRealized());

  const usdChange = unrealizedChange.get("USD")!;
  assert.equal(usdChange.opening, null);
  assert.equal(usdChange.closing, 5000);
  assert.equal(usdChange.change, null);

  assert.equal(totalPeriodGain.get("USD")!.totalGain, null);
});

test("mergeUnrealizedChange: currency only in opening (position fully exited)", () => {
  const opening: UnrealizedByCurrency = new Map([["USD", 5000]]);
  const closing: UnrealizedByCurrency = new Map();
  const { unrealizedChange } = mergeUnrealizedChange(opening, closing, emptyRealized());

  const usdChange = unrealizedChange.get("USD")!;
  assert.equal(usdChange.opening, 5000);
  assert.equal(usdChange.closing, null);
  assert.equal(usdChange.change, null);
});

test("mergeUnrealizedChange: realized gain is included in totalGain when change is available", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", 100000]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 110000]]);

  // Build a realized gain map with 5000 for INR.
  const realized: RealizedGainsByCurrency = new Map([
    ["INR", new Map([["INFY", { name: "Infosys", ticker: "INFY", isin: null, sellCount: 1, realizedGain: 5000 }]])],
  ]);

  const { totalPeriodGain } = mergeUnrealizedChange(opening, closing, realized);
  const inrTotal = totalPeriodGain.get("INR")!;
  assert.equal(inrTotal.realizedGain, 5000);
  assert.equal(inrTotal.unrealizedChange, 10000);
  assert.equal(inrTotal.totalGain, 15000);
});

test("mergeUnrealizedChange: multiple currencies handled independently", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", 100000], ["USD", 1000]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 120000], ["USD", null]]);

  const { unrealizedChange, totalPeriodGain } = mergeUnrealizedChange(opening, closing, emptyRealized());

  assert.equal(unrealizedChange.get("INR")!.change, 20000);
  assert.equal(unrealizedChange.get("USD")!.change, null); // USD closing unavailable

  assert.equal(totalPeriodGain.get("INR")!.totalGain, 20000);
  assert.equal(totalPeriodGain.get("USD")!.totalGain, null);
});

test("mergeUnrealizedChange: currency only in realizedByCurrency (no valuation) — realized still visible", () => {
  // USD had SELL activity but no opening or closing snapshot → unrealized unknown,
  // but the realized gain must still appear in totalPeriodGain.
  const opening: UnrealizedByCurrency = new Map([["INR", 100000]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 110000]]);

  const realized: RealizedGainsByCurrency = new Map([
    ["USD", new Map([["AAPL", { name: "Apple Inc", ticker: "AAPL", isin: null, sellCount: 1, realizedGain: 1500 }]])],
  ]);

  const { unrealizedChange, totalPeriodGain } = mergeUnrealizedChange(opening, closing, realized);

  // USD must appear in both output maps even though it's absent from opening/closing.
  assert.ok(unrealizedChange.has("USD"), "USD present in unrealizedChange");
  const usd = unrealizedChange.get("USD")!;
  assert.equal(usd.opening, null);
  assert.equal(usd.closing, null);
  assert.equal(usd.change, null);

  assert.ok(totalPeriodGain.has("USD"), "USD present in totalPeriodGain");
  const usdTotal = totalPeriodGain.get("USD")!;
  assert.equal(usdTotal.realizedGain, 1500);
  assert.equal(usdTotal.unrealizedChange, null);
  assert.equal(usdTotal.totalGain, null); // change unknown → total unknown
});

test("mergeUnrealizedChange: realized gain but null unrealizedChange → totalGain is null", () => {
  const opening: UnrealizedByCurrency = new Map([["INR", null]]);
  const closing: UnrealizedByCurrency = new Map([["INR", 120000]]);

  const realized: RealizedGainsByCurrency = new Map([
    ["INR", new Map([["INFY", { name: "Infosys", ticker: "INFY", isin: null, sellCount: 1, realizedGain: 8000 }]])],
  ]);

  const { totalPeriodGain } = mergeUnrealizedChange(opening, closing, realized);
  const inrTotal = totalPeriodGain.get("INR")!;
  assert.equal(inrTotal.realizedGain, 8000);
  assert.equal(inrTotal.unrealizedChange, null);
  assert.equal(inrTotal.totalGain, null); // can't add known realized to unknown unrealized
});
