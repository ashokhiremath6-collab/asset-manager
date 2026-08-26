// Tests for Family Summary bucketing — the no-silent-drop invariant.
//
// A regression that returns a group id not present in groupData would silently
// drop value from the family totals. These tests seed records tagged to
// entities mapped to a deleted/stale group id and assert the summed group
// totals equal the raw asset totals (nothing dropped, everything falls back to
// the primary group).
//
// Run with: npx tsx --test server/familySummaryBucketing.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeResolveGroupForEntity,
  makeResolveGroupForName,
  bucketRowsByGroup,
  sumBucketedValues,
  makeFreeTextNameMatcher,
  normalizeEntityName,
  familyPortfolioSliceKey,
} from "./familySummaryBucketing";

// ── Fixture mirroring the route's data shapes ────────────────────────────────
// Active (non-consolidated) groups present in groupData:
const PRIMARY_GROUP = "grp-ashok";
const OTHER_GROUP = "grp-varun";
// A group id that member rows still point at, but which has been deleted /
// excluded from the breakdown (e.g. the consolidated group):
const STALE_GROUP = "grp-deleted";

const groupData = new Map<string, unknown>([
  [PRIMARY_GROUP, {}],
  [OTHER_GROUP, {}],
]);

// entityId → entity name
const entityNameMap = new Map<string, string>([
  ["ent-1", "Ashok Hiremath"],
  ["ent-2", "Varun Hiremath"],
  ["ent-3", "Stale Trust"], // member row points at deleted group
  ["ent-4", "Unmapped LLP"], // entity with no member row at all
]);

// entityName (lower) → groupId — includes a stale mapping
const memberMap = new Map<string, string>([
  ["ashok hiremath", PRIMARY_GROUP],
  ["varun hiremath", OTHER_GROUP],
  ["stale trust", STALE_GROUP], // ← points at a missing group
]);

const resolveGroupForEntity = makeResolveGroupForEntity(entityNameMap, memberMap, groupData);
const resolveGroupForName = makeResolveGroupForName(memberMap, groupData, PRIMARY_GROUP);

test("resolveGroupForEntity falls back when entity maps to a deleted group", () => {
  assert.equal(resolveGroupForEntity("ent-1", PRIMARY_GROUP), PRIMARY_GROUP);
  assert.equal(resolveGroupForEntity("ent-2", PRIMARY_GROUP), OTHER_GROUP);
  // stale mapping → fallback, never the missing group id
  assert.equal(resolveGroupForEntity("ent-3", PRIMARY_GROUP), PRIMARY_GROUP);
  // unmapped entity and null entity → fallback
  assert.equal(resolveGroupForEntity("ent-4", PRIMARY_GROUP), PRIMARY_GROUP);
  assert.equal(resolveGroupForEntity(null, PRIMARY_GROUP), PRIMARY_GROUP);
  assert.equal(resolveGroupForEntity("ent-unknown", PRIMARY_GROUP), PRIMARY_GROUP);
});

test("resolveGroupForName falls back when name maps to a deleted group", () => {
  assert.equal(resolveGroupForName("Varun Hiremath"), OTHER_GROUP);
  assert.equal(resolveGroupForName("  ashok hiremath  "), PRIMARY_GROUP);
  assert.equal(resolveGroupForName("Stale Trust"), PRIMARY_GROUP);
  assert.equal(resolveGroupForName("Nobody Known"), PRIMARY_GROUP);
  assert.equal(resolveGroupForName(null), PRIMARY_GROUP);
  assert.equal(resolveGroupForName(""), PRIMARY_GROUP);
});

