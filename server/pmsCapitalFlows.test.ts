// Unit tests for PMS capital-flow extraction helpers.
// Run with: npx tsx --test server/pmsCapitalFlows.test.ts
//
// These guard the two invariants that make statement-extracted flows safe:
// 1. Unusable AI rows (bad date, bad type, non-positive amount) never reach
//    the database — a fabricated flow would corrupt period IRR silently.
// 2. Re-importing a statement that repeats the fund's full flow history
//    never double-counts a contribution or withdrawal.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeExtractedCapitalFlows,
  dedupeCapitalFlows,
  financialYearOf,
  type ExtractedCapitalFlow,
} from "./pms-capital-flows";

// ─── financialYearOf ─────────────────────────────────────────────────────────

test("financialYearOf maps April onward to the starting year", () => {
  assert.equal(financialYearOf("2024-04-01"), "FY2024-25");
  assert.equal(financialYearOf("2024-12-31"), "FY2024-25");
});

test("financialYearOf maps Jan–Mar to the prior starting year", () => {
  assert.equal(financialYearOf("2025-03-31"), "FY2024-25");
  assert.equal(financialYearOf("2025-01-15"), "FY2024-25");
});

test("financialYearOf handles century-crossing two-digit suffix", () => {
  assert.equal(financialYearOf("2099-06-01"), "FY2099-00");
});

test("financialYearOf rejects non-ISO input", () => {
  assert.equal(financialYearOf("04-Aug-2026"), null);
  assert.equal(financialYearOf(""), null);
});

// ─── normalizeExtractedCapitalFlows ──────────────────────────────────────────

test("normalize keeps valid rows and normalizes dates to ISO", () => {
  const { flows, dropped } = normalizeExtractedCapitalFlows([
    { date: "2023-06-15", type: "INVESTMENT", amount: 5000000, description: "Initial corpus" },
    { date: "15-Jun-2024", type: "WITHDRAWAL", amount: "12,50,000", description: null },
  ]);
  assert.equal(dropped, 0);
  assert.equal(flows.length, 2);
  assert.equal(flows[0].date, "2023-06-15");
  assert.equal(flows[1].date, "2024-06-15");
  assert.equal(flows[1].amount, 1250000);
});

test("normalize maps synonyms onto canonical types", () => {
  const { flows } = normalizeExtractedCapitalFlows([
    { date: "2023-01-01", type: "contribution", amount: 100 },
    { date: "2023-01-02", type: "Redemption", amount: 200 },
    { date: "2023-01-03", type: "DIVIDEND", amount: 300 },
  ]);
  assert.deepEqual(flows.map(f => f.type), ["INVESTMENT", "WITHDRAWAL", "DISTRIBUTION"]);
});

test("normalize takes absolute value of sign-conventioned outflows", () => {
  const { flows } = normalizeExtractedCapitalFlows([
    { date: "2023-01-01", type: "WITHDRAWAL", amount: -750000 },
  ]);
  assert.equal(flows[0].amount, 750000);
});

test("normalize drops rows with unusable date, type, or amount", () => {
  const { flows, dropped } = normalizeExtractedCapitalFlows([
    { date: "not-a-date", type: "INVESTMENT", amount: 100 },
    { date: "2023-01-01", type: "FEES", amount: 100 },
    { date: "2023-01-01", type: "INVESTMENT", amount: 0 },
    { date: "2023-01-01", type: "INVESTMENT", amount: "abc" },
    null,
    "garbage",
  ]);
  assert.equal(flows.length, 0);
  assert.equal(dropped, 6);
});

test("normalize tolerates non-array input", () => {
  assert.deepEqual(normalizeExtractedCapitalFlows(null), { flows: [], dropped: 0 });
  assert.deepEqual(normalizeExtractedCapitalFlows({ rows: [] }), { flows: [], dropped: 0 });
});

test("normalize truncates oversized descriptions", () => {
  const { flows } = normalizeExtractedCapitalFlows([
    { date: "2023-01-01", type: "INVESTMENT", amount: 100, description: "x".repeat(1000) },
  ]);
  assert.equal(flows[0].description!.length, 300);
});

// ─── dedupeCapitalFlows ──────────────────────────────────────────────────────

const flow = (date: string, type: ExtractedCapitalFlow["type"], amount: number): ExtractedCapitalFlow =>
  ({ date, type, amount, description: null });

test("dedupe skips flows already recorded for the fund group", () => {
  const candidates = [
    flow("2023-06-15", "INVESTMENT", 5000000),
    flow("2024-02-01", "WITHDRAWAL", 1000000),
  ];
  const existing = [
    { date: "2023-06-15", type: "INVESTMENT", amount: 5000000 },
  ];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 1);
  assert.equal(toInsert[0].type, "WITHDRAWAL");
  assert.equal(skipped.length, 1);
});

test("dedupe matches even when the existing row's date is non-ISO free text", () => {
  const candidates = [flow("2023-06-15", "INVESTMENT", 5000000)];
  const existing = [{ date: "15-Jun-2023", type: "INVESTMENT", amount: 5000000 }];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 0);
  assert.equal(skipped.length, 1);
});

test("dedupe collapses duplicates within the candidate list itself", () => {
  const candidates = [
    flow("2023-06-15", "INVESTMENT", 5000000),
    flow("2023-06-15", "INVESTMENT", 5000000),
  ];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, []);
  assert.equal(toInsert.length, 1);
  assert.equal(skipped.length, 1);
});

test("dedupe treats same date+amount but different type as distinct", () => {
  const candidates = [
    flow("2023-06-15", "WITHDRAWAL", 5000000),
  ];
  const existing = [{ date: "2023-06-15", type: "INVESTMENT", amount: 5000000 }];
  const { toInsert } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 1);
});

test("dedupe ignores amount sign on existing rows", () => {
  const candidates = [flow("2023-06-15", "WITHDRAWAL", 1000000)];
  const existing = [{ date: "2023-06-15", type: "WITHDRAWAL", amount: -1000000 }];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 0);
  assert.equal(skipped.length, 1);
});
