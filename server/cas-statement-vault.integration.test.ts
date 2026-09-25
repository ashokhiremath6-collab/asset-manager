// Requires the normal db:push + db:rls test database setup.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import express from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  casStatementDocuments,
  casStatementFilings,
  entities,
  equityHoldings,
  mfReconciliationDocuments,
  mfReconciliationRuns,
  portfolios,
  snapshots,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { withTenantDbContext } from "./tenantContext";
import { cacheCasSession, computeFileHash } from "./mf-reconciliation-routes";

const TAG = `cas-vault-api-${process.pid}-${Date.now()}`;
const TEST_ROLE = `cas_vault_test_${process.pid}_${Date.now()}`.replace(/[^A-Za-z0-9_]/g, "_");
function validPdf(label: string): Buffer {
  const header = "%PDF-1.4\n";
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Contents 4 0 R >>\nendobj\n`,
    `4 0 obj\n<< /Length ${label.length} >>\nstream\n${label}\nendstream\nendobj\n`,
  ];
  let offset = Buffer.byteLength(header);
  const offsets = objects.map(object => {
    const current = offset; offset += Buffer.byteLength(object); return current;
  });
  const xrefOffset = offset;
  const xref = `xref\n0 5\n0000000000 65535 f \n${offsets.map(value => `${String(value).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + objects.join("") + xref);
}
const archivePdf = validPdf("archive-private-bytes");
const legacyPdf = validPdf("legacy-reconciliation-private-bytes");
let server: Server | undefined;
let baseUrl = "";
let userA = "", userB = "", viewerA = "";
let tenantA = "", tenantB = "", entityA = "", entityB = "";
let holdingId = "";

type TestUser = "a" | "b" | "viewer";

async function api(
  path: string,
  options: { user?: TestUser; method?: string; json?: unknown; form?: FormData; raw?: boolean } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers: {
      "x-test-user": options.user || "a",
      ...(options.json === undefined ? {} : { "content-type": "application/json" }),
    },
    body: options.form || (options.json === undefined ? undefined : JSON.stringify(options.json)),
  });
  if (options.raw) {
    return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
  }
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

function statementForm(pdf: Buffer, fileName: string, entityId: string | null, statementDate: string) {
  const form = new FormData();
  form.append("file", new Blob([pdf], { type: "application/pdf" }), fileName);
  if (entityId) form.append("entityId", entityId);
  form.append("statementDate", statementDate);
  return form;
}

before(async () => {
  const rls: any = await db.execute(sql`
    SELECT relname, relrowsecurity, relforcerowsecurity
    FROM pg_class
    WHERE oid IN ('cas_statement_documents'::regclass, 'cas_statement_filings'::regclass)
  `);
  assert.equal(rls.rows?.length, 2, "CAS vault schema is missing; run db:push");
  assert.equal(rls.rows.every((row: any) => row.relrowsecurity && row.relforcerowsecurity), true,
    "CAS vault RLS is not enabled and forced; run db:rls");

  const createdUsers = await db.insert(users).values([
    { username: `${TAG}-a`, password: "test-only" },
    { username: `${TAG}-b`, password: "test-only" },
    { username: `${TAG}-viewer`, password: "test-only" },
  ]).returning();
  [userA, userB, viewerA] = createdUsers.map(row => row.id);
  const createdTenants = await db.insert(tenants).values([
    { name: `${TAG}-a`, slug: `${TAG}-a` },
    { name: `${TAG}-b`, slug: `${TAG}-b` },
  ]).returning();
  [tenantA, tenantB] = createdTenants.map(row => row.id);
  await db.insert(tenantMembers).values([
    { tenantId: tenantA, userId: userA, role: "owner", status: "active" },
    { tenantId: tenantA, userId: viewerA, role: "viewer", status: "active" },
    { tenantId: tenantB, userId: userB, role: "owner", status: "active" },
  ]);
  const createdEntities = await db.insert(entities).values([
    { tenantId: tenantA, userId: userA, name: `${TAG}-entity-a`, panNumber: "TESTPAN1234" },
    { tenantId: tenantB, userId: userB, name: `${TAG}-entity-b` },
  ]).returning();
  [entityA, entityB] = createdEntities.map(row => row.id);

  const [portfolio] = await db.insert(portfolios).values({
    tenantId: tenantA, userId: userA, entityId: entityA,
    name: `${TAG}-unchanged`, type: "MUTUAL_FUND", currency: "INR",
  }).returning();
  const [snapshot] = await db.insert(snapshots).values({
    portfolioId: portfolio.id, asOfDate: "2026-01-01", totalValue: 123,
  }).returning();
  const [holding] = await db.insert(equityHoldings).values({
    snapshotId: snapshot.id, entityId: entityA, companyName: `${TAG}-holding`,
    currency: "INR", quantity: 1, currentValue: 123,
  }).returning();
  holdingId = holding.id;

  await db.execute(sql.raw(`CREATE ROLE ${TEST_ROLE} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS`));
  await db.execute(sql.raw(`GRANT ${TEST_ROLE} TO CURRENT_USER`));
  await db.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${TEST_ROLE}`));
  await db.execute(sql.raw(`GRANT SELECT, INSERT ON cas_statement_documents, cas_statement_filings TO ${TEST_ROLE}`));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const selected = req.header("x-test-user") || "a";
    const fixture = selected === "b"
      ? { id: userB, username: `${TAG}-b`, password: "test-only" }
      : selected === "viewer"
        ? { id: viewerA, username: `${TAG}-viewer`, password: "test-only" }
        : { id: userA, username: `${TAG}-a`, password: "test-only" };
    req.user = fixture;
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) =>
      server!.close(error => error ? reject(error) : resolve()));
  }
  try {
    if (tenantA) {
      await db.delete(casStatementFilings).where(eq(casStatementFilings.tenantId, tenantA));
      await db.delete(casStatementDocuments).where(eq(casStatementDocuments.tenantId, tenantA));
      await db.delete(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.tenantId, tenantA));
      await db.delete(mfReconciliationRuns).where(eq(mfReconciliationRuns.tenantId, tenantA));
    }
    for (const tenantId of [tenantA, tenantB].filter(Boolean)) {
      const tenantPortfolios = await db.select({ id: portfolios.id }).from(portfolios)
        .where(eq(portfolios.tenantId, tenantId));
      const portfolioIds = tenantPortfolios.map(row => row.id);
      const tenantSnapshots = portfolioIds.length
        ? await db.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, portfolioIds))
        : [];
      const snapshotIds = tenantSnapshots.map(row => row.id);
      if (snapshotIds.length) await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
      if (snapshotIds.length) await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
      if (portfolioIds.length) await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
      await db.delete(entities).where(eq(entities.tenantId, tenantId));
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    for (const userId of [userA, userB, viewerA].filter(Boolean)) {
      await db.delete(users).where(eq(users.id, userId));
    }
  } finally {
    await db.execute(sql.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${TEST_ROLE}') THEN
          EXECUTE 'DROP OWNED BY ${TEST_ROLE}';
          EXECUTE 'DROP ROLE ${TEST_ROLE}';
        END IF;
      END
      $$
    `));
  }
});

test("private CAS archive persists, lists, downloads, files, deduplicates, and leaves holdings unchanged", async () => {
  const missingSession = await api("/api/cas/import", {
    method: "POST",
    json: { importMutualFunds: [{ schemeName: "Must not import", currentValue: 1 }] },
  });
  assert.equal(missingSession.status, 400);
  assert.match(missingSession.body.message, /parse session/i);

  const holdingBefore = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  const viewerWrite = await api("/api/cas/statements", {
    user: "viewer", method: "POST",
    form: statementForm(archivePdf, "viewer.pdf", entityA, "2026-02-01"),
  });
  assert.equal(viewerWrite.status, 403);

  const archived = await api("/api/cas/statements", {
    method: "POST", form: statementForm(archivePdf, "../private-cas.pdf", entityA, "2026-02-01"),
  });
  assert.equal(archived.status, 201, JSON.stringify(archived.body));
  assert.equal(archived.body.entityId, entityA);
  assert.equal(archived.body.hasFile, true);
  const id = archived.body.id as string;

  const persisted = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementDocuments).where(eq(casStatementDocuments.id, id)));
  assert.equal(persisted.length, 1);
  assert.deepEqual(persisted[0].fileData, archivePdf);

  const listed = await api("/api/cas/statements");
  assert.equal(listed.status, 200);
  assert.equal(listed.body.statements.some((row: any) =>
    row.id === id && row.entityName === `${TAG}-entity-a` && row.hasFile === true), true);

  const downloaded = await api(`/api/cas/statements/${id}/file`, { raw: true });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(downloaded.bytes, archivePdf);
  assert.match(downloaded.headers.get("content-disposition") || "", /^inline/);
  const attachment = await api(`/api/cas/statements/${id}/file?download=1`, { raw: true });
  assert.match(attachment.headers.get("content-disposition") || "", /^attachment/);

  const patched = await api(`/api/cas/statements/${id}`, {
    method: "PATCH", json: { entityId: null, statementDate: "2026-02-02" },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.entityId, null);
  assert.equal(patched.body.statementDate, "2026-02-02");

  const duplicate = await api("/api/cas/statements", {
    method: "POST", form: statementForm(archivePdf, "duplicate.pdf", entityA, "2026-02-03"),
  });
  assert.equal(duplicate.status, 409);

  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId)),
    holdingBefore,
  );
  assert.equal((await api("/api/cas/statements", { user: "b" })).body.statements.length, 0);
  assert.equal((await api(`/api/cas/statements/${id}/file`, { user: "b", raw: true })).status, 404);
  assert.equal((await api(`/api/cas/statements/${id}`, {
    user: "b", method: "PATCH", json: { entityId: entityB, statementDate: "2026-02-04" },
  })).status, 404);
});

test("parse archives original bytes before password failure, idempotently and without changing holdings", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cas-parse-retention-"));
  try {
    const plain = path.join(dir, "plain.pdf"), encrypted = path.join(dir, "encrypted.pdf");
    writeFileSync(plain, validPdf("parse-retention"));
    assert.equal(spawnSync("qpdf", ["--encrypt", "unknown-fixture-password", "unknown-fixture-password", "256", "--", plain, encrypted]).status, 0);
    const bytes = readFileSync(encrypted);
    for (let i = 0; i < 2; i++) {
      const result = await api("/api/cas/parse", { method: "POST",
        form: statementForm(bytes, "retained-before-parse.pdf", entityA, "2026-09-04") });
      assert.equal(result.status, 400);
      assert.equal(result.headers.get("X-CAS-Source-Retained"), "true");
    }
    const saved = await db.select().from(casStatementDocuments).where(and(
      eq(casStatementDocuments.tenantId, tenantA),
      eq(casStatementDocuments.fileSha256, computeFileHash(bytes)),
    ));
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].fileData, bytes);
    assert.equal(saved[0].statementDate, "2026-09-04");
    assert.equal(saved[0].entityId, entityA);
    const file = await api(`/api/cas/statements/${saved[0].id}/file`, { raw: true });
    assert.equal(file.status, 200);
    assert.deepEqual(file.bytes, bytes);
    assert.equal((await api(`/api/cas/statements/${saved[0].id}/file`, { user: "b" })).status, 404);
    const viewer = await api("/api/cas/parse", { user: "viewer", method: "POST",
      form: statementForm(bytes, "denied.pdf", entityA, "2026-09-04") });
    assert.equal(viewer.status, 403);
    const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
    assert.equal(holding.currentValue, 123);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an encrypted original with no reproducible legacy hash is archived without guessed linkage", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cas-vault-encrypted-test-"));
  try {
    const plainPath = path.join(dir, "plain.pdf");
    const encryptedPath = path.join(dir, "encrypted.pdf");
    writeFileSync(plainPath, validPdf("encrypted-source-evidence"));
    const encrypted = spawnSync("qpdf", [
      "--encrypt", "TESTPAN1234", "TESTPAN1234", "256", "--",
      plainPath, encryptedPath,
    ], { stdio: "ignore" });
    assert.equal(encrypted.status, 0);
    const originalEncryptedBytes = readFileSync(encryptedPath);
    // Historical qpdf decrypt output is not a stable identity for the original
    // encrypted container. Represent an old, non-reproducible parsed hash and
    // prove the vault does not guess a linkage from filename/date/PAN.
    const legacyHash = computeFileHash(Buffer.from("historical-decrypted-output-that-cannot-be-reproduced"));
    const runId = await withTenantDbContext(userA, tenantA, async tx => {
      const [run] = await tx.insert(mfReconciliationRuns).values({
        tenantId: tenantA, createdByUserId: userA, sessionId: `${TAG}-encrypted-legacy`,
        sourceFileName: "encrypted-legacy.pdf", sourceFileHash: legacyHash,
        sourceAsOfDate: "05-May-2026", totalSourceRows: 1, status: "PENDING",
      }).returning({ id: mfReconciliationRuns.id });
      return run.id;
    });
    const restored = await api("/api/cas/statements", {
      method: "POST",
      form: statementForm(originalEncryptedBytes, "encrypted-original.pdf", entityA, "2026-05-05"),
    });
    assert.equal(restored.status, 201);
    assert.equal(String(restored.body.id).startsWith("mf:"), false);
    const reconciliationDocuments = await withTenantDbContext(userA, tenantA, tx =>
      tx.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, runId)));
    assert.equal(reconciliationDocuments.length, 0, "legacy run remains honestly missing its source");
    const [archive] = await withTenantDbContext(userA, tenantA, tx =>
      tx.select().from(casStatementDocuments).where(eq(casStatementDocuments.id, restored.body.id)));
    assert.deepEqual(archive.fileData, originalEncryptedBytes,
      "vault must retain the exact encrypted upload, not qpdf's decrypted parsing copy");
    const listed = (await api("/api/cas/statements")).body.statements;
    assert.equal(listed.find((row: any) => row.id === `mf:${runId}`).hasFile, false);
    assert.equal(listed.find((row: any) => row.id === restored.body.id).hasFile, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("archive-first reconciliation exposes one run-owned vault row and reuses archive bytes", async () => {
  const source = validPdf("archive-first-reconciliation");
  const archived = await api("/api/cas/statements", {
    method: "POST", form: statementForm(source, "archive-first.pdf", entityA, "2026-07-07"),
  });
  assert.equal(archived.status, 201);
  const sessionId = cacheCasSession(
    tenantA, userA,
    {
      statementDate: "07-Jul-2026", holderName: "Fixture", panNumber: null,
      dpAccounts: [], dematMutualFunds: [], fixedIncomeHoldings: [],
      mutualFunds: { folios: [], totalValue: 0 }, errors: [],
    } as any,
    computeFileHash(source), "archive-first.pdf", "application/pdf", source,
  );
  const started = await api("/api/mf-reconciliations/start", {
    method: "POST", json: { sessionId, assignments: [] },
  });
  assert.equal(started.status, 200);
  const runId = started.body.run.id as string;
  const immutableCopies = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, runId)));
  assert.equal(immutableCopies.length, 0, "existing tenant-hash archive prevents a second byte record");

  const statements = (await api("/api/cas/statements")).body.statements;
  assert.equal(statements.some((row: any) => row.id === archived.body.id), false);
  const unified = statements.find((row: any) => row.id === `mf:${runId}`);
  assert.ok(unified);
  assert.equal(unified.hasFile, true);
  assert.equal(unified.entityId, entityA);
  assert.equal(unified.statementDate, "2026-07-07");
  assert.deepEqual((await api(`/api/cas/statements/mf:${runId}/file`, { raw: true })).bytes, source);
  const reconciliationList = await api("/api/mf-reconciliations");
  assert.ok(reconciliationList.body.runs.find((run: any) => run.id === runId).sourceDocument);
  const reconciliationDetail = await api(`/api/mf-reconciliations/${runId}`);
  assert.ok(reconciliationDetail.body.sourceDocument);
  assert.deepEqual((await api(`/api/mf-reconciliations/${runId}/document`, { raw: true })).bytes, source);

  const repeatedVaultUpload = await api("/api/cas/statements", {
    method: "POST", form: statementForm(source, "same-source.pdf", entityA, "2026-07-07"),
  });
  assert.equal(repeatedVaultUpload.status, 409);
  const repeatedReconciliation = await api("/api/mf-reconciliations/start", {
    method: "POST", json: { sessionId, assignments: [] },
  });
  assert.equal(repeatedReconciliation.status, 409);
  assert.equal(repeatedReconciliation.body.sourceDocumentRestored, true);
  const importFund = {
    isin: "INF000000001", schemeName: "Archive reuse fixture", folioNo: "FIXTURE-1",
    units: 1, avgCost: 1, totalCost: 1, currentNav: 1, currentValue: 1,
    unrealisedGain: 0, annualisedReturn: null,
  };
  const importSessionId = cacheCasSession(tenantA, userA, {
    statementDate: "07-Jul-2026", holderName: "Fixture", panNumber: null,
    dpAccounts: [], dematMutualFunds: [], fixedIncomeHoldings: [], insurancePolicies: [],
    mutualFunds: { folios: [importFund], totalValue: 1 }, errors: [], portfolioValue: 1,
  }, computeFileHash(source), "archive-first.pdf", "application/pdf", source);
  const normalImport = await api("/api/cas/import", {
    method: "POST",
    json: {
      reconciliationSessionId: importSessionId,
      asOfDate: "2026-07-07",
      importMutualFunds: [{ ...importFund, isDebtFund: false }],
    },
  });
  assert.equal(normalImport.status, 200);
  assert.equal((await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementDocuments).where(eq(casStatementDocuments.fileSha256, computeFileHash(source))))).length, 1);
  assert.equal((await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, runId)))).length, 0);
});

test("CAS HTTP confirmation rejects changed selected fund, bond or policy before writing", async () => {
  const original = validPdf("synthetic-cas-selection");
  const fund = {
    isin: "INF000000001", schemeName: "Synthetic Fund", folioNo: "TEST-1",
    units: 10, avgCost: 10, totalCost: 100, currentNav: 12, currentValue: 120,
    unrealisedGain: 20, annualisedReturn: null,
  };
  const sessionId = cacheCasSession(tenantA, userA, {
    statementDate: "07-Jul-2026", holderName: "TEST OWNER", panNumber: null,
    dpAccounts: [], dematMutualFunds: [], errors: [], portfolioValue: 120,
    mutualFunds: { folios: [fund], totalValue: 120 },
    fixedIncomeHoldings: [], insurancePolicies: [],
  }, computeFileHash(original), "synthetic-cas.pdf", "application/pdf", original);
  const before = await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantA));
  const unchanged = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  const forged = await api("/api/cas/import", {
    method: "POST",
    json: {
      reconciliationSessionId: sessionId, entityId: entityA, asOfDate: "2026-07-07",
      dpAccounts: [], importMutualFunds: [{ ...fund, currentValue: 12000 }],
      importFixedIncome: [], importInsurance: [],
    },
  });
  assert.equal(forged.status, 422);
  assert.match(forged.body.message, /differs from the parsed statement/);
  assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId)), unchanged);
  assert.deepEqual(await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantA)), before);
});

test("an archived original also attaches to a legacy run matched by the exact parsed hash", async () => {
  const source = validPdf("archived-original-legacy-run");
  const legacyHash = computeFileHash(Buffer.from("legacy-parsed-fixture"));
  const [run] = await db.insert(mfReconciliationRuns).values({
    tenantId: tenantA, createdByUserId: userA, sessionId: `${TAG}-legacy-archive`,
    sourceFileHash: legacyHash, sourceFileName: "legacy.pdf", totalSourceRows: 0,
  }).returning();
  await api("/api/cas/statements", { method: "POST",
    form: statementForm(source, "legacy-original.pdf", entityA, "2026-09-04") });
  const sessionId = cacheCasSession(tenantA, userA, {
    statementDate: "04-Sep-2026", holderName: "Fixture", panNumber: null,
    dpAccounts: [], dematMutualFunds: [], fixedIncomeHoldings: [],
    mutualFunds: { folios: [], totalValue: 0 }, errors: [],
  } as any, computeFileHash(source), "legacy-original.pdf", "application/pdf", source, legacyHash);
  const result = await api("/api/mf-reconciliations/start", { method: "POST", json: { sessionId, assignments: [] } });
  assert.equal(result.status, 409);
  assert.equal(result.body.sourceDocumentRestored, true);
  const [document] = await db.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, run.id));
  assert.deepEqual(document.fileData, source);
});

test("a holdings conflict leaves pre-archived CAS evidence as ARCHIVED_ONLY", async () => {
  const conflictPdf = validPdf("prearchive-before-holdings-conflict");
  const sourceAccount = {
    depository: "NSDL", dpName: "Fixture DP", dpId: "IN301234", clientId: "00123456",
    classification: "DIRECT", totalValue: 10,
    holdings: [{ companyName: "Fixture Co", isin: "INE000000001", quantity: 1, currentValue: 10, marketPrice: 10 }],
  };
  const sessionId = cacheCasSession(
    tenantA, userA,
    {
      statementDate: "06-Jun-2026", holderName: "Fixture", panNumber: null,
      dpAccounts: [sourceAccount], dematMutualFunds: [], fixedIncomeHoldings: [],
      mutualFunds: { folios: [], totalValue: 0 }, errors: [],
    } as any,
    computeFileHash(conflictPdf), "prearchive-conflict.pdf", "application/pdf", conflictPdf,
  );
  const [portfolio] = await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantA)).limit(1);
  await db.update(portfolios).set({
    custodySource: "NSDL_CDSL_CAS", custodyDepository: "NSDL",
    custodyDpId: "IN309999", custodyClientId: "00999999",
  }).where(eq(portfolios.id, portfolio.id));
  const failed = await api("/api/cas/import", {
    method: "POST",
    json: {
      reconciliationSessionId: sessionId,
      asOfDate: "2026-06-06",
      dpAccounts: [{ ...sourceAccount, portfolioId: portfolio.id }],
    },
  });
  assert.equal(failed.status, 409);
  const [archived] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementDocuments).where(and(
      eq(casStatementDocuments.tenantId, tenantA),
      eq(casStatementDocuments.fileSha256, computeFileHash(conflictPdf)),
    )));
  assert.ok(archived);
  assert.equal(archived.importStatus, "ARCHIVED_ONLY");
  assert.deepEqual(archived.fileData, conflictPdf);
});

test("an exact hash restores a missing immutable reconciliation PDF and filing overlay", async () => {
  const runId = await withTenantDbContext(userA, tenantA, async tx => {
    const [run] = await tx.insert(mfReconciliationRuns).values({
      tenantId: tenantA, createdByUserId: userA, sessionId: `${TAG}-legacy-session`,
      sourceFileName: "legacy-cas.pdf", sourceFileHash: computeFileHash(legacyPdf),
      sourceAsOfDate: "03-Mar-2026", totalSourceRows: 1, status: "PENDING",
    }).returning({ id: mfReconciliationRuns.id });
    return run.id;
  });
  const before = await api("/api/cas/statements");
  const missing = before.body.statements.find((row: any) => row.id === `mf:${runId}`);
  assert.ok(missing);
  assert.equal(missing.hasFile, false);

  const restored = await api("/api/cas/statements", {
    method: "POST", form: statementForm(legacyPdf, "restored.pdf", entityA, "2026-03-03"),
  });
  assert.equal(restored.status, 201);
  assert.equal(restored.body.id, `mf:${runId}`);
  const [document] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, runId)));
  assert.deepEqual(document.fileData, legacyPdf);
  assert.equal((await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementDocuments).where(eq(casStatementDocuments.fileSha256, computeFileHash(legacyPdf))))).length, 0,
  "restored immutable evidence is not copied into direct archives");

  const filed = await api(`/api/cas/statements/mf:${runId}`, {
    method: "PATCH", json: { entityId: null, statementDate: "2026-03-04" },
  });
  assert.equal(filed.status, 200);
  const [overlay] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementFilings).where(eq(casStatementFilings.reconciliationRunId, runId)));
  assert.equal(overlay.entityId, null);
  assert.equal(overlay.statementDate, "2026-03-04");
  assert.deepEqual((await api(`/api/cas/statements/mf:${runId}/file`, { raw: true })).bytes, legacyPdf);
});

test("vault deletion is tenant-scoped, hides downloads, retains evidence and permits re-upload", async () => {
  const pdf = validPdf("removable-evidence");
  const form = () => statementForm(pdf, "removable.pdf", entityA, "2026-09-01");
  const uploaded = await api("/api/cas/statements", { method: "POST", form: form() });
  assert.equal(uploaded.status, 201);
  const id = uploaded.body.id;
  const holdingBefore = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal((await api(`/api/cas/statements/${id}`, { user: "viewer", method: "DELETE" })).status, 403);
  assert.equal((await api(`/api/cas/statements/${id}`, { user: "b", method: "DELETE" })).status, 404);
  assert.equal((await api(`/api/cas/statements/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await api("/api/cas/statements")).body.statements.some((s: any) => s.id === id), false);
  assert.equal((await api(`/api/cas/statements/${id}/file`, { raw: true })).status, 404);
  assert.equal((await api(`/api/cas/statements/${id}`, { method: "PATCH",
    json: { entityId: entityA, statementDate: "2026-09-02" } })).status, 404);
  const [retained] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(casStatementDocuments).where(eq(casStatementDocuments.id, id)));
  assert.deepEqual(retained.fileData, pdf);
  assert.ok(retained.removedAt);
  assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId)), holdingBefore);
  assert.equal((await api("/api/cas/statements", { method: "POST", form: form() })).status, 201);
  assert.equal((await api(`/api/cas/statements/${id}/file`, { raw: true })).status, 200);
});

