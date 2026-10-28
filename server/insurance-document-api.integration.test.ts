import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { withBankCashTenantDbContext } from "./tenantContext";
import { users, tenants, tenantMembers, insurancePolicies, insurancePolicyDocuments } from "@shared/schema";

test("insurance document API distinguishes missing from inaccessible and preserves tenant boundaries", { timeout: 60_000 }, async () => {
  const tag = `insurance-document-api-${randomUUID()}`;
  let userId = "", tenantId = "";
  const tenantIds: string[] = [];
  let server: ReturnType<typeof createServer> | undefined;
  let authenticated = true;
  const originalGet = storage.getInsurancePolicyDocument;
  const originalSave = storage.upsertInsurancePolicyDocument;
  try {
    const [user] = await db.insert(users).values({ username: tag, password: "test-only" }).returning();
    userId = user.id;
    const [own, foreign] = await db.insert(tenants).values([
      { name: tag, slug: tag }, { name: `${tag}-other`, slug: `${tag}-other` },
    ]).returning();
    tenantId = own.id;
    tenantIds.push(own.id, foreign.id);
    await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
    const [policy, other] = await db.insert(insurancePolicies).values([
      { tenantId, userId, policyNumber: tag, policyName: "Synthetic cover" },
      { tenantId: foreign.id, policyNumber: `${tag}-other`, policyName: "Other cover" },
    ]).returning();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: userId, username: tag, password: "test-only" };
      req.isAuthenticated = (() => authenticated) as any;
      (req as any).session = {};
      next();
    });
    server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/insurance-policies`;
    const path = `${base}/${policy.id}/document`;
    let response = await fetch(base);
    let rows = await response.json();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].documentAccessStatus, "missing");
    assert.equal((await fetch(path)).status, 404);
    const bytes = Buffer.from("%PDF-1.7\nsynthetic document");
    await withBankCashTenantDbContext(userId, tenantId, tx =>
      storage.upsertInsurancePolicyDocument(policy.id, tenantId, {
        fileName: "synthetic.pdf", mimeType: "application/pdf", fileData: bytes,
      }, tx));
    response = await fetch(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    response = await fetch(`${path}?download=true`);
    assert.match(response.headers.get("content-disposition") || "", /^attachment;/);
    rows = await (await fetch(base)).json();
    assert.equal(rows[0].documentAccessStatus, "available");
    assert.equal(rows[0].documentMetadata.fileName, "synthetic.pdf");
    assert.equal(rows[0].documentMetadata.fileData, undefined);
    assert.equal((await fetch(`${base}/${other.id}/document`)).status, 404);
    authenticated = false;
    assert.equal((await fetch(path)).status, 401);
    authenticated = true;

    // Simulate the reported database rejection without altering live policies.
    storage.getInsurancePolicyDocument = async () => { throw Object.assign(new Error("synthetic RLS rejection"), { code: "42501" }); };
    rows = await (await fetch(base)).json();
    assert.equal(rows[0].policyName, "Synthetic cover");
    assert.equal(rows[0].documentAccessStatus, "unavailable");
    assert.equal(rows[0].documentMetadata, null);
    response = await fetch(path);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "INSURANCE_DOCUMENT_ACCESS_UNAVAILABLE");
    assert.equal((await fetch(`${path}/metadata`)).status, 503);
    storage.getInsurancePolicyDocument = originalGet;
    storage.upsertInsurancePolicyDocument = async () => { throw Object.assign(new Error("synthetic RLS rejection"), { code: "42501" }); };
    const form = new FormData();
    form.append("document", new Blob([bytes], { type: "application/pdf" }), "replacement.pdf");
    response = await fetch(path, { method: "PUT", body: form });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "INSURANCE_DOCUMENT_ACCESS_UNAVAILABLE");
    storage.upsertInsurancePolicyDocument = originalSave;
    assert.deepEqual(Buffer.from(await (await fetch(path)).arrayBuffer()), bytes);
  } finally {
    storage.getInsurancePolicyDocument = originalGet;
    storage.upsertInsurancePolicyDocument = originalSave;
    if (server?.listening) await new Promise<void>(resolve => server!.close(() => resolve()));
    if (tenantId && userId) await withBankCashTenantDbContext(userId, tenantId, tx =>
      tx.delete(insurancePolicyDocuments).where(eq(insurancePolicyDocuments.tenantId, tenantId)));
    if (tenantIds.length) {
      await db.delete(insurancePolicies).where(inArray(insurancePolicies.tenantId, tenantIds));
      await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
      await db.delete(tenants).where(inArray(tenants.id, tenantIds));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
  }
});
