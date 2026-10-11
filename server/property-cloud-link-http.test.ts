import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { realEstateDocuments, realEstateProperties, realEstateSellers, tenantMembers, tenants, users } from "@shared/schema";

const tag = `cloud-vault-${crypto.randomUUID()}`;
const fixtures: { userId: string; tenantId: string; propertyId: string; sellerId: string }[] = [];
let server: Server;
let base = "";
let linkId = "";
const originalUrl = "https://drive.google.com/file/d/large-deed/view?usp=sharing";

before(async () => {
  for (let index = 0; index < 2; index++) {
    const [user] = await db.insert(users).values({ username: `${tag}-${index}`, password: "test-only" }).returning();
    const [tenant] = await db.insert(tenants).values({ name: `${tag}-${index}`, slug: `${tag}-${index}` }).returning();
    await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
    const [property] = await db.insert(realEstateProperties).values({ tenantId: tenant.id, userId: user.id, propertyName: `Cloud link fixture ${index}` }).returning();
    const [seller] = await db.insert(realEstateSellers).values({ tenantId: tenant.id, propertyId: property.id, sellerName: "Fixture seller" }).returning();
    fixtures.push({ userId: user.id, tenantId: tenant.id, propertyId: property.id, sellerId: seller.id });
  }
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const fixture = fixtures[req.headers["x-test-other"] === "yes" ? 1 : 0];
    req.user = { id: fixture.userId, username: tag, password: "test-only" };
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.status || 500).json({ message: error.message });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  for (const fixture of fixtures) {
    await db.delete(realEstateProperties).where(eq(realEstateProperties.id, fixture.propertyId));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, fixture.tenantId));
    await db.delete(tenants).where(eq(tenants.id, fixture.tenantId));
    await db.delete(users).where(eq(users.id, fixture.userId));
  }
  await pool.end();
});

function write(body: object, documentId = "", other = false) {
  return fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents${documentId ? `/${documentId}` : ""}`, {
    method: documentId ? "PUT" : "POST",
    headers: { "Content-Type": "application/json", ...(other ? { "x-test-other": "yes" } : {}) },
    body: JSON.stringify(body),
  });
}

test("cloud link is saved and listed under its property and seller, then opens by private redirect", async () => {
  const response = await write({ category: "TITLE_PAPERS", title: "Large deed", sellerId: fixtures[0].sellerId, externalUrl: originalUrl });
  assert.equal(response.status, 201, await response.clone().text());
  const document = await response.json();
  linkId = document.id;
  assert.equal(document.externalUrl, originalUrl);
  assert.equal(document.tenantId, fixtures[0].tenantId);
  assert.equal(document.sellerId, fixtures[0].sellerId);
  assert.ok(!("fileData" in document));
  const vault = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/vault`).then(response => response.json());
  assert.equal(vault.documents.find((item: any) => item.id === linkId).externalUrl, originalUrl);
  const open = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents/${linkId}`, { redirect: "manual" });
  assert.equal(open.status, 302);
  assert.equal(open.headers.get("location"), originalUrl);
  assert.equal(open.headers.get("referrer-policy"), "no-referrer");
  assert.equal(open.headers.get("cache-control"), "private, no-store");
});

test("invalid links and other-property sellers are rejected without inserting documents", async () => {
  for (const body of [
    { category: "OTHER", title: "Unsafe", externalUrl: "javascript:alert(1)" },
    { category: "OTHER", title: "", externalUrl: originalUrl },
    { category: "INVALID", title: "Invalid type", externalUrl: originalUrl },
    { category: "OTHER", title: "Wrong seller", externalUrl: originalUrl, sellerId: fixtures[1].sellerId },
  ]) {
    const response = await write(body);
    assert.equal(response.status, 400, await response.clone().text());
  }
  const [otherProperty] = await db.insert(realEstateProperties).values({
    tenantId: fixtures[0].tenantId, userId: fixtures[0].userId, propertyName: "Second fixture property",
  }).returning();
  try {
    const [otherSeller] = await db.insert(realEstateSellers).values({ propertyId: otherProperty.id, tenantId: fixtures[0].tenantId, sellerName: "Other property seller" }).returning();
    const response = await write({ category: "OTHER", title: "Wrong property", externalUrl: originalUrl, sellerId: otherSeller.id });
    assert.equal(response.status, 400);
  } finally {
    await db.delete(realEstateProperties).where(eq(realEstateProperties.id, otherProperty.id));
  }
  const rows = await db.select().from(realEstateDocuments).where(eq(realEstateDocuments.propertyId, fixtures[0].propertyId));
  assert.equal(rows.length, 1);
});

test("another workspace cannot list, open, edit, create or delete these links", async () => {
  for (const [path, method] of [
    ["vault", "GET"], [`documents/${linkId}`, "GET"], [`documents/${linkId}`, "DELETE"],
  ]) {
    const response = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/${path}`, { method, headers: { "x-test-other": "yes" }, redirect: "manual" });
    assert.ok([403, 404].includes(response.status));
    assert.equal(response.headers.get("location"), null);
  }
  for (const id of ["", linkId]) {
    const response = await write({ category: "OTHER", title: "Tamper", externalUrl: originalUrl }, id, true);
    assert.ok([403, 404].includes(response.status));
  }
});

test("cloud links can be corrected; existing file upload and download still work", async () => {
  const updatedUrl = "https://www.dropbox.com/s/replacement/deed.pdf?dl=0";
  const update = await write({ category: "SALE_DEED", title: "Updated deed", externalUrl: updatedUrl, sellerId: null }, linkId);
  assert.equal(update.status, 200, await update.clone().text());
  const document = await update.json();
  assert.equal(document.externalUrl, updatedUrl);
  assert.equal(document.sellerId, null);
  const pdf = "%PDF-1.7\nfixture deed";
  const form = new FormData();
  form.set("category", "PURCHASE_DEED");
  form.set("document", new Blob([pdf], { type: "application/pdf" }), "deed.pdf");
  const response = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents`, { method: "POST", body: form });
  assert.equal(response.status, 201, await response.clone().text());
  const upload = await response.json();
  assert.equal(upload.externalUrl, null);
  const conversion = await write({ category: "OTHER", title: "Must keep upload", externalUrl: originalUrl }, upload.id);
  assert.equal(conversion.status, 400);
  const download = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents/${upload.id}?download=true`);
  assert.equal(download.headers.get("content-type"), "application/pdf");
  assert.equal(await download.text(), pdf);
  const remove = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents/${linkId}`, { method: "DELETE" });
  assert.equal(remove.status, 200);
  const removed = await fetch(`${base}/api/real-estate/${fixtures[0].propertyId}/documents/${linkId}`, { redirect: "manual" });
  assert.equal(removed.status, 404);
});
