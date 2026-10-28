import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewedOwnerAliases } from "./import-owner-associations";
import { matchImportOwner } from "@shared/import-name-matching";
import { findUniqueContractNoteEntityName } from "@shared/contract-note-entity";
import { diagnoseImportOwners } from "@shared/import-owner-diagnostics";

const owners = [{ id: "person", name: "Example Investor" }, { id: "trust", name: "Example Family Trust" }];
const metadata = {
  ownerAssociation: { entityId: "person", sourceName: "MR EXAMPLE EXPANDED INVESTOR",
    actorId: "actor", confirmedAt: "2026-10-28T00:00:00Z", verification: "explicit_owner_selection" },
  reportReview: { actorId: "actor", confirmedAt: "2026-10-28T00:00:00Z" },
};
const note = (overrides: Record<string, any> = {}) => ({
  id: "note", tenantId: "tenant", entityName: "Example Investor", holdingApplicationStatus: "NOT_APPLIED",
  holdingApplicationJson: null, sourceMetadata: metadata, ...overrides,
});
test("explicit confirmation remembers a broker name and formatting variations across later imports", () => {
  const aliases = reviewedOwnerAliases([note()], owners, "tenant");
  assert.equal(aliases.length, 1);
  assert.equal(aliases[0].readOnly, true);
  assert.equal(matchImportOwner("mr. example expanded investor", owners, aliases).entity?.id, "person");
  assert.equal(matchImportOwner("Example Expanded Investor", owners, aliases).entity?.id, "person");
  assert.equal(findUniqueContractNoteEntityName("MR EXAMPLE EXPANDED INVESTOR", owners, aliases), "Example Investor");
  assert.deepEqual(note().sourceMetadata, metadata, "reading receipts must not rewrite the stored review");
});
test("unconfirmed, foreign, deleted and forged actor associations never become learned identities", () => {
  for (const bad of [
    note({ tenantId: "foreign" }),
    note({ sourceMetadata: { ...metadata, reportReview: null } }),
    note({ sourceMetadata: { ...metadata, ownerAssociation: { ...metadata.ownerAssociation, actorId: "forged" } } }),
    note({ sourceMetadata: { ...metadata, ownerAssociation: { ...metadata.ownerAssociation, entityId: "foreign-owner" } } }),
    note({ sourceMetadata: { ...metadata, ownerAssociation: { ...metadata.ownerAssociation, verification: "suggested" } } }),
  ]) assert.deepEqual(reviewedOwnerAliases([bad], owners, "tenant"), []);
});
test("the stable reviewed identity survives canonical display-name changes", () => {
  const renamed = [{ id: "person", name: "Example E Investor" }];
  assert.equal(reviewedOwnerAliases([note()], renamed, "tenant")[0].entityId, "person");
});
test("Step 2 learns only from a confirmed applied owner decision, with duplicates deduplicated", () => {
  const applied = note({ sourceMetadata: null, holdingApplicationStatus: "APPLIED",
    holdingApplicationJson: { ownerReview: { entityId: "person", actorUserId: "actor", reviewedAt: "2026-10-28",
      originalNames: ["MR EXAMPLE EXPANDED INVESTOR", "mr. example expanded investor", "", 3] } } });
  assert.equal(reviewedOwnerAliases([applied, applied], owners, "tenant").length, 1);
  assert.equal(reviewedOwnerAliases([{ ...applied, holdingApplicationStatus: "NOT_APPLIED" }], owners, "tenant").length, 0);
});
test("remembered aliases cannot override another exact owner or conflicting approved association", () => {
  const expandedOwner = { id: "expanded", name: "MR EXAMPLE EXPANDED INVESTOR" };
  const aliases = reviewedOwnerAliases([note()], owners, "tenant");
  assert.equal(matchImportOwner(expandedOwner.name, [...owners, expandedOwner], aliases).entity, null);
  assert.equal(findUniqueContractNoteEntityName(expandedOwner.name, [...owners, expandedOwner], aliases), null);
  assert.equal(matchImportOwner("Example Expanded Investor", [...owners,
    { ...expandedOwner, name: "Example Expanded Investor" }], aliases).entity, null,
  "removing an honorific must not let an exact name override another investor's approved alias");
  assert.equal(matchImportOwner(expandedOwner.name, owners,
    [...aliases, { entityId: "trust", alias: expandedOwner.name }]).entity, null);
});

const usage = (id: string, name: string, panNumber?: string) =>
  ({ id, name, panNumber, savedStockRows: id === "short" ? 19 : 0, tradeRows: 0, ownedPortfolios: 0 });
test("read-only profile checks flag short and expanded names without claiming a merge", () => {
  const input = [usage("short", "Example Investor"), usage("expanded", "Example Expanded Investor")];
  const copy = structuredClone(input);
  const result = diagnoseImportOwners(input, []);
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, "name_variant");
  assert.match(result[0].reason, /do not establish identity/);
  assert.equal(result[0].owners[0].savedStockRows, 19);
  assert.deepEqual(input, copy);
});
test("known conflicting identifiers and legal kinds prevent name-only duplicate claims", () => {
  assert.deepEqual(diagnoseImportOwners([usage("a", "Example Investor", "TESTA1234A"),
    usage("b", "Example Expanded Investor", "TESTB1234B")], []), []);
  assert.deepEqual(diagnoseImportOwners([usage("a", "Example Investor"), usage("b", "Example Investor HUF")], []), []);
  assert.deepEqual(diagnoseImportOwners([usage("a", "Example Investor"), usage("b", "Example Investor Trust")], []), []);
});
test("shared identifier evidence is disclosed without leaking the identifier", () => {
  const result = diagnoseImportOwners([usage("a", "Name One", "TESTA1234A"),
    usage("b", "Different Name", "TESTA1234A")], []);
  assert.equal(result[0].kind, "shared_identifier");
  assert.ok(!JSON.stringify(result).includes("TESTA1234A"));
});
test("placeholder tax identifiers are not shared-identity evidence", () => {
  assert.deepEqual(diagnoseImportOwners([usage("a", "Name One", "NA"), usage("b", "Different Name", "NA")], []), []);
});
test("alias collisions remain visible as blocked identity choices, not silent merges", () => {
  const result = diagnoseImportOwners([usage("short", "Example Investor"), usage("expanded", "Other Person")], [
    { entityId: "short", alias: "Approved broker name" }, { entityId: "expanded", alias: "Approved broker name" },
    { entityId: "foreign", alias: "Other Person" },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, "alias_conflict");
  assert.equal(result[0].owners.length, 2);
});
