import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  orchestrateIiflImport,
  resolveIiflStatementOwnership,
} from "./iifl-import-ownership";

const entities = [
  { id: "ashok", name: "Ashok Hiremath", tenantId: "tenant-a" },
  { id: "cellular", name: "Cellular Family Trust", tenantId: "tenant-a" },
  { id: "other-tenant", name: "Other Tenant Owner", tenantId: "tenant-b" },
];

test("IIFL ownership canonicalizes an exact tenant entity name after case and whitespace normalization", () => {
  const result = resolveIiflStatementOwnership(
    [{ name: "SPEC OPPORT Series9", entityName: "  cElLuLaR   Family Trust " }],
    entities,
    "tenant-a",
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.rows[0].entityName, "Cellular Family Trust");
  }
});

test("IIFL ownership preserves repeated security and cash rows when owners differ", () => {
  const result = resolveIiflStatementOwnership(
    [
      { name: "SPEC OPPORT Series9", entityName: "Cellular Family Trust", currentValue: 100 },
      { name: "SPEC OPPORT Series9", entityName: "Ashok Hiremath", currentValue: 200 },
      { name: "Wealth-Bank", entityName: "Cellular Family Trust", currentValue: 300 },
      { name: "Wealth-Bank", entityName: "Ashok Hiremath", currentValue: 400 },
    ],
    entities,
    "tenant-a",
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.rows.length, 4);
    assert.deepEqual(result.rows.map(({ name, entityName }) => [name, entityName]), [
      ["SPEC OPPORT Series9", "Cellular Family Trust"],
      ["SPEC OPPORT Series9", "Ashok Hiremath"],
      ["Wealth-Bank", "Cellular Family Trust"],
      ["Wealth-Bank", "Ashok Hiremath"],
    ]);
  }
});

test("unknown IIFL owners are rejected without aliases or fuzzy matching", () => {
  const result = resolveIiflStatementOwnership(
    [{ entityName: "Cellular Trust" }],
    entities,
    "tenant-a",
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.kind, "unknown");
    assert.equal(result.rowIndex, 0);
    assert.match(result.message, /choose a known entity/i);
  }
});

test("ambiguous exact IIFL owner names are rejected", () => {
  const result = resolveIiflStatementOwnership(
    [{ entityName: "Duplicate Owner" }],
    [
      { id: "duplicate-1", name: "Duplicate Owner", tenantId: "tenant-a" },
      { id: "duplicate-2", name: " duplicate   owner ", tenantId: "tenant-a" },
    ],
    "tenant-a",
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.kind, "ambiguous");
});

test("IIFL owner lookup is scoped to the active tenant and blank remains explicitly unassigned", () => {
  const result = resolveIiflStatementOwnership(
    [
      { entityName: "Other Tenant Owner" },
      { entityName: "   " },
    ],
    entities,
    "tenant-a",
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.kind, "unknown");

  const blankResult = resolveIiflStatementOwnership(
    [{ name: "Unassigned legacy ledger", entityName: "   " }],
    entities,
    "tenant-a",
  );
  assert.equal(blankResult.ok, true);
  if (blankResult.ok) assert.equal(blankResult.rows[0].entityName, null);
});

test("IIFL import orchestrator rejects aggregate/detail overlap before any write or delete", async () => {
  const cases = [
    {
      label: "statement detail against existing summary",
      existing: [{ notes: "Group total: Equities" }],
      incoming: [{ name: "SPEC OPPORT Series9", entityName: "Cellular Family Trust", notes: null, source: "IIFL Statement" }],
    },
    {
      label: "generic CSV detail against existing summary",
      existing: [{ notes: "Group total: Equities" }],
      incoming: [{ name: "Wealth-Bank", entityName: "Cellular Family Trust", notes: null, source: "CSV Import" }],
    },
    {
      label: "summary import after existing details",
      existing: [{ notes: null }],
      incoming: [{ name: "Group total Equities", entityName: "Cellular Family Trust", notes: "Group total: Equities", source: "CSV Import" }],
    },
    {
      label: "summary and detail in one batch",
      existing: [],
      incoming: [
        { name: "Group total Equities", entityName: "Cellular Family Trust", notes: "Group total: Equities", source: "arbitrary" },
        { name: "SPEC OPPORT Series9", entityName: "Cellular Family Trust", notes: null, source: "arbitrary" },
      ],
    },
  ];

  for (const scenario of cases) {
    let writes = 0;
    let deletes = 0;
    const storageSpy = {
      getEntities: async () => entities,
      getExistingRows: async () => scenario.existing,
      create: async (row: unknown) => {
        writes++;
        return row;
      },
      delete: async () => { deletes++; },
    };
    const result = await orchestrateIiflImport(
      scenario.incoming,
      "tenant-a",
      storageSpy,
      async (rows) => {
        await storageSpy.delete();
        return Promise.all(rows.map(storageSpy.create));
      },
    );

    assert.equal(result.ok, false, scenario.label);
    if (!result.ok) {
      assert.equal(result.status, 409, scenario.label);
      assert.match(result.message, /review or remove the Group total summary/i);
    }
    assert.equal(writes, 0, `${scenario.label}: must not create partial rows`);
    assert.equal(deletes, 0, `${scenario.label}: must not delete summary evidence`);
  }
});

