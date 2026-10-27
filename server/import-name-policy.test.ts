import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { canonicalImportName, importNamesEqual, matchImportOwner, suggestImportNames } from "../shared/import-name-matching";
import { exactPeImportMatches, suggestedPeImportMatches } from "../shared/private-equity-import";
import { computeEntityMatch } from "./mf-reconciliation";
import { reviewImportOwners, registerImportOwnerReview } from "./import-owner-review";

const owners = [
  { id: "person", name: "Ashok Hiremath", panNumber: "ABCDE1234F" },
  { id: "trust", name: "Cellular Family Trust", panNumber: "PQRST1234F" },
];

test("formatting and standard legal abbreviations match, ownership and scheme qualifiers remain distinct", () => {
  for (const [a, b] of [
    ["Green Stone", "greenstone"], ["ABC Pvt. Ltd.", "ABC Private Limited"],
    ["A & B", "A and B"], ["Cellular Family-Trust", "Cellular Family Trust"],
  ]) assert.equal(importNamesEqual(a, b), true);
  for (const [a, b] of [
    ["Ashok Hiremath", "Ashok Hiremath HUF"], ["Fund Direct", "Fund Regular"],
    ["Fund Class A1", "Fund Class A2"], ["Scheme I", "Scheme II"], ["Fund Growth", "Fund IDCW"],
    ["", ""],
  ]) assert.equal(importNamesEqual(a, b), false);
});

test("expanded names and typos are suggestions, not ownership assignments", () => {
  const expanded = matchImportOwner("Ashok Vishwanath Hiremath", owners);
  assert.equal(expanded.entity, null);
  assert.deepEqual(expanded.candidates.map(row => row.id), ["person"]);
  assert.equal(expanded.needsReview, true);
  assert.equal(suggestImportNames("Greenstne", [{ name: "Greenstone" }], row => row.name).length, 1);
  assert.equal(matchImportOwner("Unrelated Person", owners).candidates.length, 0);
});

test("aliases are tenant-scoped and collisions require review regardless of record order", () => {
  assert.equal(matchImportOwner("Ashok V Hiremath", owners,
    [{ alias: "Ashok V Hiremath", entityId: "person" }]).entity?.id, "person");
  assert.equal(matchImportOwner("Ashok V Hiremath", owners,
    [{ alias: "Ashok V Hiremath", entityId: "foreign-owner" }]).entity, null);
  const duplicate = [...owners, { id: "another", name: "Ashok-Hiremath", panNumber: null }];
  assert.equal(matchImportOwner("Ashok Hiremath", duplicate).entity, null);
  assert.equal(matchImportOwner("Ashok Hiremath", [...duplicate].reverse()).entity, null);
  assert.equal(matchImportOwner("Ashok Hiremath", owners,
    [{ alias: "Ashok Hiremath", entityId: "trust" }]).entity, null);
});

test("PE safe name matches retain owner/currency; formal headings need a reviewed target", () => {
  const existing = [{ id: "fund", fundName: "Green Stone", entityId: "person", currency: "INR" }];
  assert.equal(exactPeImportMatches({ fundName: "Greenstone", entityId: "person", currency: "INR" }, existing).length, 1);
  assert.equal(exactPeImportMatches({ fundName: "Greenstone", entityId: "trust" }, existing).length, 0);
  assert.equal(exactPeImportMatches({ fundName: "Greenstone", entityId: "person", currency: "USD" }, existing).length, 0);
  const formal = { fundName: "Greenstone Fund - Scheme I - Class A2", entityId: "person" };
  assert.equal(exactPeImportMatches(formal, existing).length, 0);
  assert.equal(suggestedPeImportMatches(formal, existing)[0]?.id, "fund");
});

test("CAS retains PAN authority while tolerant names remain review-only suggestions", () => {
  assert.deepEqual(computeEntityMatch("Ashok Vishwanath Hiremath", null, owners, []),
    { kind: "SUGGESTION", entityId: "person", reason: "name" });
  assert.deepEqual(computeEntityMatch("Ashok Vishwanath Hiremath", "PQRST1234F", owners, []),
    { kind: "EXACT_PAN", entityId: "trust" });
  assert.deepEqual(computeEntityMatch("Cellular Family-Trust", null, owners, []),
    { kind: "SUGGESTION", entityId: "trust", reason: "name" });
});

test("whole-batch preflight is read-only and explicit choices preserve every financial field", () => {
  const body = { funds: [
    { fundName: "A", entityName: "Cellular Family-Trust", currentValue: 123, units: 0 },
    { fundName: "B", entityName: "Ashok Vishwanath Hiremath", nav: null, date: "2026-09-30" },
  ] };
  const snapshot = structuredClone(body);
  const pending = reviewImportOwners(body, owners, []);
  assert.deepEqual(body, snapshot);
  assert.equal(pending.issues.length, 1);
  const approved = reviewImportOwners({ ...body,
    _importOwnerReview: { "Ashok Vishwanath Hiremath": "person" } }, owners, []);
  assert.equal(approved.issues.length, 0);
  assert.deepEqual(approved.body.funds, [
    { ...body.funds[0], entityName: "Cellular Family Trust", entityId: "trust" },
    { ...body.funds[1], entityName: "Ashok Hiremath", entityId: "person" },
  ]);
  assert.equal(approved.body._importOwnerReview, undefined);
  assert.equal(reviewImportOwners({ ...body,
    _importOwnerReview: { "Ashok Vishwanath Hiremath": "foreign-owner" } }, owners, []).issues.length, 1);
});

