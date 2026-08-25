import assert from "node:assert/strict";
import test from "node:test";
import { filterSnapshotsForEntityScope } from "../client/src/lib/snapshot-scope";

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