test("IIFL import orchestrator allows ordinary detailed rows across owners when no summary exists", async () => {
  let writes = 0;
  const result = await orchestrateIiflImport(
    [
      { name: "SPEC OPPORT Series9", entityName: "Cellular Family Trust", notes: null },
      { name: "SPEC OPPORT Series9", entityName: "Ashok Hiremath", notes: null },
      { name: "Wealth-Bank", entityName: "Cellular Family Trust", notes: null },
    ],
    "tenant-a",
    {
      getEntities: async () => entities,
      getExistingRows: async () => [],
    },
    async (rows) => {
      writes += rows.length;
      return [...rows];
    },
  );

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.created.length, 3);
  assert.equal(writes, 3);
});

test("IIFL route validates against tenant entities before writing and does not collapse holdings", () => {
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const statementStart = routes.indexOf('app.post("/api/iifl-investments/statement"');
  const statementEnd = routes.indexOf("\n  });", statementStart);
  const statementRoute = routes.slice(statementStart, statementEnd);

  assert.notEqual(statementStart, -1);
  assert.match(statementRoute, /resolveIiflStatementOwnership\(rows, await storage\.getEntities\(undefined, tenantId\), tenantId\)/);
  assert.match(statementRoute, /updateIiflStatementValues\(tx, tenantId, userId, reviewed\.data\)/);
  assert.doesNotMatch(statementRoute, /storage\.createEquityLineHolding\(/);
  assert.ok(statementRoute.indexOf("resolveIiflStatementOwnership(") < statementRoute.indexOf("updateIiflStatementValues("));
  assert.doesNotMatch(statementRoute, /\.find\(/);
});

test("generic detailed imports skip auto-deletion only for IIFL and retain other bucket behavior", () => {
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const importStart = routes.indexOf('app.post(`${prefix}/import`');
  const importEnd = routes.indexOf("\n  });", importStart);
  const genericImportRoute = routes.slice(importStart, importEnd);

  assert.notEqual(importStart, -1);
  assert.match(genericImportRoute, /if \(bucket === "IIFL"\)/);
  assert.match(genericImportRoute, /if \(importingDetail\)/);
  assert.match(genericImportRoute, /storage\.deleteEquityLineHolding\(h\.id\)/);
  assert.match(genericImportRoute, /orchestrateIiflImport\(/);
  assert.match(genericImportRoute, /if \(bucket === "IIFL"\)/);
  assert.match(genericImportRoute, /result\.status/);
  const preflight = genericImportRoute.indexOf("orchestrateIiflImport(");
  const iiflBranchStart = genericImportRoute.indexOf('if (bucket === "IIFL")');
  const legacyDeletionStart = genericImportRoute.indexOf("if (importingDetail)");
  const existingDeletion = genericImportRoute.indexOf("storage.deleteEquityLineHolding(h.id)");
  const firstCreate = genericImportRoute.indexOf("storage.createEquityLineHolding(");
  assert.ok(preflight >= 0 && preflight < existingDeletion);
  assert.ok(preflight < firstCreate);
  assert.ok(iiflBranchStart >= 0 && iiflBranchStart < legacyDeletionStart);
  assert.ok(legacyDeletionStart < existingDeletion);
  assert.doesNotMatch(genericImportRoute.slice(iiflBranchStart, legacyDeletionStart), /storage\.deleteEquityLineHolding/);
  assert.match(routes, /registerEquityBucketRoutes\(app, "\/api\/iifl-investments", "IIFL"\)/);
  assert.match(routes, /registerEquityBucketRoutes\(app, "\/api\/promoter-investments", "PROMOTER"\)/);
});

test("IIFL extraction instructions require row-local ownership evidence and retain cash rows", () => {
  const parser = readFileSync(new URL("./screenshot-parser.ts", import.meta.url), "utf8");
  const promptStart = parser.indexOf("const IIFL_STATEMENT_PROMPT = `");
  const promptEnd = parser.indexOf("`;", promptStart);
  const prompt = parser.slice(promptStart, promptEnd);

  assert.match(prompt, /individual row or the nearest account\/entity section/i);
  assert.match(prompt, /Never use a family report title, advisor/i);
  assert.match(prompt, /If the row's owner cannot be established.*use null; do not guess/i);
  assert.match(prompt, /cash, and cash-equivalent account-balance row/i);
  assert.match(prompt, /do not summarise, combine, deduplicate/i);
});