test("review respects existing selected targets and signed sessions", () => {
  for (const protectedBody of [
    { reconciliationSessionId: "signed", entityName: "Unknown" },
    { statementReceipt: "signed", entityName: "Unknown" },
    { importAction: "update", targetFundId: "saved-fund", entityName: "Unknown" },
  ]) {
    const reviewed = reviewImportOwners(protectedBody, owners, []);
    assert.equal(reviewed.issues.length, 0);
    assert.deepEqual(reviewed.body, protectedBody);
  }
  const grouped = reviewImportOwners({ entityGroups: { "Cellular Family-Trust": [1], "Cellular Family Trust": [2] } }, owners, []);
  assert.deepEqual(grouped.body.entityGroups["Cellular Family Trust"], [1, 2]);
  const ownership = reviewImportOwners({ rows: [{ ownership: "Ashok Hiremath — 50%", selectedEntityId: "person" }] }, owners, []);
  assert.equal(ownership.issues.length, 0);
  assert.equal(ownership.body.rows[0].ownership, "Ashok Hiremath — 50%");
  assert.equal(ownership.body.rows[0].entityId, "person");
});

test("PMS spelling carry-forward preserves native snapshot history without selecting an arbitrary duplicate", () => {
  assert.equal(canonicalImportName("ABC-PMS", ["ABC PMS", "ABC PMS"]), "ABC PMS");
  assert.equal(canonicalImportName("ABC PMS", ["ABC PMS Class A", "ABC PMS Class B"]), "ABC PMS");
  assert.equal(canonicalImportName("ABC-PMS", ["ABC PMS", "ABC.PMS"]), "ABC-PMS");
});

test("all name-based confirmation routes challenge before any write and enforce tenant roles", async () => {
  const paths = [
    "/api/snapshots/confirm", "/api/snapshots/confirm-wealth-register",
    "/api/alternatives/confirm-wealth-register", "/api/pms/confirm-wealth-register",
    "/api/mutual-funds/bulk-confirm", "/api/private-investments/bulk-create",
    "/api/private-equity/bulk-create", "/api/debt-funds/import-confirm",
    "/api/fixed-income/import-confirm", "/api/real-estate/import",
  ];
  const app = express();
  app.use(express.json());
  let writes = 0;
  registerImportOwnerReview(app, {
    tenant: async (req, res) => {
      if (!req.headers["x-user"]) { res.status(401).json({ message: "Sign in" }); return null; }
      return "workspace";
    },
    role: async (req, res) => {
      if (req.headers["x-user"] === "viewer") { res.status(403).json({ message: "Read only" }); return false; }
      return true;
    },
    owners: async () => owners,
    aliases: async () => [{ entityId: "foreign-owner", alias: "Ashok V Hiremath" }],
  });
  for (const path of paths) app.post(path, (req, res) => { writes++; res.json(req.body); });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  const send = (path: string, body: unknown, user = "editor") => fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
    body: JSON.stringify(body),
  });
  try {
    for (const path of paths) {
      const before = writes;
      const body = { rows: [{ entityName: "Ashok Vishwanath Hiremath", amount: 123 }] };
      const blocked = await send(path, body);
      assert.equal(blocked.status, 409, path);
      assert.equal((await blocked.json()).code, "IMPORT_OWNER_REVIEW_REQUIRED");
      assert.equal(writes, before);
      const confirmed = await send(path, { ...body, _importOwnerReview: { "Ashok Vishwanath Hiremath": "person" } });
      assert.equal(confirmed.status, 200, path);
      assert.deepEqual((await confirmed.json()).rows, [{ entityName: "Ashok Hiremath", entityId: "person", amount: 123 }]);
      assert.equal(writes, before + 1);
    }
    const before = writes;
    assert.equal((await send(paths[0], { entityName: "Unknown" }, "")).status, 401);
    assert.equal((await send(paths[0], { entityName: "Unknown" }, "viewer")).status, 403);
    assert.equal(writes, before);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("the shared import owner resolver cannot create or claim entities, and all callers provide tenant scope", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const resolver = source.slice(source.indexOf("async function resolveEntityId("), source.indexOf("// Build a map of user-entered"));
  assert.doesNotMatch(resolver, /createEntity|set\(\{ tenantId \}\)|bestMatch/);
  const calls = source.match(/await resolveEntityId\([^\n]+/g) || [];
  assert.ok(calls.length >= 8);
  for (const call of calls) assert.match(call, /tenantId/, call);
});
