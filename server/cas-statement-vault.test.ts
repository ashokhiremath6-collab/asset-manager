import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  casStatementDateToIso,
  isSafePdf,
  safeCasFileName,
} from "./cas-statement-vault";

test("CAS vault accepts only complete PDFs and normalizes statement dates", () => {
  assert.equal(isSafePdf(Buffer.from("%PDF-1.7\nbody\n%%EOF\n")), true);
  assert.equal(isSafePdf(Buffer.from("x%PDF-1.7\n%%EOF")), false);
  assert.equal(isSafePdf(Buffer.from("%PDF-1.7\nno trailer")), false);
  assert.equal(casStatementDateToIso("04-Aug-2026"), "2026-08-04");
  assert.equal(casStatementDateToIso("2026-02-30"), null);
  assert.equal(casStatementDateToIso("08/04/2026"), null);
  assert.equal(safeCasFileName("../../statement\r\n.pdf"), "statement__.pdf");
});

test("CAS vault keeps reconciliation source PDFs virtual rather than duplicating them", () => {
  const schema = readFileSync("shared/schema.ts", "utf8");
  const routes = readFileSync("server/routes.ts", "utf8");
  const rls = readFileSync("scripts/applyRlsPolicies.ts", "utf8");

  assert.match(schema, /pgTable\("cas_statement_documents"[\s\S]*entityId: varchar\("entity_id"\)\.references/);
  assert.match(schema, /pgTable\("cas_statement_filings"[\s\S]*reconciliationRunId/);
  assert.match(routes, /app\.get\("\/api\/cas\/statements"/);
  assert.match(routes, /id: `mf:\$\{row\.runId\}`/);
  assert.match(routes, /hasFile: !!row\.fileName \|\| !!matchingArchive/);
  assert.match(routes, /app\.get\("\/api\/cas\/statements\/:id\/file"/);
  assert.match(routes, /mfReconciliationDocuments\.fileData/);
  assert.match(routes, /eq\(mfReconciliationRuns\.sourceFileHash, fileSha256\)/);
  assert.match(routes, /onConflictDoNothing\(\)/);
  assert.match(rls, /\["cas_statement_documents", "cas_statement_filings"\]/);
  assert.match(rls, /CREATE POLICY \$\{table\}_select_policy/);
  assert.match(rls, /enforce_cas_statement_filing_consistency/);
});