import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { ensureInsuranceDocumentAccess } from "./insurance-document-access";
import {
  insurancePolicies,
  insurancePolicyDocuments,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";

const tag = `insurance-policy-store-${Date.now()}`;
let userId = "";
let tenantId = "";
let policyId = "";
let otherUserId = "";
let otherTenantId = "";

before(async () => {
  const [user] = await db.insert(users).values({ username: `${tag}-user`, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [policy] = await db.insert(insurancePolicies).values({
    tenantId,
    userId,
    policyName: "Test cover",
    policyNumber: `${tag}-policy`,
  }).returning();
  policyId = policy.id;

  const [otherUser] = await db.insert(users).values({ username: `${tag}-other-user`, password: "x" }).returning();
  otherUserId = otherUser.id;
  const [otherTenant] = await db.insert(tenants).values({ name: `${tag}-other`, slug: `${tag}-other` }).returning();
  otherTenantId = otherTenant.id;
  await db.insert(tenantMembers).values({ tenantId: otherTenantId, userId: otherUserId, role: "owner", status: "active" });
});

after(async () => {
  if (tenantId && userId) {
    await withBankCashTenantDbContext(userId, tenantId, (tx) =>
      tx.delete(insurancePolicyDocuments).where(eq(insurancePolicyDocuments.tenantId, tenantId)));
  }
  if (tenantId) await db.delete(insurancePolicies).where(eq(insurancePolicies.tenantId, tenantId));
  for (const [cleanupUserId, cleanupTenantId] of [[userId, tenantId], [otherUserId, otherTenantId]]) {
    if (!cleanupTenantId || !cleanupUserId) continue;
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, cleanupTenantId));
    await db.delete(tenants).where(eq(tenants.id, cleanupTenantId));
    await db.delete(users).where(eq(users.id, cleanupUserId));
  }
});

test("policy documents can be stored and replaced within their tenant", async () => {
  const first = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    await ensureInsuranceDocumentAccess(tx);
    return storage.upsertInsurancePolicyDocument(policyId, tenantId, {
      fileName: "policy.pdf",
      mimeType: "application/pdf",
      fileData: Buffer.from("%PDF-1.7\nfirst"),
    }, tx);
  });
  assert.equal(first.fileName, "policy.pdf");

  const replaced = await withBankCashTenantDbContext(userId, tenantId, (tx) =>
    storage.upsertInsurancePolicyDocument(policyId, tenantId, {
      fileName: "renewed.pdf",
      mimeType: "application/pdf",
      fileData: Buffer.from("%PDF-1.7\nrenewed"),
    }, tx));
  assert.equal(replaced.id, first.id);
  assert.equal(replaced.fileName, "renewed.pdf");
});

test("insurance currencies persist independently across creation, edit and reload", async () => {
  const original = await storage.getInsurancePolicy(policyId, tenantId);
  assert.equal(original?.premiumCurrency, "INR");
  assert.equal(original?.sumInsuredCurrency, "INR");
  const created = await storage.createInsurancePolicy({
    tenantId, userId, policyNumber: `${tag}-usd`, policyName: "Travel cover",
    purpose: "PROTECTION", category: "TRAVEL",
    premiumAmount: 1200.25, premiumPaidYears: 3, premiumCurrency: "INR",
    sumAssured: 500000, sumInsuredCurrency: "USD",
  });
  const saved = await storage.getInsurancePolicy(created.id, tenantId);
  assert.equal(saved?.sumInsuredCurrency, "USD");
  assert.equal(saved?.premiumCurrency, "INR");
  assert.equal(saved?.premiumPaidYears, 3);
  assert.equal(saved?.sumAssured, 500000);
  await storage.updateInsurancePolicy(created.id, tenantId, { premiumCurrency: "USD", premiumAmount: 25.5, premiumPaidYears: 4 });
  const updated = await storage.getInsurancePolicy(created.id, tenantId);
  assert.equal(updated?.premiumCurrency, "USD");
  assert.equal(updated?.premiumAmount, 25.5);
  assert.equal(updated?.premiumPaidYears, 4);
  assert.equal(updated?.sumInsuredCurrency, "USD");
  assert.equal(await storage.getInsurancePolicy(created.id, otherTenantId), undefined);
});

test("restricted document access cannot see another tenant's policy document", async () => {
  const hidden = await withBankCashTenantDbContext(otherUserId, otherTenantId, (tx) =>
    storage.getInsurancePolicyDocument(policyId, tenantId, tx));
  assert.equal(hidden, undefined);
});

test("only one concurrent renewal can archive the same current policy", async () => {
  const policy = await storage.createInsurancePolicy({
    tenantId,
    userId,
    policyName: "Concurrent renewal cover",
    policyNumber: `${tag}-concurrent`,
  });
  const results = await Promise.all([
    withTenantDbContext(userId, tenantId, (tx) =>
      storage.archiveInsurancePolicyForRenewal(policy.id, tenantId, tx)),
    withTenantDbContext(userId, tenantId, (tx) =>
      storage.archiveInsurancePolicyForRenewal(policy.id, tenantId, tx)),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results.filter((result) => result === undefined).length, 1);
  assert.equal(await storage.deleteInsurancePolicy(policy.id, tenantId), false);
});