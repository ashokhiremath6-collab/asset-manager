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
import { insuranceRenewalReader } from "./insurance-renewal-reader";
import { users, tenants, tenantMembers, insurancePolicies, insurancePolicyDocuments } from "@shared/schema";

test("insurance document API distinguishes missing from inaccessible and preserves tenant boundaries", { timeout: 90_000 }, async () => {
  const tag = `insurance-document-api-${randomUUID()}`;
  let userId = "", tenantId = "";
  const tenantIds: string[] = [];
  let server: ReturnType<typeof createServer> | undefined;
  let authenticated = true;
  const originalGet = storage.getInsurancePolicyDocument;
  const originalSave = storage.upsertInsurancePolicyDocument;
  const originalRead = insuranceRenewalReader.read;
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
    const readinessUrl = base.replace("/api/insurance-policies", "/api/admin/document-readiness");
    assert.equal((await fetch(readinessUrl)).status, 403, "workspace owners cannot inspect system-wide readiness");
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
    assert.equal((await fetch(readinessUrl)).status, 401, "readiness requires authentication");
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

    // Renewal reading is a read-only suggestion, never an attachment replacement.
    let reads = 0;
    insuranceRenewalReader.read = async () => {
      reads++;
      return {
        documentKind: "renewal_policy", previousPolicyNumber: tag, insuredName: "Synthetic insured",
        fields: {
          policyNumber: "RENEWED-1", insurer: "Synthetic insurer", description: "Car XYZ123",
          premiumAmount: 12001, premiumCurrency: "INR", sumAssured: 500000,
          sumInsuredCurrency: "USD", startDate: "2026-10-21", endDate: "2027-10-20",
        }, warnings: [],
      };
    };
    const renewalBytes = Buffer.from("%PDF-1.7\nsynthetic renewal document");
    const renewalBody = {
      purpose: "PROTECTION", category: "CARS", entityId: null,
      policyName: "Synthetic cover", policyNumber: "RENEWED-1",
      insurer: "Synthetic insurer", description: "Car XYZ123",
      premiumAmount: 12001, premiumCurrency: "INR", premiumPaidYears: 1,
      sumAssured: 500000, sumInsuredCurrency: "USD",
      startDate: "2026-10-21", endDate: "2027-10-20",
    };
    const renewalForm = (confirmed = true, details = renewalBody) => {
      const request = new FormData();
      request.append("document", new Blob([renewalBytes], { type: "application/pdf" }), "renewal.pdf");
      request.append("policy", JSON.stringify(details));
      if (confirmed) request.append("renewalConfirmed", "true");
      return request;
    };
    response = await fetch(`${base}/${policy.id}/renewal-preview`, { method: "POST", body: renewalForm() });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).fields.startDate, "2026-10-21");
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    assert.equal(reads, 1);
    assert.equal((await storage.getInsurancePolicy(policy.id, tenantId))?.archivedAt, null);
    assert.deepEqual(Buffer.from(await (await fetch(path)).arrayBuffer()), bytes);
    assert.equal((await storage.getInsurancePolicies(undefined, tenantId)).length, 1);
    assert.equal((await fetch(`${base}/${other.id}/renewal-preview`, { method: "POST", body: renewalForm() })).status, 404);
    assert.equal(reads, 1);
    authenticated = false;
    assert.equal((await fetch(`${base}/${policy.id}/renewal-preview`, { method: "POST", body: renewalForm() })).status, 401);
    authenticated = true;
    await db.update(tenantMembers).set({ role: "viewer" }).where(eq(tenantMembers.tenantId, tenantId));
    assert.equal((await fetch(`${base}/${policy.id}/renewal-preview`, { method: "POST", body: renewalForm() })).status, 403);
    await db.update(tenantMembers).set({ role: "owner" }).where(eq(tenantMembers.tenantId, tenantId));
    assert.equal(reads, 1);
    insuranceRenewalReader.read = async () => { throw Object.assign(new Error("synthetic timeout"), { code: "STATEMENT_PROCESSING_LIMIT" }); };
    response = await fetch(`${base}/${policy.id}/renewal-preview`, { method: "POST", body: renewalForm() });
    assert.equal(response.status, 504);
    assert.match((await response.json()).message, /Nothing was saved/);
    assert.equal((await storage.getInsurancePolicies(undefined, tenantId)).length, 1);
    assert.equal((await storage.getInsurancePolicy(policy.id, tenantId))?.archivedAt, null);
    assert.equal((await fetch(`${base}/${policy.id}/renew`, { method: "POST", body: renewalForm(false) })).status, 400);
    response = await fetch(`${base}/${policy.id}/renew`, { method: "POST", body: renewalForm(true, { ...renewalBody, entityId: foreign.id } as any) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /retain.*owner/);

    // A failed new attachment rolls back the archive and the new policy together.
    storage.upsertInsurancePolicyDocument = async () => { throw new Error("synthetic renewal save failure"); };
    response = await fetch(`${base}/${policy.id}/renew`, { method: "POST", body: renewalForm() });
    assert.equal(response.status, 400);
    storage.upsertInsurancePolicyDocument = originalSave;
    assert.equal((await storage.getInsurancePolicy(policy.id, tenantId))?.archivedAt, null);
    assert.equal((await storage.getInsurancePolicies(undefined, tenantId)).length, 1);

    response = await fetch(`${base}/${policy.id}/renew`, { method: "POST", body: renewalForm() });
    assert.equal(response.status, 201);
    const renewed = await response.json();
    assert.equal(renewed.renewedFromPolicyId, policy.id);
    assert.equal(renewed.startDate, "2026-10-21");
    assert.equal(renewed.archivedAt, null);
    assert.ok(renewed.createdAt);
    assert.equal(renewed.sumInsuredCurrency, "USD");
    assert.ok((await storage.getInsurancePolicy(policy.id, tenantId))?.archivedAt);
    assert.deepEqual(Buffer.from(await (await fetch(path)).arrayBuffer()), bytes);
    assert.deepEqual(Buffer.from(await (await fetch(`${base}/${renewed.id}/document`)).arrayBuffer()), renewalBytes);
    assert.equal((await fetch(`${base}/${policy.id}/renew`, { method: "POST", body: renewalForm() })).status, 409);
    assert.equal((await fetch(`${base}/${policy.id}/renewal-preview`, { method: "POST", body: renewalForm() })).status, 409);
    assert.equal((await fetch(path, { method: "PUT", body: renewalForm() })).status, 409);
    assert.equal((await storage.getInsurancePolicies(undefined, tenantId)).length, 2);
  } finally {
    insuranceRenewalReader.read = originalRead;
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
