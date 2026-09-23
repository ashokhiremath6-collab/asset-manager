import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  entities,
  equityHoldings,
  fixedIncomeHoldings,
  manualAssetCashFlows,
  assetValuationObservations,
  pmsCashFlows,
  portfolios,
  snapshots,
  tradeTransactions,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";
import { db } from "./db";
import { storage } from "./storage";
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
      { tenantId, userId, entityId: null, instrumentName: "Unassigned Alternative", instrumentType: "OTHER",
        quantity: 1, purchasePrice: 80000, currentValue: 82000 },
    ]).returning();
    ids.push(...rows.map(row => row.id));
    const [originalFlow] = await tx.insert(manualAssetCashFlows).values({
      tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[0].id,
      entityId, currency: "INR", date: "2020-01-15", amount: "50000", type: "INVESTMENT",
      description: "Original bond purchase",
    }).returning();
    await tx.insert(manualAssetCashFlows).values({
      tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[0].id,
      entityId, currency: "INR", date: "2020-01-15", amount: "51000", type: "INVESTMENT",
      description: "Corrected bond purchase", entryKind: "CORRECTION", supersedesId: originalFlow.id,
    });
    await tx.insert(manualAssetCashFlows).values({
      tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[1].id,
      entityId, currency: "INR", date: "2025-01-01", amount: "1000", type: "INTEREST",
      grossAmount: "1100", withholdingTax: "100",
    });
    await tx.insert(manualAssetCashFlows).values({
      tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[4].id,
      entityId: null, currency: "INR", date: "2025-01-01", amount: "8000", type: "INTEREST",
      grossAmount: "8000", withholdingTax: "0",
    });
    await tx.insert(assetValuationObservations).values([
      { tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[0].id,
        assetName: rows[0].instrumentName, entityId, currency: "INR", valuationDate: "2025-09-23",
        amount: "60000", sourceType: "MANUAL" },
      { tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[3].id,
        assetName: rows[3].instrumentName, entityId, currency: "INR", valuationDate: "2025-09-23",
        amount: "70000", sourceType: "MANUAL" },
      { tenantId, actorUserId: userId, assetClass: "FIXED_INCOME", assetId: rows[3].id,
        assetName: rows[3].instrumentName, entityId, currency: "INR", valuationDate: "2025-09-23",
        amount: "71000", sourceType: "MANUAL" },
    ]);
    await tx.insert(tradeTransactions).values({
      tenantId, entityId, action: "BUY", name: rows[0].instrumentName, isin: rows[0].isin,
      portfolioType: "FIXED_INCOME", assetType: "fixed_income", quantity: 10, price: 5000,
      amount: 50000, currency: "INR", tradeDate: "2020-01-15", appliedHoldingId: rows[0].id,
    });
  });
});

after(async () => {
  if (!tenantId) return;
  await withTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId));
    await tx.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId));
    await tx.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    await tx.delete(pmsCashFlows).where(eq(pmsCashFlows.tenantId, tenantId));
    const ownedPortfolios = await tx.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
    const portfolioIds = ownedPortfolios.map(row => row.id);
    if (portfolioIds.length) {
      const ownedSnapshots = await tx.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, portfolioIds));
      const snapshotIds = ownedSnapshots.map(row => row.id);
      if (snapshotIds.length) await tx.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
      await tx.delete(snapshots).where(inArray(snapshots.portfolioId, portfolioIds));
    }
    // Archived source evidence references its destination portfolio.
    await tx.delete(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.tenantId, tenantId));
    await tx.delete(portfolios).where(eq(portfolios.tenantId, tenantId));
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
  assert.equal(sources.length, 2);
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
  assert.equal(sources.find(row => row.instrumentName === "Gold Bond")?.reclassifiedToPortfolioId, sgb.id);
  assert.ok(sources.every(row => row.reclassifiedAt));
  const portfolioSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, sgb.id));
  assert.deepEqual(portfolioSnapshots.map(row => row.asOfDate).sort(), ["2025-09-23", "2026-09-23"]);
  const snapshot = portfolioSnapshots.find(row => row.asOfDate === "2026-09-23")!;
  assert.equal(snapshot.totalValue, 65000);
  const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
  assert.equal(holding.quantity, 10);
  assert.equal(holding.purchaseValue, 50000);
  assert.equal(holding.currentValue, 65000);
  assert.equal((holding.rawRowJson as any).sourceRecordId, ids[0]);
  const migratedFlows = await withTenantDbContext(userId, tenantId, tx =>
    tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, sgb.id)));
  assert.equal(migratedFlows.length, 2);
  const original = migratedFlows.find(row => row.entryKind === "ORIGINAL")!;
  const correction = migratedFlows.find(row => row.entryKind === "CORRECTION")!;
  assert.equal(correction.supersedesId, original.id);
  assert.equal(correction.amount, 51000);
  assert.match(original.evidenceIdentity!, /^fixed_income:cash_flow:/);
  const [migratedTrade] = await withTenantDbContext(userId, tenantId, tx =>
    tx.select().from(tradeTransactions).where(eq(tradeTransactions.appliedHoldingId, ids[0])));
  assert.equal(migratedTrade.portfolioId, sgb.id);
  assert.equal(migratedTrade.portfolioType, "ALTERNATIVES");
  assert.equal(migratedTrade.assetType, "alternatives");

  const retry = await withTenantDbContext(userId, tenantId, tx =>
    transferFixedIncomeToAlternatives(tx, { tenantId, userId, ids: ids.slice(0, 2), valuationDate: "2026-09-23" }));
  assert.equal(retry.moved, 0);
  assert.equal(retry.alreadyMoved, 2);
});

test("conflicting history in one selected entry blocks the entire batch without moving a clean entry", async () => {
  await assert.rejects(
    withTenantDbContext(userId, tenantId, tx =>
      transferFixedIncomeToAlternatives(tx, { tenantId, userId, ids: ids.slice(2, 4), valuationDate: "2026-09-23" })),
    (error: any) => error instanceof FixedIncomeTransferError && /conflicting valuations/.test(error.message),
  );
  const sources = await db.select().from(fixedIncomeHoldings).where(inArray(fixedIncomeHoldings.id, ids.slice(2, 4)));
  assert.equal(sources.length, 2);
  assert.ok(sources.every(row => !row.reclassifiedAt));
  const destinations = await withTenantDbContext(userId, tenantId, tx => tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), inArray(portfolios.provenance, ids.slice(2, 4).map(id => `fixed_income:${id}`)),
  )));
  assert.equal(destinations.length, 0);
});

test("moves an unassigned holding and its unassigned ledger without weakening parent consistency", async () => {
  const result = await withTenantDbContext(userId, tenantId, tx =>
    transferFixedIncomeToAlternatives(tx, {
      tenantId, userId, ids: [ids[4]], valuationDate: "2026-09-23",
    }));
  assert.equal(result.moved, 1);
  const [destination] = await withTenantDbContext(userId, tenantId, tx =>
    tx.select().from(portfolios).where(eq(portfolios.provenance, `fixed_income:${ids[4]}`)));
  assert.equal(destination.entityId, null);
  const nativeFlows = await withTenantDbContext(userId, tenantId, tx =>
    tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, destination.id)));
  assert.equal(nativeFlows.length, 0);
  const [migratedFlow] = await withTenantDbContext(userId, tenantId, tx =>
    storage.getPmsCashFlows(destination.id, tx));
  assert.equal(migratedFlow.entityId, null);
  assert.equal(migratedFlow.tenantId, tenantId);
  assert.match(migratedFlow.id, /^fixed_income:/);
});