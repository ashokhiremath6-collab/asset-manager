import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exactPeImportMatches, resolvePeImportTarget } from "@shared/private-equity-import";

const existing = [
  { id: "original", fundName: "Green Stone", entityId: "short-owner", currency: "INR" },
  { id: "another-scheme", fundName: "Greenstone Fund - Scheme II", entityId: "short-owner", currency: "INR" },
];
const extracted = { fundName: "Greenstone Fund - Scheme I - Class A2", entityId: "full-owner", currency: "INR" };

test("a statement's different name and owner never silently create or fuzzy-merge an investment", () => {
  assert.deepEqual(exactPeImportMatches(extracted, existing), []);
  assert.throws(() => resolvePeImportTarget(extracted, existing), /Select the existing investment/);
  assert.equal(resolvePeImportTarget({ ...extracted, importAction: "update", targetFundId: "original" }, existing), existing[0]);
  assert.equal(resolvePeImportTarget({ ...extracted, importAction: "create" }, existing), null);
});

test("exact unique matches remain updates, while ambiguous identities and conflicting decisions stop", () => {
  const exact = { fundName: " green stone ", entityId: "short-owner", currency: "inr" };
  assert.equal(resolvePeImportTarget(exact, existing), existing[0]);
  assert.throws(() => resolvePeImportTarget({ ...exact, importAction: "create" }, existing), /already exists/);
  assert.throws(() => resolvePeImportTarget(exact, [...existing, { ...existing[0], id: "duplicate" }]), /Select the existing investment/);
  assert.throws(() => resolvePeImportTarget({ ...extracted, importAction: "update", targetFundId: "foreign-tenant-id" }, existing), /not available in this workspace/);
  assert.throws(() => resolvePeImportTarget({ ...extracted, currency: "USD", importAction: "update", targetFundId: "original" }, existing), /currency/);
  assert.throws(() => resolvePeImportTarget({ ...extracted, importAction: "create", targetFundId: "original" }, existing), /cannot also/);
});

test("statement preview does not call the entity-creating resolver and exposes an explicit save destination", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const preview = routes.slice(routes.indexOf('app.post("/api/private-equity/import"'), routes.indexOf('app.post("/api/private-equity/bulk-create"'));
  assert.doesNotMatch(preview, /resolveEntityId\s*\(|storage\.createEntity\s*\(/);
  const page = readFileSync("client/src/pages/PrivateEquity.tsx", "utf8");
  assert.match(page, /select-pe-import-target-/);
  assert.match(page, /select-pe-import-owner-/);
  assert.match(page, /Commitment and called capital are not NAV/);
});
