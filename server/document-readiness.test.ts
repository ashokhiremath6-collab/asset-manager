import assert from "node:assert/strict";
import test from "node:test";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { insurancePolicyDocuments, realEstateDocuments, realEstateSellers } from "@shared/schema";
import {
  DOCUMENT_READINESS_SQL, DOCUMENT_TABLES, documentReadiness,
  ensurePropertyDocumentAccess, PropertyDocumentAccessError, type DocumentCatalogRow,
} from "./document-readiness";

function catalog(): DocumentCatalogRow[] {
  const predicate = "(tenant_id = NULLIF(current_setting('app.active_tenant_id'::text, true), ''::text))";
  return DOCUMENT_TABLES.flatMap(table => ["r", "a", "w", "d"].map(command => ({
    table, command, enabled: true, forced: true, consistency: true, runtimeSafe: true,
    permissive: true, publicRole: true,
    using: command === "a" ? null : predicate,
    check: ["a", "w"].includes(command) ? predicate : null,
  })));
}

test("schema synchronization source retains all document tenant predicates", () => {
  for (const table of [insurancePolicyDocuments, realEstateDocuments, realEstateSellers]) {
    const config = getTableConfig(table);
    assert.equal(config.enableRLS, true);
    assert.equal(config.policies.length, 4);
    for (const policy of config.policies) {
      const predicate = policy.for === "insert" ? policy.withCheck : policy.using;
      assert.ok(predicate);
      const query = new PgDialect().sqlToQuery(predicate!);
      assert.match(query.sql, /tenant_id = NULLIF\(current_setting\('app.active_tenant_id', true\), ''\)/);
      if (policy.for === "update") assert.ok(policy.withCheck);
    }
  }
});

test("document release audit accepts only complete tenant-scoped protections", () => {
  assert.equal(documentReadiness(catalog()).ready, true);
  assert.equal(documentReadiness([]).ready, false);
  for (const table of DOCUMENT_TABLES) {
    assert.equal(documentReadiness(catalog().filter(row => row.table !== table)).ready, false);
    for (const value of [null, "true", "false", "tenant_id = 'another-workspace'"]) {
      const rows = catalog();
      rows.find(row => row.table === table && row.command === "r")!.using = value;
      assert.equal(documentReadiness(rows).ready, false);
    }
    const rows = catalog();
    rows.find(row => row.table === table && row.command === "w")!.check = null;
    assert.equal(documentReadiness(rows).ready, false);
    assert.equal(documentReadiness([...catalog(), catalog().find(row => row.table === table)!]).ready, false);
  }
});

test("property readiness requires FORCE RLS and an enabled consistency trigger", () => {
  for (const table of ["real_estate_documents", "real_estate_sellers"]) {
    for (const field of ["enabled", "forced", "consistency", "runtimeSafe"] as const) {
      const rows = catalog().map(row => row.table === table ? { ...row, [field]: false } : row);
      assert.equal(documentReadiness(rows).ready, false);
    }
  }
});

test("vault guard fails closed and never runs repair SQL", async () => {
  let calls = 0;
  await ensurePropertyDocumentAccess({ execute: async () => {
    calls++; return { rows: catalog() };
  }} as any);
  assert.equal(calls, 1);
  await assert.rejects(ensurePropertyDocumentAccess({
    execute: async () => ({ rows: [] }),
  } as any), (error: unknown) => error instanceof PropertyDocumentAccessError &&
    error.code === "PROPERTY_DOCUMENT_ACCESS_UNAVAILABLE" && error.status === 503);
  assert.doesNotMatch(DOCUMENT_READINESS_SQL.replace(/'(?:''|[^'])*'/g, "''"), /\b(?:ALTER|INSERT|UPDATE|DELETE|CREATE|DROP|GRANT)\b/i);
  assert.match(DOCUMENT_READINESS_SQL, /t\.tgenabled IN \('O','A'\)/);
  assert.match(DOCUMENT_READINESS_SQL, /t\.tgtype=23/);
});

test("property availability does not depend on unrelated insurance policy readiness", async () => {
  const rows = catalog().filter(row => row.table !== "insurance_policy_documents");
  assert.equal(documentReadiness(rows).ready, false);
  await ensurePropertyDocumentAccess({ execute: async () => ({ rows }) } as any);
});
