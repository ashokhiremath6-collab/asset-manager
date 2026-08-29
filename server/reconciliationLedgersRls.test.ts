import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { withReconciliationLedgerTenantDbContext, withTenantDbContext } from "./tenantContext";
import {
  entities,
  externalCashEvents,
  equityLineHoldings,
  propertyCapitalImprovements,
  assetValuationObservations,
  instrumentIdentityResolutions,
  realEstateProperties,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";

const tag = `reconciliation-ledgers-${Date.now()}`;
let userId = "", tenantId = "", entityId = "", secondEntityId = "", propertyId = "";
let otherUserId = "", otherTenantId = "", otherEntityId = "", otherPropertyId = "";
let eventId = "", improvementId = "", valuationId = "";
let identityResolutionId = "";
const equityLineIds: Record<string, string> = {};

const fingerprint = (suffix: string) => `${tag}-${suffix}`;

before(async () => {
  const [user] = await db.insert(users).values({ username: `${tag}-user`, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async (tx) => {
    const [entity, second] = await tx.insert(entities).values([
      { name: `${tag}-entity`, userId, tenantId },
      { name: `${tag}-entity-two`, userId, tenantId },
    ]).returning();
    entityId = entity.id; secondEntityId = second.id;
    const [property] = await tx.insert(realEstateProperties).values({
      tenantId, userId, entityId, propertyName: `${tag}-property`,
    }).returning();
    propertyId = property.id;
    const lineRows = await tx.insert(equityLineHoldings).values([
      { tenantId, userId, bucket: "PROMOTER", name: `${tag}-promoter`, entityName: "Legacy Owner" },
      { tenantId, userId, bucket: "IIFL", name: `${tag}-iifl`, entityName: "Legacy Owner" },
      { tenantId, userId, bucket: "CASH", name: `${tag}-cash`, entityName: "Legacy Owner" },
      { tenantId, userId, bucket: "STF", name: `${tag}-stf`, entityName: "Legacy Owner" },
    ]).returning();
    for (const row of lineRows) equityLineIds[row.bucket] = row.id;
  });
  await withReconciliationLedgerTenantDbContext(userId, tenantId, async (tx) => {
    const [event] = await tx.insert(externalCashEvents).values({
      tenantId, entityId, actorUserId: userId, eventType: "FRESH_INFUSION",
      eventDate: "2026-04-01", amount: 100, currency: "INR",
      entryKind: "ORIGINAL", sourceFingerprint: fingerprint("event"),
    }).returning();
    eventId = event.id;
    const [improvement] = await tx.insert(propertyCapitalImprovements).values({
      tenantId, entityId, propertyId, actorUserId: userId, improvementDate: "2026-04-02",
      amount: 10, currency: "INR", description: "Renovation", entryKind: "ORIGINAL",
    }).returning();
    improvementId = improvement.id;
    const [valuation] = await tx.insert(assetValuationObservations).values({
      tenantId, entityId, assetClass: "REAL_ESTATE", assetId: propertyId,
      assetName: `${tag}-property`, valuationDate: "2026-03-31", amount: "500.00",
      externalInflows: "0.00", externalOutflows: "0.00",
      currency: "INR", sourceType: "MANUAL", entryKind: "ORIGINAL", actorUserId: userId,
    }).returning();
    valuationId = valuation.id;
    const [identity] = await tx.insert(instrumentIdentityResolutions).values({
      tenantId,
      assetClass: "DIRECT_EQUITY",
      sourceScope: "test-account",
      aliasKey: `${tag}-SECURITY`,
      displayName: `${tag}-security`,
      currency: "INR",
      isin: "INE000000001",
      status: "CONFIRMED",
      resolutionSource: "AUTO_EXACT",
      actorUserId: userId,
    }).returning();
    identityResolutionId = identity.id;
  });

  const [otherUser] = await db.insert(users).values({ username: `${tag}-other-user`, password: "x" }).returning();
  otherUserId = otherUser.id;
  const [otherTenant] = await db.insert(tenants).values({ name: `${tag}-other`, slug: `${tag}-other` }).returning();
  otherTenantId = otherTenant.id;
  await db.insert(tenantMembers).values({ tenantId: otherTenantId, userId: otherUserId, role: "owner", status: "active" });
  await withTenantDbContext(otherUserId, otherTenantId, async (tx) => {
    const [entity] = await tx.insert(entities).values({ name: `${tag}-other-entity`, userId: otherUserId, tenantId: otherTenantId }).returning();
    otherEntityId = entity.id;
    const [property] = await tx.insert(realEstateProperties).values({
      tenantId: otherTenantId, userId: otherUserId, entityId: otherEntityId, propertyName: `${tag}-other-property`,
    }).returning();
    otherPropertyId = property.id;
  });
});

after(async () => {
  for (const [cleanupUser, cleanupTenant] of [[userId, tenantId], [otherUserId, otherTenantId]]) {
    if (!cleanupUser || !cleanupTenant) continue;
    await withTenantDbContext(cleanupUser, cleanupTenant, async (tx) => {
      // The maintenance GUC is installed by the RLS script; fixture cleanup
      // intentionally uses the same controlled transaction-local escape hatch.
      await tx.execute(sql`SELECT set_config('app.reconciliation_ledger_cleanup', 'on', true)`);
      await tx.delete(propertyCapitalImprovements).where(eq(propertyCapitalImprovements.tenantId, cleanupTenant));
      await tx.delete(externalCashEvents).where(eq(externalCashEvents.tenantId, cleanupTenant));
      await tx.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, cleanupTenant));
      await tx.delete(instrumentIdentityResolutions).where(eq(instrumentIdentityResolutions.tenantId, cleanupTenant));
      await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, cleanupTenant));
      await tx.delete(realEstateProperties).where(eq(realEstateProperties.tenantId, cleanupTenant));
      await tx.delete(entities).where(eq(entities.tenantId, cleanupTenant));
    });
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, cleanupTenant));
    await db.delete(tenants).where(eq(tenants.id, cleanupTenant));
    await db.delete(users).where(eq(users.id, cleanupUser));
  }
});

