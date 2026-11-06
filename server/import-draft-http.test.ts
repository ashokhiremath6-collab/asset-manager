import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { users, tenants, tenantMembers, portfolios, importDrafts } from "@shared/schema";
import { registerImportDraftRoutes } from "./import-draft-routes";
import { assertImportDraftApplication, getImportDraft, updateImportDraft } from "./import-drafts";
import { withTenantDbContext } from "./tenantContext";

test("draft HTTP review retains failed reads, enforces privacy and accepts application only once", async () => {
  const tag = `draft-http-${randomUUID()}`;
  const principals = await db.insert(users).values(["owner", "viewer", "outsider"].map(role => ({
    username: `${tag}-${role}`, password: "test-only",
  }))).returning();
  const [owner, viewer, outsider] = principals;
  const workspaces = await db.insert(tenants).values(["a", "b"].map(suffix => ({
    name: `${tag}-${suffix}`, slug: `${tag}-${suffix}`,
  }))).returning();
  const [workspace, other] = workspaces;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const principal = principals.find(row => row.id === req.get("x-fixture-principal"));
    req.user = principal;
    req.isAuthenticated = (() => Boolean(principal)) as any;
    (req as any).session = {};
    next();
  });
  registerImportDraftRoutes(app, {
    userId: req => req.user!.id,
    unlock: async () => { throw new Error("Synthetic changed-layout extraction failure"); },
  });
  const server = createServer(app);
  try {
    await db.insert(tenantMembers).values([
      { tenantId: workspace.id, userId: owner.id, role: "owner", status: "active" },
      { tenantId: workspace.id, userId: viewer.id, role: "viewer", status: "active" },
      { tenantId: other.id, userId: outsider.id, role: "owner", status: "active" },
    ]);
    const [portfolio] = await db.insert(portfolios).values({
      tenantId: workspace.id, userId: owner.id, name: tag, type: "PMS", currency: "INR",
    }).returning();
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api/import-drafts`;
    const request = (path = "", init: RequestInit = {}, principal: string | null = owner.id) =>
      fetch(`${base}${path}`, { ...init, headers: {
        ...(principal ? { "x-fixture-principal": principal } : {}), ...init.headers,
      } });
    const json = (body: any, method = "POST"): RequestInit => ({
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const source = Buffer.from("%PDF-1.4\nOriginal synthetic source preserved exactly.");
    const upload = async () => {
      const form = new FormData();
      form.set("kind", "PMS");
      form.set("portfolioId", portfolio.id);
      form.set("file", new Blob([source], { type: "application/pdf" }), "changed-layout.pdf");
      return request("", { method: "POST", body: form });
    };
    const createdResponse = await upload();
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json() as any;
    assert.equal(created.fileData, undefined);
    assert.equal((await (await upload()).json() as any).id, created.id);
    const path = `/${created.id}`;
    assert.equal((await request(`${path}/source`, {}, null)).status, 401);
    assert.equal((await request(`${path}/source`, {}, outsider.id)).status, 404);
    assert.equal((await request(path, {}, outsider.id)).status, 404);
    const outsiderList = await (await request("", {}, outsider.id)).json() as any;
    assert.deepEqual(outsiderList.drafts, []);
    assert.equal((await request(path, json({ version: created.version, review: {} }, "PATCH"), viewer.id)).status, 403);
    const sourceResponse = await request(`${path}/source`);
    assert.equal(sourceResponse.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await sourceResponse.arrayBuffer()), source);
    const readResponse = await request(`${path}/read`, json({ version: created.version }));
    assert.equal(readResponse.status, 200);
    const failed = await readResponse.json() as any;
    assert.equal(failed.status, "NEEDS_REVIEW");
    assert.ok(failed.issues.length);
    const original = await withTenantDbContext(owner.id, workspace.id,
      tx => getImportDraft(tx, workspace.id, created.id));
    assert.deepEqual(original.fileData, source);
    const partialResponse = await request(path, json({
      version: failed.version, review: { portfolioId: portfolio.id, currentValue: 0 }, acknowledgeWarnings: false,
    }, "PATCH"));
    assert.equal(partialResponse.status, 200);
    const partial = await partialResponse.json() as any;
    assert.equal(partial.review.currentValue, 0);
    assert.equal((await request(`${path}/prepare`, json({ version: partial.version }))).status, 422);
    const review = { portfolioId: portfolio.id, asOfDate: "2026-09-30", currentValue: 0, irrPct: null };
    const acceptedResponse = await request(path, json({
      version: partial.version, review, acknowledgeWarnings: true,
    }, "PATCH"));
    assert.equal(acceptedResponse.status, 200);
    const accepted = await acceptedResponse.json() as any;
    assert.equal(accepted.status, "REVIEWED");
    assert.equal(accepted.audit.at(-1).review.currentValue, 0);
    assert.equal((await request(path, json({ version: partial.version, review }, "PATCH"))).status, 409);
    const prepared = await request(`${path}/prepare`, json({ version: accepted.version }));
    assert.equal(prepared.status, 200);
    assert.ok((await prepared.json() as any).statementReceipt);
    const body = {
      importDraftId: created.id, importDraftVersion: accepted.version,
      asOfDate: review.asOfDate, currentValue: 0, irrPct: null, capitalFlows: "[]",
    };
    await assert.rejects(withTenantDbContext(owner.id, workspace.id, tx =>
      assertImportDraftApplication(tx, { tenantId: workspace.id, portfolioId: portfolio.id, file: source,
        body: { ...body, currentValue: 100 } })), /changed after draft review/i);
    const apply = () => withTenantDbContext(owner.id, workspace.id, async tx => {
      const row = await assertImportDraftApplication(tx, {
        tenantId: workspace.id, portfolioId: portfolio.id, file: source, body,
      });
      assert.ok(row);
      await updateImportDraft(tx, row, owner.id, "applied", {
        status: "APPLIED", appliedResult: { portfolioId: portfolio.id },
      });
    });
    const outcomes = await Promise.allSettled([apply(), apply()]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(outcomes.filter(result => result.status === "rejected").length, 1);
    assert.equal((await request(`${path}/prepare`, json({ version: accepted.version }))).status, 409);
    assert.deepEqual(Buffer.from(await (await request(`${path}/source`)).arrayBuffer()), source);
    const [alternative] = await db.insert(portfolios).values({
      tenantId: workspace.id, userId: owner.id, name: `${tag}-AIF`, type: "ALTERNATIVES", currency: "INR",
    }).returning();
    const altUpload = new FormData();
    altUpload.append("kind", "ALTERNATIVES");
    altUpload.append("portfolioId", alternative.id);
    altUpload.append("file", new Blob([source], { type: "application/pdf" }), "AIF-source.pdf");
    const altCreatedResponse = await request("", { method: "POST", body: altUpload });
    assert.equal(altCreatedResponse.status, 201);
    const altCreated = await altCreatedResponse.json() as any;
    const altPath = `/${altCreated.id}`;
    assert.equal((await request(`${altPath}/source`, {}, outsider.id)).status, 404);
    assert.equal((await request(`${altPath}/supporting`, json({ version: altCreated.version }), viewer.id)).status, 403);
    const readFailed = await request(`${altPath}/read`, json({ version: altCreated.version }));
    assert.equal(readFailed.status, 200);
    const retained = await readFailed.json() as any;
    assert.equal(retained.status, "NEEDS_REVIEW");
    assert.deepEqual(Buffer.from(await (await request(`${altPath}/source`)).arrayBuffer()), source);
    const supportingResponse = await request(`${altPath}/supporting`, json({ version: retained.version }));
    assert.equal(supportingResponse.status, 200);
    const supporting = await supportingResponse.json() as any;
    assert.equal(supporting.status, "SUPPORTING");
    const altReview = { portfolioId: alternative.id, asOfDate: "2026-09-30",
      currentValue: 12053136.88, invested: 13927223, irrPct: null, rSI: null };
    const altAcceptedResponse = await request(altPath, json({
      version: supporting.version, review: altReview, acknowledgeWarnings: true,
    }, "PATCH"));
    assert.equal(altAcceptedResponse.status, 200);
    const altAccepted = await altAcceptedResponse.json() as any;
    const altBody = { ...altReview, importDraftId: altCreated.id, importDraftVersion: altAccepted.version };
    await assert.rejects(withTenantDbContext(owner.id, workspace.id, tx => assertImportDraftApplication(tx, {
      tenantId: workspace.id, portfolioId: alternative.id, file: source, body: { ...altBody, invested: 1 },
    })), /cost or reported return changed/i);
    await withTenantDbContext(owner.id, workspace.id, async tx => {
      const row = await assertImportDraftApplication(tx, {
        tenantId: workspace.id, portfolioId: alternative.id, file: source, body: altBody,
      });
      assert.ok(row);
      await updateImportDraft(tx, row, owner.id, "applied", {
        status: "APPLIED", appliedResult: { portfolioId: alternative.id, asOfDate: altReview.asOfDate },
      });
    });
    assert.equal((await request(`${altPath}/supporting`, json({ version: altAccepted.version }))).status, 409);
    const history = await fetch(`http://127.0.0.1:${address.port}/api/alternatives/documents`,
      { headers: { "x-fixture-principal": owner.id } });
    assert.equal(history.status, 200);
    const documents = (await history.json() as any).documents;
    assert.equal(documents.find((d: any) => d.draftId === altCreated.id)?.statusLabel, "Valuation updated");
    assert.equal(documents.find((d: any) => d.draftId === altCreated.id)?.valuationDate, "2026-09-30");
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await db.delete(importDrafts).where(eq(importDrafts.tenantId, workspace.id));
    await db.delete(portfolios).where(eq(portfolios.tenantId, workspace.id));
    await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, workspaces.map(row => row.id)));
    await db.delete(tenants).where(inArray(tenants.id, workspaces.map(row => row.id)));
    await db.delete(users).where(inArray(users.id, principals.map(row => row.id)));
  }
});
