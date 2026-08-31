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
  assignStatementEvidenceIdentities,
  dedupeCapitalFlows,
  financialYearOf,
  pmsCapitalMetrics,
  buildPmsFundTimeline,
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
  const { flows, dropped } = normalizeExtractedCapitalFlows([
    { date: "2023-01-01", type: "contribution", amount: 100 },
    { date: "2023-01-02", type: "Redemption", amount: 200 },
    { date: "2023-01-03", type: "DIVIDEND", amount: 300 },
  ]);
  assert.deepEqual(flows.map(f => f.type), ["CONTRIBUTION", "WITHDRAWAL"]);
  assert.equal(dropped, 1, "income dividends are not silently classified as return of capital");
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

const flow = (date: string, type: ExtractedCapitalFlow["type"], amount: number, evidenceIdentity: string | null = null): ExtractedCapitalFlow =>
  ({ date, type, amount, description: null, evidenceIdentity });

test("dedupe skips only an exact statement evidence row", () => {
  const candidates = [
    flow("2023-06-15", "CONTRIBUTION", 5000000, "statement-hash:row:0"),
    flow("2024-02-01", "WITHDRAWAL", 1000000),
  ];
  const existing = [
    { date: "2023-06-15", type: "CONTRIBUTION", amount: 5000000, evidenceIdentity: "statement-hash:row:0" },
  ];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 1);
  assert.equal(toInsert[0].type, "WITHDRAWAL");
  assert.equal(skipped.length, 1);
});

test("dedupe evidence identity is independent of source date formatting", () => {
  const candidates = [flow("2023-06-15", "CONTRIBUTION", 5000000, "doc:line:1")];
  const existing = [{ date: "15-Jun-2023", type: "CONTRIBUTION", amount: 5000000, evidenceIdentity: "doc:line:1" }];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 0);
  assert.equal(skipped.length, 1);
});

test("recurring statements dedupe prior events across file versions but retain duplicate occurrences", () => {
  const monthOne = assignStatementEvidenceIdentities(normalizeExtractedCapitalFlows([
    { date: "2024-01-01", type: "CONTRIBUTION", amount: 100 },
    { date: "2024-01-01", type: "CONTRIBUTION", amount: 100 },
  ]).flows);
  const monthTwo = assignStatementEvidenceIdentities(normalizeExtractedCapitalFlows([
    { date: "2024-01-01", type: "CONTRIBUTION", amount: 100 },
    { date: "2024-01-01", type: "CONTRIBUTION", amount: 100 },
    { date: "2024-02-01", type: "CONTRIBUTION", amount: 50 },
  ]).flows);
  assert.notEqual(monthOne[0].evidenceIdentity, monthOne[1].evidenceIdentity);
  const result = dedupeCapitalFlows(monthTwo, monthOne);
  assert.equal(result.skipped.length, 2);
  assert.equal(result.toInsert.length, 1);
  assert.equal(result.toInsert[0].amount, 50);
});

test("identical manual tranches remain distinct", () => {
  const candidates = [
    flow("2023-06-15", "CONTRIBUTION", 5000000),
    flow("2023-06-15", "CONTRIBUTION", 5000000),
  ];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, []);
  assert.equal(toInsert.length, 2);
  assert.equal(skipped.length, 0);
});

test("dedupe treats same date+amount but different type as distinct", () => {
  const candidates = [
    flow("2023-06-15", "WITHDRAWAL", 5000000),
  ];
  const existing = [{ date: "2023-06-15", type: "CONTRIBUTION", amount: 5000000 }];
  const { toInsert } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 1);
});

test("same economics without exact evidence identity are not deduplicated", () => {
  const candidates = [flow("2023-06-15", "WITHDRAWAL", 1000000)];
  const existing = [{ date: "2023-06-15", type: "WITHDRAWAL", amount: -1000000 }];
  const { toInsert, skipped } = dedupeCapitalFlows(candidates, existing);
  assert.equal(toInsert.length, 1);
  assert.equal(skipped.length, 0);
});

test("dated capital reaches ₹12Cr only when the recent ₹3Cr tranche is eligible", () => {
  const rows = [
    { id: "a", date: "2025-01-01", type: "CONTRIBUTION", amount: 90_000_000 },
    { id: "b", date: "2026-06-01", type: "CONTRIBUTION", amount: 30_000_000 },
  ];
  assert.equal(pmsCapitalMetrics(rows, "2026-05-31").contributions, 90_000_000);
  assert.equal(pmsCapitalMetrics(rows, "2026-06-01").contributions, 120_000_000);
});

test("timeline excludes future flows and valuations and retains correction lineage", () => {
  const flows = [
    { id: "old", date: "2026-01-01", type: "CONTRIBUTION", amount: 10, entryKind: "ORIGINAL", supersedesId: null },
    { id: "fix", date: "2026-01-01", type: "CONTRIBUTION", amount: 12, entryKind: "CORRECTION", supersedesId: "old" },
    { id: "future", date: "2026-09-01", type: "CONTRIBUTION", amount: 30, entryKind: "ORIGINAL", supersedesId: null },
  ];
  const timeline = buildPmsFundTimeline(flows, [
    { id: "june", asOfDate: "2026-06-30", totalValue: 15 },
    { id: "aug", asOfDate: "2026-08-31", totalValue: 20 },
  ], "2026-07-15");
  assert.deepEqual(timeline.map((event) => event.row.id), ["june", "fix"]);
});
