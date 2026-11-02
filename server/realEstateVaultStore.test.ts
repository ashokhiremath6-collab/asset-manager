import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { withBankCashTenantDbContext } from "./tenantContext";
import { ensurePropertyDocumentAccess } from "./document-readiness";
import { propertyDocumentCounts } from "./property-document-counts";
import {
  realEstateDocuments,
  realEstateProperties,
  realEstateSellers,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";

const tag = `real-estate-vault-${Date.now()}`;
let userId = "";
let tenantId = "";
let propertyId = "";
let otherUserId = "";
let otherTenantId = "";
let sellerId = "";

before(async () => {
  const [user] = await db.insert(users).values({ username: `${tag}-user`, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [property] = await db.insert(realEstateProperties).values({
    tenantId, userId, propertyName: "Multi-seller test land",
  }).returning();
  propertyId = property.id;

  const [otherUser] = await db.insert(users).values({ username: `${tag}-other-user`, password: "x" }).returning();
  otherUserId = otherUser.id;
  const [otherTenant] = await db.insert(tenants).values({ name: `${tag}-other`, slug: `${tag}-other` }).returning();
  otherTenantId = otherTenant.id;
  await db.insert(tenantMembers).values({ tenantId: otherTenantId, userId: otherUserId, role: "owner", status: "active" });
});

after(async () => {
  if (tenantId || otherTenantId) {
    await db.delete(realEstateProperties).where(inArray(realEstateProperties.tenantId, [tenantId, otherTenantId].filter(Boolean)));
  }
  for (const [cleanupUserId, cleanupTenantId] of [[userId, tenantId], [otherUserId, otherTenantId]]) {
    if (!cleanupTenantId || !cleanupUserId) continue;
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, cleanupTenantId));
    await db.delete(tenants).where(eq(tenants.id, cleanupTenantId));
    await db.delete(users).where(eq(users.id, cleanupUserId));
  }
});

test("one property stores multiple sellers and multiple documents in one category", async () => {
  const result = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    await ensurePropertyDocumentAccess(tx);
    const firstSeller = await storage.createRealEstateSeller({
      propertyId, tenantId, sellerName: "Seller One", acquisitionDate: "2020-01-10", consideration: 1000000,
    }, tx);
    sellerId = firstSeller.id;
    await storage.createRealEstateSeller({
      propertyId, tenantId, sellerName: "Seller Two", acquisitionDate: "2021-06-15", consideration: 1500000,
    }, tx);
    await storage.createRealEstateDocument({
      propertyId, tenantId, sellerId: firstSeller.id, category: "PURCHASE_DEED",
      title: "First parcel deed", fileName: "first.pdf", mimeType: "application/pdf",
      fileSize: 12, fileData: Buffer.from("%PDF-1.7 one"),
    }, tx);
    await storage.createRealEstateDocument({
      propertyId, tenantId, sellerId: firstSeller.id, category: "PURCHASE_DEED",
      title: "Supplemental deed", fileName: "second.pdf", mimeType: "application/pdf",
      fileSize: 12, fileData: Buffer.from("%PDF-1.7 two"),
    }, tx);
    return {
      sellers: await storage.getRealEstateSellers(propertyId, tenantId, tx),
      documents: await storage.getRealEstateDocuments(propertyId, tenantId, tx),
    };
  });
  assert.equal(result.sellers.length, 2);
  const counts = await withBankCashTenantDbContext(userId, tenantId, tx => propertyDocumentCounts(tx, tenantId));
  assert.equal(counts[propertyId], result.documents.length);
  assert.deepEqual(await withBankCashTenantDbContext(otherUserId, otherTenantId,
    tx => propertyDocumentCounts(tx, otherTenantId)), {});
  assert.equal(result.documents.length, 2);
  assert.ok(result.documents.every((document) => document.category === "PURCHASE_DEED"));
  assert.ok(result.documents.every((document) => document.sellerId === sellerId));
});

test("restricted runtime cannot read another tenant's property vault", async () => {
  const hidden = await withBankCashTenantDbContext(otherUserId, otherTenantId, async (tx) => ({
    sellers: await storage.getRealEstateSellers(propertyId, tenantId, tx),
    documents: await storage.getRealEstateDocuments(propertyId, tenantId, tx),
  }));
  assert.deepEqual(hidden, { sellers: [], documents: [] });
});

test("database rejects cross-tenant and cross-property vault links", async () => {
  const [otherProperty] = await db.insert(realEstateProperties).values({
    tenantId: otherTenantId, userId: otherUserId, propertyName: "Other tenant land",
  }).returning();
  const [sameTenantProperty] = await db.insert(realEstateProperties).values({
    tenantId, userId, propertyName: "Different property",
  }).returning();
  try {
    await assert.rejects(
      () => withBankCashTenantDbContext(userId, tenantId, (tx) =>
        storage.createRealEstateSeller({
          propertyId: otherProperty.id, tenantId, sellerName: "Invalid cross-tenant seller",
        }, tx)),
      (error: any) => error?.code === "23514",
    );
    const otherSeller = await withBankCashTenantDbContext(userId, tenantId, (tx) =>
      storage.createRealEstateSeller({
        propertyId: sameTenantProperty.id, tenantId, sellerName: "Seller for different property",
      }, tx));
    await assert.rejects(
      () => withBankCashTenantDbContext(userId, tenantId, (tx) =>
        storage.createRealEstateDocument({
          propertyId, tenantId, sellerId: otherSeller.id, category: "SALE_DEED",
          fileName: "invalid.pdf", mimeType: "application/pdf", fileSize: 14,
          fileData: Buffer.from("%PDF-1.7 invalid"),
        }, tx)),
      (error: any) => error?.code === "23514",
    );
  } finally {
    await db.delete(realEstateProperties).where(eq(realEstateProperties.id, sameTenantProperty.id));
    await db.delete(realEstateProperties).where(eq(realEstateProperties.id, otherProperty.id));
  }
});

test("a seller with linked documents cannot be deleted", async () => {
  await assert.rejects(
    () => withBankCashTenantDbContext(userId, tenantId, (tx) =>
      storage.deleteRealEstateSeller(sellerId, propertyId, tenantId, tx)),
    (error: any) => error?.code === "23503",
  );
});

test("deleting a property cascades its private vault", async () => {
  const [property] = await db.insert(realEstateProperties).values({
    tenantId, userId, propertyName: "Cascade test land",
  }).returning();
  await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    const seller = await storage.createRealEstateSeller({
      propertyId: property.id, tenantId, sellerName: "Cascade Seller",
    }, tx);
    await storage.createRealEstateDocument({
      propertyId: property.id, tenantId, sellerId: seller.id, category: "TITLE_PAPERS",
      fileName: "title.pdf", mimeType: "application/pdf", fileSize: 14,
      fileData: Buffer.from("%PDF-1.7 title"),
    }, tx);
  });

  await db.delete(realEstateProperties).where(eq(realEstateProperties.id, property.id));
  const counts = await withBankCashTenantDbContext(userId, tenantId, async (tx) => ({
    sellers: await tx.select().from(realEstateSellers).where(and(eq(realEstateSellers.propertyId, property.id), eq(realEstateSellers.tenantId, tenantId))),
    documents: await tx.select().from(realEstateDocuments).where(and(eq(realEstateDocuments.propertyId, property.id), eq(realEstateDocuments.tenantId, tenantId))),
  }));
  assert.equal(counts.sellers.length, 0);
  assert.equal(counts.documents.length, 0);
});