import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
  manualAssetCashFlows,
  privateEquityFunds,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";
import { db } from "./db";
import { acquireManualAssetWriteLock } from "./manual-asset-write-lock";
import { deletePrivateEquityFundSafely } from "./private-equity-deletion";
import { withTenantDbContext } from "./tenantContext";

const TAG = `pe-delete-race-${process.pid}-${Date.now()}`;
let userId = "";
let tenantId = "";
let fundId = "";

before(async () => {
  const [user] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({
    tenantId,
    userId,
    role: "owner",
    status: "active",
  });
  const [fund] = await db.insert(privateEquityFunds).values({
    tenantId,
    userId,
    fundName: TAG,
    currency: "INR",
    status: "Active",
  }).returning();
  fundId = fund.id;
});

after(async () => {
  if (tenantId) {
    await db.delete(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId));
    await db.delete(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenantId));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
    await db.delete(tenants).where(eq(tenants.id, tenantId));
  }
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

test("PE deletion waits for a ledger writer and then preserves the fund with history", async () => {
  let releaseWriter!: () => void;
  let writerLocked!: () => void;
  const release = new Promise<void>((resolve) => { releaseWriter = resolve; });
  const locked = new Promise<void>((resolve) => { writerLocked = resolve; });

  const writer = withTenantDbContext(userId, tenantId, async (tx) => {
    await acquireManualAssetWriteLock(tx, tenantId, "PRIVATE_EQUITY", fundId);
    const [fund] = await tx.select({ id: privateEquityFunds.id }).from(privateEquityFunds).where(and(
      eq(privateEquityFunds.id, fundId),
      eq(privateEquityFunds.tenantId, tenantId),
    )).limit(1);
    assert.ok(fund);
    await tx.insert(manualAssetCashFlows).values({
      tenantId,
      assetClass: "PRIVATE_EQUITY",
      assetId: fundId,
      entityId: null,
      currency: "INR",
      date: "2026-01-01",
      amount: "100.00",
      type: "INVESTMENT",
      sourceType: "MANUAL",
      entryKind: "ORIGINAL",
      actorUserId: userId,
    });
    writerLocked();
    await release;
  });

  await locked;
  let deletionSettled = false;
  const deletion = withTenantDbContext(userId, tenantId, (tx) =>
    deletePrivateEquityFundSafely(tx, tenantId, fundId))
    .then((result) => {
      deletionSettled = true;
      return result;
    });

  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(deletionSettled, false, "delete must wait for the concurrent record writer");
  releaseWriter();
  await writer;
  assert.equal(await deletion, "has-history");

  const [fund] = await db.select({ id: privateEquityFunds.id }).from(privateEquityFunds)
    .where(eq(privateEquityFunds.id, fundId));
  const history = await db.select({ id: manualAssetCashFlows.id }).from(manualAssetCashFlows)
    .where(and(
      eq(manualAssetCashFlows.tenantId, tenantId),
      eq(manualAssetCashFlows.assetId, fundId),
    ));
  assert.ok(fund);
  assert.equal(history.length, 1);
});