test("missing reconciliation PDFs can be atomically replaced without altering their source run", async () => {
  const [run] = await withTenantDbContext(userA, tenantA, tx =>
    tx.insert(mfReconciliationRuns).values({
      tenantId: tenantA, createdByUserId: userA, sessionId: `${TAG}-replace-missing`,
      sourceFileName: "missing.pdf", sourceFileHash: computeFileHash(validPdf("missing-original")),
      sourceAsOfDate: "2026-09-01", totalSourceRows: 1, status: "PENDING",
    }).returning());
  const id = `mf:${run.id}`;
  const replacementForm = (pdf: Buffer, replaceId = id, owner = entityA) => {
    const form = statementForm(pdf, "replacement.pdf", owner, "2026-09-15");
    form.append("replaceStatementId", replaceId);
    return form;
  };
  const fresh = validPdf("replacement-fresh");
  assert.equal((await api("/api/cas/statements", { user: "b", method: "POST",
    form: replacementForm(fresh, id, entityB) })).status, 404);
  assert.equal((await api("/api/cas/statements", { method: "POST",
    form: replacementForm(Buffer.from("not a PDF")) })).status, 400);
  assert.equal((await api("/api/cas/statements")).body.statements.some((s: any) => s.id === id), true);
  const concurrent = await Promise.all([fresh, validPdf("replacement-competing")].map(pdf =>
    api("/api/cas/statements", { method: "POST", form: replacementForm(pdf) })));
  assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 404]);
  const saved = concurrent.find(r => r.status === 201)!;
  const listed = (await api("/api/cas/statements")).body.statements;
  assert.equal(listed.some((s: any) => s.id === id), false);
  assert.equal(listed.some((s: any) => s.id === saved.body.id && s.hasFile), true);
  assert.equal((await api(`/api/cas/statements/${saved.body.id}/file`, { raw: true })).status, 200);
  const [unchanged] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(mfReconciliationRuns).where(eq(mfReconciliationRuns.id, run.id)));
  assert.deepEqual(unchanged, run);
  // Restoring the exact original after removal must also work for virtual rows.
  const restored = await api("/api/cas/statements", { method: "POST",
    form: statementForm(validPdf("missing-original"), "missing.pdf", entityA, "2026-09-01") });
  assert.equal(restored.status, 201);
  assert.equal(restored.body.id, id);
  assert.equal((await api(`/api/cas/statements/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await api(`/api/cas/statements/${id}/file`, { raw: true })).status, 404);
  const [evidence] = await withTenantDbContext(userA, tenantA, tx =>
    tx.select().from(mfReconciliationDocuments).where(eq(mfReconciliationDocuments.runId, run.id)));
  assert.deepEqual(evidence.fileData, validPdf("missing-original"));
});

test("forced RLS hides cross-tenant rows and rejects a forged tenant insert", async () => {
  const protection = await db.execute(sql`
    SELECT relrowsecurity, relforcerowsecurity FROM pg_class
    WHERE oid = 'public.cas_statement_documents'::regclass
  `);
  assert.equal(protection.rows[0]?.relrowsecurity, true, "Apply db:rls after the final schema sync");
  assert.equal(protection.rows[0]?.relforcerowsecurity, true, "CAS documents require forced RLS");
  await withTenantDbContext(userA, tenantA, async tx => {
    await tx.execute(sql.raw(`SET LOCAL ROLE ${TEST_ROLE}`));
    const visible = await tx.select({ id: casStatementDocuments.id, tenantId: casStatementDocuments.tenantId }).from(casStatementDocuments);
    assert.ok(visible.length >= 1);
    assert.ok(visible.every(row => row.tenantId === tenantA), "unfiltered reads must never expose another workspace");
    await assert.rejects(
      () => tx.insert(casStatementDocuments).values({
        tenantId: tenantB, entityId: null, uploadedByUserId: userA,
        statementDate: "2026-04-01", fileName: "forged.pdf", mimeType: "application/pdf",
        fileSize: archivePdf.length, fileSha256: `${TAG}-forged`, fileData: archivePdf,
        source: "ARCHIVE_UPLOAD", importStatus: "ARCHIVED_ONLY",
      }),
      /row-level security policy/i,
    );
  });
  await withTenantDbContext(userB, tenantB, async tx => {
    await tx.execute(sql.raw(`SET LOCAL ROLE ${TEST_ROLE}`));
    const invisible = await tx.select({ id: casStatementDocuments.id }).from(casStatementDocuments)
      .where(and(eq(casStatementDocuments.tenantId, tenantA), eq(casStatementDocuments.fileSha256, computeFileHash(archivePdf))));
    assert.equal(invisible.length, 0);
  });
});