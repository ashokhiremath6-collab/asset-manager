import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
  assetValuationObservations, bankCashAccounts, entities, equityLineHoldings,
  fixedIncomeHoldings, tenantMembers, tenants, users,
} from "@shared/schema";
import { db } from "./db";
import { storage } from "./storage";
import { withTenantDbContext, withBankCashTenantDbContext } from "./tenantContext";
import {
  LegacyCashTransferError, previewLegacyCashFixedDeposit, transferLegacyCashFixedDeposit,
} from "./legacy-cash-fixed-income-transfer";

const tag = `cash-fd-transfer-${Date.now()}`;
let userId = "", tenantId = "", ownerId = "", sourceId = "", linkedId = "";
before(async () => {
  const [user] = await db.insert(users).values({ username: tag, password: "test" }).returning();
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  userId = user.id; tenantId = tenant.id;
  await db.insert(tenantMembers).values({ userId, tenantId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async tx => {
    const [owner] = await tx.insert(entities).values({ tenantId, userId, name: "Deposit Owner" }).returning();
    ownerId = owner.id;
    const rows = await tx.insert(equityLineHoldings).values([
      { tenantId, userId, bucket: "CASH", name: "Example Bank FD-Savings",
        entityName: owner.name, currentValue: 736240, source: "Wealth Register Report" },
      { tenantId, userId, bucket: "CASH", name: "Bank account already reviewed",
        entityName: owner.name, currentValue: 1000, source: "Wealth Register Report" },
    ]).returning();
    sourceId = rows[0].id; linkedId = rows[1].id;
  });
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    await tx.insert(bankCashAccounts).values({
      tenantId, entityId: ownerId, bankName: "Bank account already reviewed",
      accountType: "SAVINGS", legacyHoldingId: linkedId, createdBy: userId,
    });
  });
});

after(async () => {
  if (!tenantId) return;
  await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.delete(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId)));
  await withTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId));
    await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
    await tx.delete(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.tenantId, tenantId));
    await tx.delete(entities).where(eq(entities.tenantId, tenantId));
  });
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

const input = () => ({
  tenantId, userId, sourceId, ownerId, expectedAmount: 736240,
  instrumentName: "Example Bank fixed deposit", depositSuffix: "4321",
  valuationDate: "2026-08-28",
});

test("linked bank accounts and mismatched reviews cannot be moved", async () => {
  await withTenantDbContext(userId, tenantId, async tx => {
    await assert.rejects(previewLegacyCashFixedDeposit(tx, tenantId, linkedId),
      (e: any) => e instanceof LegacyCashTransferError && /already linked/.test(e.message));
    await assert.rejects(transferLegacyCashFixedDeposit(tx, { ...input(), expectedAmount: 1 }),
      (e: any) => e instanceof LegacyCashTransferError && /changed since review/.test(e.message));
    const [source] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, sourceId));
    assert.equal(source.reclassifiedToFixedIncomeId, null);
  });
});

test("transfer preserves source evidence and moves the current value once", async () => {
  await withTenantDbContext(userId, tenantId, async tx => {
    const preview = await previewLegacyCashFixedDeposit(tx, tenantId, sourceId);
    assert.equal(preview.amount, 736240);
    assert.equal(preview.ownerId, ownerId);
    assert.equal(preview.sourceDate, null);
  });
  const moved = await withTenantDbContext(userId, tenantId, tx =>
    transferLegacyCashFixedDeposit(tx, input()));
  await withTenantDbContext(userId, tenantId, async tx => {
    const [source] = await tx.select().from(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.id, sourceId)));
    const [destination] = await tx.select().from(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.id, moved.id));
    const [mark] = await tx.select().from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, tenantId), eq(assetValuationObservations.assetId, moved.id)));
    assert.equal(source.name, "Example Bank FD-Savings");
    assert.equal(source.reclassifiedToFixedIncomeId, moved.id);
    assert.equal(destination.instrumentType, "FIXED_DEPOSIT");
    assert.equal(destination.currentValue, 736240);
    assert.equal(destination.purchasePrice, null, "capital was not inferred from a balance");
    assert.equal(destination.purchaseDate, null);
    assert.equal(mark.valuationDate, "2026-08-28");
    assert.equal(mark.amount, "736240.00");
    assert.ok(!(await storage.getEquityLineHoldings("CASH", undefined, tenantId, tx))
      .some(row => row.id === sourceId), "moved source is no longer a current cash row");
    await assert.rejects(transferLegacyCashFixedDeposit(tx, input()),
      (e: any) => e instanceof LegacyCashTransferError && /already moved/.test(e.message));
  });
});