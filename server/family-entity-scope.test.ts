import assert from "node:assert/strict";
import test from "node:test";
import { familyBranchEntityIds, withPrimaryFamilyFallback } from "../shared/family-entity-scope";
import { resolveEntitySelection } from "../client/src/contexts/EntityFilterContext";
import { aggregateFamilyAssetValues, type FamilyValuedAccount } from "./family-summary-aggregation";

const groups = [
  { id: "primary", name: "Primary Family", isConsolidated: false, displayOrder: 0 },
  { id: "supriya", name: "Supriya Family", isConsolidated: false, displayOrder: 1 },
  { id: "varun", name: "Varun Family", isConsolidated: false, displayOrder: 2 },
  { id: "all", name: "Consolidated", isConsolidated: true, displayOrder: 3 },
];
const entities = [
  { id: "a", name: "Owner A" }, { id: "b", name: "Owner B" },
  { id: "s", name: "Owner S" }, { id: "v", name: "Owner V" },
  { id: "ungrouped", name: "Ungrouped Company" }, { id: "unused", name: "Unused Entity" },
];
const members = [
  { groupId: "primary", entityName: " owner a " }, { groupId: "primary", entityName: "Owner B" },
  { groupId: "supriya", entityName: "Owner S" }, { groupId: "varun", entityName: "Owner V" },
  // A consolidated membership is not an assignment to a non-primary branch.
  { groupId: "all", entityName: "Ungrouped Company" },
];

test("primary sidebar includes named ungrouped entities just like Family Summary", () => {
  const scope = resolveEntitySelection("group:primary", entities, groups, members);
  assert.deepEqual(scope.entityIds, ["a", "b", "ungrouped", "unused"]);
  assert(scope.includeUnassigned);
  assert(scope.matchesId("ungrouped"));
  assert(scope.matchesName(" Ungrouped Company "));
  assert(scope.matchesId(null));
  assert(!scope.matchesId("s"));
  assert(!scope.matchesId("v"));
});

test("other branches and explicit individual selections remain exact", () => {
  for (const [group, owner] of [["supriya", "s"], ["varun", "v"]]) {
    const scope = resolveEntitySelection(`group:${group}`, entities, groups, members);
    assert.deepEqual(scope.entityIds, [owner]);
    assert(!scope.includeUnassigned);
    assert(!scope.matchesId("ungrouped"));
  }
  const individual = resolveEntitySelection("entity:a", entities, groups, members);
  assert.deepEqual(individual.entityIds, ["a"]);
  assert(!individual.matchesId("ungrouped"));
  assert.deepEqual(familyBranchEntityIds("all", entities, groups, members), entities.map(e => e.id));
});

test("server expands a previous full primary selection, never a partial or different branch", () => {
  assert.deepEqual(withPrimaryFamilyFallback(["a", "b"], entities, groups, members),
    ["a", "b", "ungrouped", "unused"]);
  for (const ids of [[], ["a"], ["s"], ["v"]]) {
    assert.deepEqual(withPrimaryFamilyFallback(ids, entities, groups, members), ids);
  }
  assert.deepEqual(withPrimaryFamilyFallback(["a", "b", "ungrouped", "unused"], entities, groups, members),
    ["a", "b", "ungrouped", "unused"]);
  // An explicit later branch assignment removes the primary fallback.
  assert(!familyBranchEntityIds("primary", entities, groups,
    [...members, { groupId: "varun", entityName: "Ungrouped Company" }]).includes("ungrouped"));
});

test("Dashboard scoped sum and Family Summary primary subtotal include the same bank values once", () => {
  const rows = [
    { entityId: "a", value: 1000 }, { entityId: "ungrouped", value: 250 },
    { entityId: "s", value: 500 }, { entityId: "v", value: 750 },
    { entityId: null, value: -20 },
  ];
  const accounts: FamilyValuedAccount[] = rows.map((row, i) => ({
    id: `bank-${i}`, name: `Bank ${i}`, type: "BANK_CASH", assetClass: "Bank Cash",
    valueInr: row.value, snapshotDate: "2026-10-23",
    fallbackEntityName: entities.find(entity => entity.id === row.entityId)?.name ?? null,
    positions: [{
      entityName: entities.find(entity => entity.id === row.entityId)?.name ?? null,
      valueInr: row.value, investedValueInr: null,
    }],
  }));
  const original = JSON.stringify(accounts);
  const summary = aggregateFamilyAssetValues(groups, members, accounts);
  for (const group of groups.filter(g => !g.isConsolidated)) {
    const scope = resolveEntitySelection(`group:${group.id}`, entities, groups, members);
    const dashboard = rows.filter(row => scope.matchesId(row.entityId))
      .reduce((sum, row) => sum + row.value, 0);
    assert.equal(summary.groups.find(g => g.id === group.id)!.totalCurrent, dashboard);
  }
  assert.equal(summary.knownValueInr, 2480);
  assert.equal(JSON.stringify(accounts), original);
});
