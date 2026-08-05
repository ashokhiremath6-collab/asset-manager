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