test("RLS hides reconciliation ledgers and identity mappings from another tenant", async () => {
  const [events, improvements, valuations, identities] = await withReconciliationLedgerTenantDbContext(otherUserId, otherTenantId, async (tx) => Promise.all([
    tx.select({ id: externalCashEvents.id }).from(externalCashEvents).where(eq(externalCashEvents.id, eventId)),
    tx.select({ id: propertyCapitalImprovements.id }).from(propertyCapitalImprovements).where(eq(propertyCapitalImprovements.id, improvementId)),
    tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(eq(assetValuationObservations.id, valuationId)),
    tx.select({ id: instrumentIdentityResolutions.id }).from(instrumentIdentityResolutions).where(eq(instrumentIdentityResolutions.id, identityResolutionId)),
  ]));
  assert.equal(events.length, 0);
  assert.equal(improvements.length, 0);
  assert.equal(valuations.length, 0);
  assert.equal(identities.length, 0);
});

test("database rejects cross-entity and cross-tenant improvement parents", async () => {
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.insert(propertyCapitalImprovements).values({
      tenantId, entityId: secondEntityId, propertyId, actorUserId: userId,
      improvementDate: "2026-04-03", amount: 1, currency: "INR", description: "Wrong entity", entryKind: "ORIGINAL",
    })), /Improvement property, entity, and tenant do not match/);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.insert(propertyCapitalImprovements).values({
      tenantId, entityId, propertyId: otherPropertyId, actorUserId: userId,
      improvementDate: "2026-04-03", amount: 1, currency: "INR", description: "Wrong tenant", entryKind: "ORIGINAL",
    })), /Improvement property, entity, and tenant do not match/);
});

test("database rejects a valuation whose asset parent does not match its entity or tenant", async () => {
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.insert(assetValuationObservations).values({
      tenantId, entityId: secondEntityId, assetClass: "REAL_ESTATE", assetId: propertyId,
      assetName: "Wrong owner", valuationDate: "2026-04-30", amount: "500.00",
      externalInflows: "0.00", externalOutflows: "0.00",
      currency: "INR", sourceType: "MANUAL", entryKind: "ORIGINAL", actorUserId: userId,
    })), /Valuation asset, entity, class, and tenant do not match/);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.insert(assetValuationObservations).values({
      tenantId, entityId, assetClass: "REAL_ESTATE", assetId: otherPropertyId,
      assetName: "Wrong tenant", valuationDate: "2026-04-30", amount: "500.00",
      externalInflows: "0.00", externalOutflows: "0.00",
      currency: "INR", sourceType: "MANUAL", entryKind: "ORIGINAL", actorUserId: userId,
    })), /Valuation asset, entity, class, and tenant do not match/);
});

test("entity-less equity-line asset classes accept tenant-owned valuation evidence", async () => {
  const classes = [
    ["PROMOTER", "PROMOTER"],
    ["IIFL", "IIFL"],
    ["LEGACY_BANK_CASH", "CASH"],
    ["SHORT_TERM_FUNDS", "STF"],
  ] as const;
  for (const [assetClass, bucket] of classes) {
    const [created] = await withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
      tx.insert(assetValuationObservations).values({
        tenantId, entityId: null, assetClass, assetId: equityLineIds[bucket],
        assetName: `${tag}-${bucket.toLowerCase()}`, valuationDate: "2026-04-30",
        amount: "100.00", externalInflows: "0.00", externalOutflows: "0.00",
        currency: "INR", sourceType: "MANUAL", entryKind: "ORIGINAL", actorUserId: userId,
      }).returning());
    assert.equal(created.assetClass, assetClass);
    assert.equal(created.entityId, null);
  }
});

test("database rejects direct update and delete of immutable ledger rows", async () => {
  const immutableRejection = /append-only|permission denied/;
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.update(externalCashEvents).set({ notes: "mutated" }).where(eq(externalCashEvents.id, eventId))), immutableRejection);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.delete(externalCashEvents).where(eq(externalCashEvents.id, eventId))), immutableRejection);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.update(propertyCapitalImprovements).set({ notes: "mutated" }).where(eq(propertyCapitalImprovements.id, improvementId))), immutableRejection);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.delete(propertyCapitalImprovements).where(eq(propertyCapitalImprovements.id, improvementId))), immutableRejection);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.update(assetValuationObservations).set({ amount: "1.00" }).where(eq(assetValuationObservations.id, valuationId))), immutableRejection);
  await assert.rejects(() => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.delete(assetValuationObservations).where(eq(assetValuationObservations.id, valuationId))), immutableRejection);
});

test("only one concurrent correction can supersede a source event", async () => {
  const append = () => withReconciliationLedgerTenantDbContext(userId, tenantId, (tx) =>
    tx.insert(externalCashEvents).values({
      tenantId, entityId, actorUserId: userId, eventType: "FRESH_INFUSION",
      eventDate: "2026-04-01", amount: 101, currency: "INR",
      entryKind: "CORRECTION", supersedesId: eventId, sourceFingerprint: null,
    }));
  const outcomes = await Promise.allSettled([append(), append()]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter((result) => result.status === "rejected").length, 1);
});