test("bucketing entityId-tagged rows drops nothing when tags point to missing groups", () => {
  // Seed debt-fund-like records: some tagged to entities mapped to the stale
  // group, some unmapped, some validly mapped.
  const rows = [
    { entityId: "ent-1", currentValue: 100 },
    { entityId: "ent-2", currentValue: 250 },
    { entityId: "ent-3", currentValue: 400 }, // → stale group → must fall back
    { entityId: "ent-4", currentValue: 50 },
    { entityId: null, currentValue: 75 },
    { entityId: "ent-3", currentValue: 0 }, // zero value skipped by design
  ];
  const rawTotal = rows.reduce((s, r) => s + (r.currentValue ?? 0), 0); // 875

  const { byGroup, droppedValue } = bucketRowsByGroup(
    rows,
    (r) => resolveGroupForEntity(r.entityId, PRIMARY_GROUP),
    (r) => r.currentValue ?? 0,
    groupData,
  );

  assert.equal(droppedValue, 0, "no value may be dropped");
  assert.equal(sumBucketedValues(byGroup, (r) => r.currentValue ?? 0), rawTotal);
  // Stale/unmapped/untagged all fell back to the primary group
  const primaryTotal = (byGroup.get(PRIMARY_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0);
  assert.equal(primaryTotal, 100 + 400 + 50 + 75);
  const otherTotal = (byGroup.get(OTHER_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0);
  assert.equal(otherTotal, 250);
});

test("bucketing entityName-tagged rows (equity line buckets) drops nothing", () => {
  const rows = [
    { entityName: "Ashok Hiremath", currentValue: 1000 },
    { entityName: "Stale Trust", currentValue: 2000 }, // → stale group → fallback
    { entityName: "Varun Hiremath", currentValue: 500 },
    { entityName: null, currentValue: 300 },
    { entityName: "Totally Unknown", currentValue: 700 },
  ];
  const rawTotal = rows.reduce((s, r) => s + r.currentValue, 0); // 4500

  const { byGroup, droppedValue } = bucketRowsByGroup(
    rows,
    (r) => resolveGroupForName(r.entityName),
    (r) => r.currentValue,
    groupData,
  );

  assert.equal(droppedValue, 0);
  assert.equal(sumBucketedValues(byGroup, (r) => r.currentValue), rawTotal);
  const primaryTotal = (byGroup.get(PRIMARY_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0);
  assert.equal(primaryTotal, 1000 + 2000 + 300 + 700);
});

test("bucketRowsByGroup surfaces (not hides) value when a resolver regresses", () => {
  // Simulate the regression this task guards against: a resolver that returns
  // a stale group id verbatim instead of falling back.
  const badResolver = (name: string | null) => memberMap.get((name ?? "").toLowerCase()) ?? PRIMARY_GROUP;
  const rows = [
    { entityName: "stale trust", currentValue: 999 },
    { entityName: "ashok hiremath", currentValue: 1 },
  ];
  const { byGroup, droppedValue } = bucketRowsByGroup(
    rows,
    (r) => badResolver(r.entityName),
    (r) => r.currentValue,
    groupData,
  );
  // The dropped value is reported instead of silently vanishing.
  assert.equal(droppedValue, 999);
  assert.equal(sumBucketedValues(byGroup, (r) => r.currentValue), 1);
});

// ── Live quote overlay regression tests ───────────────────────────────────────
// These guard the live-pricing path added to the family summary route. The
// actual overlay calls getLiveQuotes and usableQuotePrice inside routes.ts;
// the pure-function logic is replicated here so it can be verified in
// isolation without mocking Express or storage.

/** Mirrors usableQuotePrice from routes.ts — currency-matched live price or stored value. */
function applyLiveQuote(
  quote: { price: number; currency: string | null } | undefined,
  portfolioCurrency: string,
  quantity: number,
  storedValue: number,
): number {
  if (!quote || !quantity) return storedValue;
  const pc = portfolioCurrency.toUpperCase();
  const qc = (quote.currency || "INR").toUpperCase(); // NSE/BSE default INR
  if (qc !== pc) return storedValue; // currency mismatch → keep stored
  const live = Math.round(quote.price * quantity * 100) / 100;
  return live > 0 ? live : storedValue;
}

test("live quote applies when currency matches and keeps stored value on mismatch", () => {
  // Currency match → live value used
  assert.equal(applyLiveQuote({ price: 600, currency: "INR" }, "INR", 100, 5000), 60000);
  // Currency mismatch → stored value kept
  assert.equal(applyLiveQuote({ price: 600, currency: "USD" }, "INR", 100, 5000), 5000);
  // No quote → stored value kept (Yahoo outage fallback)
  assert.equal(applyLiveQuote(undefined, "INR", 100, 5000), 5000);
  // Null currency on quote defaults to INR (NSE/BSE convention)
  assert.equal(applyLiveQuote({ price: 600, currency: null }, "INR", 100, 5000), 60000);
  // Zero-snapshot scenario: stored currentValue was 0, but live price is positive
  assert.equal(applyLiveQuote({ price: 600, currency: "INR" }, "INR", 100, 0), 60000,
    "holding with zero stored value must get the live price, not stay at 0");
  // Zero quantity → no repricing (short-sell / scrip-dividend edge case)
  assert.equal(applyLiveQuote({ price: 600, currency: "INR" }, "INR", 0, 5000), 5000);
});

test("live-repriced holdings with zero stored snapshot are bucketed correctly", () => {
  // Simulates: a DIRECT_EQUITY snapshot had totalValue=0 (import bug / first
  // import), but after the live quote overlay each holding's currentValue is
  // set to quantity × livePrice. The bucketing must include these rows so the
  // family summary matches the Dashboard, which derives value from holdings.
  const rows = [
    // Two holdings whose currentValue was 0 at import but are now live-priced:
    { entityId: "ent-1", currentValue: applyLiveQuote({ price: 500, currency: "INR" }, "INR", 100, 0) },
    { entityId: "ent-2", currentValue: applyLiveQuote({ price: 200, currency: "INR" }, "INR", 50, 0) },
  ];
  assert.equal(rows[0].currentValue, 50000, "holding 1 repriced to 50000");
  assert.equal(rows[1].currentValue, 10000, "holding 2 repriced to 10000");

  const rawTotal = rows.reduce((s, r) => s + r.currentValue, 0); // 60000

  const { byGroup, droppedValue } = bucketRowsByGroup(
    rows,
    (r) => resolveGroupForEntity(r.entityId, PRIMARY_GROUP),
    (r) => r.currentValue ?? 0,
    groupData,
  );

  assert.equal(droppedValue, 0, "no value dropped after live repricing");
  assert.equal(sumBucketedValues(byGroup, (r) => r.currentValue ?? 0), rawTotal);
  const primaryTotal = (byGroup.get(PRIMARY_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0);
  assert.equal(primaryTotal, 50000, "Ashok's holding included");
  const otherTotal = (byGroup.get(OTHER_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0);
  assert.equal(otherTotal, 10000, "Varun's holding included");
});

test("currency-mismatched live quotes fall back to stored values and still bucket correctly", () => {
  // LRS (FOREIGN_STOCKS) portfolio denominated in USD — a Yahoo quote that
  // comes back in GBP (wrong portfolio currency) must be ignored and the
  // stored snapshot value used instead, so totals are not corrupted.
  const rows = [
    { entityId: "ent-1", currentValue: applyLiveQuote({ price: 300, currency: "GBP" }, "USD", 50, 8000) },
    { entityId: "ent-2", currentValue: applyLiveQuote({ price: 150, currency: "USD" }, "USD", 20, 2500) },
  ];
  // Row 1: GBP ≠ USD → keeps stored 8000
  assert.equal(rows[0].currentValue, 8000, "currency mismatch falls back to stored value");
  // Row 2: USD = USD → repriced to 3000
  assert.equal(rows[1].currentValue, 3000);

  const { byGroup, droppedValue } = bucketRowsByGroup(
    rows,
    (r) => resolveGroupForEntity(r.entityId, PRIMARY_GROUP),
    (r) => r.currentValue ?? 0,
    groupData,
  );
  assert.equal(droppedValue, 0);
  assert.equal((byGroup.get(PRIMARY_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0), 8000);
  assert.equal((byGroup.get(OTHER_GROUP) ?? []).reduce((s, r) => s + r.currentValue, 0), 3000);
});

test("makeFreeTextNameMatcher applies the summary fallback rule to dashboard filters", () => {
  const selected = new Set(["ASTEC CROP CARE PVT LTD", "ASHOK HIREMATH"].map(normalizeEntityName));
  const known = new Set(["Astec Crop Care Pvt Ltd", "Ashok Hiremath", "Supriya Hiremath"].map(normalizeEntityName));

  // No filter → everything matches.
  const noFilter = makeFreeTextNameMatcher(null, known, false);
  assert.equal(noFilter("anything"), true);

  // Primary-group style selection (owns unassigned bucket).
  const primary = makeFreeTextNameMatcher(selected, known, true);
  assert.equal(primary("Astec Crop Care Pvt Ltd"), true); // exact match
  assert.equal(primary(" astec crop care pvt ltd "), true); // case/space-insensitive
  assert.equal(primary("Astec Crop Care"), true); // misspelled free text → unassigned → primary
  assert.equal(primary(""), true); // untagged → unassigned → primary
  assert.equal(primary("Supriya Hiremath"), false); // known entity outside the selection

  // Non-primary selection (does NOT own the unassigned bucket).
  const secondary = makeFreeTextNameMatcher(new Set([normalizeEntityName("Supriya Hiremath")]), known, false);
  assert.equal(secondary("Supriya Hiremath"), true);
  assert.equal(secondary("Astec Crop Care"), false); // unknown free text stays with the primary group
  assert.equal(secondary(""), false);
});

test("same-name direct-equity portfolios remain distinct across ownership scopes", () => {
  const shared = familyPortfolioSliceKey(PRIMARY_GROUP, {
    type: "DIRECT_EQUITY",
    name: "Direct Equity",
    entityId: null,
  });
  const owned = familyPortfolioSliceKey(PRIMARY_GROUP, {
    type: "DIRECT_EQUITY",
    name: "Direct Equity",
    entityId: "ent-1",
  });
  assert.notEqual(shared, owned,
    "a small shared-register slice must not suppress the entity-owned portfolio");
});

test("same-name portfolios still deduplicate within one ownership scope", () => {
  assert.equal(
    familyPortfolioSliceKey(PRIMARY_GROUP, {
      type: "DIRECT_EQUITY",
      name: " Direct Equity ",
      entityId: "ent-1",
    }),
    familyPortfolioSliceKey(PRIMARY_GROUP, {
      type: "DIRECT_EQUITY",
      name: "direct equity",
      entityId: "ent-1",
    }),
  );
});

test("a distributed portfolio slice cannot collide with its whole-portfolio marker", () => {
  const p = {
    type: "DIRECT_EQUITY",
    name: "Direct Equity",
    entityId: null,
  };
  const wholePortfolioMarker =
    `${PRIMARY_GROUP}:${p.type}:${p.name.trim().toLowerCase()}:`;
  assert.notEqual(familyPortfolioSliceKey(PRIMARY_GROUP, p), wholePortfolioMarker);
});
