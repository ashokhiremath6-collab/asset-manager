import assert from "node:assert/strict";
import test from "node:test";
import { filterSnapshotsForEntityScope } from "../client/src/lib/snapshot-scope";
import { sortSnapshotsByStatementDate } from "../shared/snapshot-date";

const snapshots = [
  { id: "new-varun", entityNames: ["Varun Hiremath"] },
  { id: "mixed-varun", entityNames: ["Varun Hiremath", null] },
  { id: "older-family", entityNames: ["Ashok Hiremath", "Chitra Hiremath"] },
  { id: "unassigned", entityNames: [null] },
];

test("an active family scope excludes newer snapshots owned by another branch", () => {
  const familyNames = new Set(["ASHOK HIREMATH", "CHITRA HIREMATH"]);
  const matches = (name: string | null | undefined) =>
    !name || familyNames.has(name.toUpperCase());

  assert.deepEqual(
    filterSnapshotsForEntityScope(snapshots, true, matches).map((snapshot) => snapshot.id),
    ["older-family", "unassigned"],
  );
});

test("all-entity scope preserves the complete snapshot history", () => {
  assert.deepEqual(
    filterSnapshotsForEntityScope(snapshots, false, () => true).map((snapshot) => snapshot.id),
    ["new-varun", "mixed-varun", "older-family", "unassigned"],
  );
});

test("current entity holdings use statement date before a later upload time", () => {
  const uploadedLaterButOlder = {
    id: "uploaded-later",
    asOfDate: "31-Jul-2026",
    createdAt: "2026-08-27T10:00:00.000Z",
    entityNames: ["Supriya Hiremath"],
  };
  const currentStatement = {
    id: "current-statement",
    asOfDate: "25-Aug-2026",
    createdAt: "2026-08-26T10:00:00.000Z",
    entityNames: ["Supriya Hiremath"],
  };

  assert.equal(
    sortSnapshotsByStatementDate([uploadedLaterButOlder, currentStatement])[0].id,
    "current-statement",
  );
});

test("an owner's newest snapshot can be older than another owner's snapshot", () => {
  const ordered = sortSnapshotsByStatementDate([
    {
      id: "supriya-current",
      asOfDate: "25-Aug-2026",
      createdAt: "2026-08-25T10:00:00.000Z",
      entityNames: ["Supriya Sahil Vora"],
    },
    {
      id: "astec-current",
      asOfDate: "20-Aug-2026",
      createdAt: "2026-08-21T10:00:00.000Z",
      entityNames: ["Astec Crop Care Pvt Ltd", "Ashok Hiremath"],
    },
  ]);

  assert.equal(
    ordered.find((snapshot) => snapshot.entityNames.includes("Astec Crop Care Pvt Ltd"))?.id,
    "astec-current",
  );
});