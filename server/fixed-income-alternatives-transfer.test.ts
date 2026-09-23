import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  entities,
  equityHoldings,
  fixedIncomeHoldings,
  manualAssetCashFlows,
  portfolios,
  snapshots,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";
import { db } from "./db";
import { FixedIncomeTransferError, transferFixedIncomeToAlternatives } from "./fixed-income-alternatives-transfer";
import { withTenantDbContext } from "./tenantContext";

const tag = `fi-alt-transfer-${Date.now()}`;
let userId = "", tenantId = "", entityId = "";
const ids: string[] = [];

before(async () => {
  const [user] = await db.insert(users).values({ username: tag, password: "test" }).returning();
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  userId = user.id; tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async tx => {
    const [entity] = await tx.insert(entities).values({ tenantId, userId, name: "Transfer Owner" }).returning();
    entityId = entity.id;
    const rows = await tx.insert(fixedIncomeHoldings).values([
      { tenantId, userId, entityId, instrumentName: "Gold Bond", instrumentType: "SGB", isin: "IN0020200017",
        quantity: 10, purchasePrice: 5000, purchaseDate: "2020-01-15", currentValue: 65000, issuer: "GOI" },
      { tenantId, userId, entityId, instrumentName: "Private NCD", instrumentType: "NCD",
        quantity: 2, purchasePrice: 90000, purchaseDate: "2022-02-10", currentValue: 200000, couponRate: "9%" },
      { tenantId, userId, entityId, instrumentName: "Clean Entry", instrumentType: "OTHER",
        quantity: 1, purchasePrice: 50000, currentValue: 52000 },
      { tenantId, userId, entityId, instrumentName: "Entry With History", instrumentType: "OTHER",
        quantity: 1, purchasePrice: 70000, currentValue: 71000 },
    ]).returning();
    ids.push(...rows.map(row => row.id));
    await tx.insert(manualAssetCashFlows).values({
      tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[3].id,
      entityId, currency: "INR", date: "2025-01-01", amount: "1000", type: "INTEREST",
      grossAmount: "1100", withholdingTax: "100",
    });
  });
});

after(async () => {
  if (!tenantId) return;
  await withTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId));
    const ownedPortfolios = await tx.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
    const portfolioIds = ownedPortfolios.map(row => row.id);
    if (portfolioIds.length) {
      const ownedSnapshots = await tx.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, portfolioIds));
      const snapshotIds = ownedSnapshots.map(row => row.id);
      if (snapshotIds.length) await tx.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
      await tx.delete(snapshots).where(inArray(snapshots.portfolioId, portfolioIds));
    }
    await tx.delete(portfolios).where(eq(portfolios.tenantId, tenantId));
    await tx.delete(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.tenantId, tenantId));
    await tx.delete(entities).where(eq(entities.tenantId, tenantId));
  });
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

test("moves each selected Fixed Income entry to one Alternatives portfolio and retries idempotently", async () => {
  const result = await withTenantDbContext(userId, tenantId, tx =>
    transferFixedIncomeToAlternatives(tx, { tenantId, userId, ids: ids.slice(0, 2), valuationDate: "2026-09-23" }));
  assert.equal(result.moved, 2);
  assert.equal(result.alreadyMoved, 0);
  const sources = await db.select().from(fixedIncomeHoldings).where(inArray(fixedIncomeHoldings.id, ids.slice(0, 2)));
  assert.equal(sources.length, 0);
  const destinations = await withTenantDbContext(userId, tenantId, tx => tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), eq(portfolios.type, "ALTERNATIVES"),
  )));
  assert.equal(destinations.length, 2);
  assert.deepEqual(destinations.map(row => row.provenance).sort(), ids.slice(0, 2).map(id => `fixed_income:${id}`).sort());
  const sgb = destinations.find(row => row.name === "Gold Bond")!;
  assert.equal(sgb.category, "Commodity");
  assert.equal(sgb.entityId, entityId);
  assert.equal(sgb.purchaseDate, "2020-01-15");
  assert.equal(sgb.acquisitionCost, 50000);
  const [snapshot] = await db.select().from(snapshots).where(eq(snapshots.portfolioId, sgb.id));
  assert.equal(snapshot.asOfDate, "2026-09-23");
  assert.equal(snapshot.totalValue, 65000);
  const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
  assert.equal(holding.quantity, 10);
  assert.equal(holding.purchaseValue, 50000);
  assert.equal(holding.currentValue, 65000);
  assert.equal((holding.rawRowJson as any).sourceRecordId, ids[0]);

  const retry = await withTenantDbContext(userId, tenantId, tx =>
    transferFixedIncomeToAlternatives(tx, { tenantId, userId, ids: ids.slice(0, 2), valuationDate: "2026-09-23" }));
  assert.equal(retry.moved, 0);
  assert.equal(retry.alreadyMoved, 2);
});

test("history in one selected entry blocks the entire batch without moving a clean entry", async () => {
  await assert.rejects(
    withTenantDbContext(userId, tenantId, tx =>
      transferFixedIncomeToAlternatives(tx, { tenantId, userId, ids: ids.slice(2), valuationDate: "2026-09-23" })),
    (error: any) => error instanceof FixedIncomeTransferError && /dated cash-flow/.test(error.message),
  );
  const sources = await db.select().from(fixedIncomeHoldings).where(inArray(fixedIncomeHoldings.id, ids.slice(2)));
  assert.equal(sources.length, 2);
  const destinations = await withTenantDbContext(userId, tenantId, tx => tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), inArray(portfolios.provenance, ids.slice(2).map(id => `fixed_income:${id}`)),
  )));
  assert.equal(destinations.length, 0);
});