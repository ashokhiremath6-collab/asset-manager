import assert from "node:assert/strict";
import test from "node:test";
import { DASHBOARD_HOLDING_SNAPSHOT_ID, selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";

const portfolio = { entityId: null };
const entries = [
  {
    latest: { id: "varun-newer", asOfDate: "2026-08-25", createdAt: "2026-08-25T10:00:00Z" },
    holdings: [{ entityId: "varun", value: 54 }],
  },
  {
    latest: { id: "family-current", asOfDate: "2026-08-20", createdAt: "2026-08-21T10:00:00Z" },
    holdings: [{ entityId: "ashok", value: 20 }, { entityId: "chitra", value: 9 }],
  },
];

test("dashboard selects the newest snapshot containing the active family scope", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    entries,
    new Set(["ashok", "chitra"]),
    true,
  );
  assert.equal(selected?.latest.id, "family-current");
  assert.deepEqual(selected?.holdings.map((holding) => holding.entityId), ["ashok", "chitra"]);
});

test("filtered family scope composes each selected owner's newest snapshot", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    [
      {
        latest: { id: "ashok-new", asOfDate: "2026-08-25" },
        holdings: [{ entityId: "ashok", value: 30 }],
      },
      {
        latest: { id: "family-old", asOfDate: "2026-08-20" },
        holdings: [{ entityId: "ashok", value: 20 }, { entityId: "chitra", value: 9 }],
      },
    ],
    new Set(["ashok", "chitra"]),
    true,
  );
  assert.deepEqual(
    selected?.holdings.map((holding) => [holding.entityId, holding.value]),
    [["ashok", 30], ["chitra", 9]],
  );
  assert.equal(selected?.partial, true);
  assert.deepEqual(
    selected?.holdings.map((holding: any) => holding[DASHBOARD_HOLDING_SNAPSHOT_ID]),
    ["ashok-new", "family-old"],
  );
});

test("one unassigned row cannot make another branch's mixed snapshot override the family register", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    [
      {
        latest: { id: "mixed-varun-newer", asOfDate: "2026-08-25" },
        holdings: [
          { entityId: "varun", value: 54 },
          { entityId: null, value: 0.07 },
        ],
      },
      {
        latest: { id: "family-current", asOfDate: "2026-08-20" },
        holdings: [
          { entityId: "ashok", value: 20 },
          { entityId: "chitra", value: 9 },
        ],
      },
    ],
    new Set(["ashok", "chitra"]),
    true,
  );
  assert.equal(selected?.latest.id, "family-current");
  assert.equal(selected?.holdings.length, 2);
});

test("holding entity tags override a portfolio-level entity", () => {
  const selected = selectDashboardSnapshotForScope(
    { entityId: "ashok" },
    [{
      latest: { id: "mixed", asOfDate: "2026-08-20" },
      holdings: [{ entityId: "varun" }, { entityId: null }],
    }],
    new Set(["ashok"]),
    false,
  );
  assert.equal(selected?.holdings.length, 1);
  assert.equal(selected?.holdings[0].entityId, null);
  assert.equal(selected?.partial, true);
});

test("unassigned holdings are included only when the selected group owns them", () => {
  const unassignedEntry = [{
    latest: { id: "unassigned", asOfDate: "2026-08-20" },
    holdings: [{ entityId: null }],
  }];
  assert.equal(
    selectDashboardSnapshotForScope(portfolio, unassignedEntry, new Set(["ashok"]), false),
    null,
  );
  assert.equal(
    selectDashboardSnapshotForScope(portfolio, unassignedEntry, new Set(["ashok"]), true)?.latest.id,
    "unassigned",
  );
});

test("unfiltered dashboard uses statement date rather than upload order", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "historical-uploaded-later", asOfDate: "2025-03-31", createdAt: "2026-08-25T10:00:00Z" },
      holdings: [{ entityId: "ashok" }],
    },
    {
      latest: { id: "current", asOfDate: "2026-08-20", createdAt: "2026-08-21T10:00:00Z" },
      holdings: [{ entityId: "ashok" }],
    },
  ], null, false);
  assert.equal(selected?.latest.id, "current");
});

test("unfiltered dashboard merges each owner's newest eligible snapshot", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "varun-supriya-current", asOfDate: "2026-08-25" },
      holdings: [
        { entityId: "varun", value: 71.34 },
        { entityId: "supriya", value: 0.3988 },
      ],
    },
    {
      latest: { id: "family-current", asOfDate: "2026-08-20" },
      holdings: [
        { entityId: "ashok", value: 28.8 },
        { entityId: "chitra", value: 0.0712 },
      ],
    },
  ], null, false);

  assert.equal(selected?.latest.id, "varun-supriya-current");
  assert.equal(selected?.partial, true);
  assert.deepEqual(
    selected?.holdings.map((holding) => holding.entityId),
    ["varun", "supriya", "ashok", "chitra"],
  );
  assert.equal(
    selected?.holdings.reduce((sum, holding) => sum + holding.value, 0),
    100.61,
  );
});

test("unfiltered dashboard does not retain an older copy of an owner already present", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "new", asOfDate: "2026-08-25" },
      holdings: [{ entityId: "ashok", security: "A" }],
    },
    {
      latest: { id: "old", asOfDate: "2026-08-20" },
      holdings: [
        { entityId: "ashok", security: "OLD-A" },
        { entityId: "chitra", security: "B" },
      ],
    },
  ], null, false);

  assert.deepEqual(
    selected?.holdings.map((holding) => holding.security),
    ["A", "B"],
  );
});