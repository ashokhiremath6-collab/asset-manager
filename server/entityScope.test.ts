import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchesIdentitySafeEntityScope,
  uniqueNamesForSelectedEntities,
} from "@shared/entity-scope";

const duplicateEntities = [
  { id: "entity-1", name: "Same Name" },
  { id: "entity-2", name: "Same Name" },
  { id: "entity-3", name: "Unique Name" },
];

test("selected entity matches by ID and never by a duplicate legacy name", () => {
  const entityIds = new Set(["entity-1"]);
  const scope = {
    entityIds,
    uniqueEntityNames: uniqueNamesForSelectedEntities(duplicateEntities, entityIds),
    includeUnassigned: false,
  };

  assert.equal(matchesIdentitySafeEntityScope({ entityId: "entity-1", entityName: "Same Name" }, scope), true);
  assert.equal(matchesIdentitySafeEntityScope({ entityId: "entity-2", entityName: "Same Name" }, scope), false);
  assert.equal(matchesIdentitySafeEntityScope({ entityId: null, entityName: "Same Name" }, scope), false);
});

test("a unique legacy entity name can match the selected entity", () => {
  const entityIds = new Set(["entity-3"]);
  const scope = {
    entityIds,
    uniqueEntityNames: uniqueNamesForSelectedEntities(duplicateEntities, entityIds),
    includeUnassigned: false,
  };

  assert.equal(matchesIdentitySafeEntityScope({ entityId: null, entityName: " unique name " }, scope), true);
});

test("unassigned rows require explicit inclusion in a filtered scope", () => {
  const entityIds = new Set<string>();
  const uniqueEntityNames = new Set<string>();

  assert.equal(matchesIdentitySafeEntityScope(
    { entityId: null, entityName: null },
    { entityIds, uniqueEntityNames, includeUnassigned: false },
  ), false);
  assert.equal(matchesIdentitySafeEntityScope(
    { entityId: null, entityName: null },
    { entityIds, uniqueEntityNames, includeUnassigned: true },
  ), true);
});

test("an unfiltered scope includes every row", () => {
  assert.equal(matchesIdentitySafeEntityScope(
    { entityId: "any", entityName: "Any Name" },
    { entityIds: null, uniqueEntityNames: null, includeUnassigned: false },
  ), true);
});