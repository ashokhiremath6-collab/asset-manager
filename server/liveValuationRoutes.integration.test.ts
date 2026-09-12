// Requires the normal development test database schema.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";
import {
  entities, equityHoldings, familyGroupMembers, familyGroups, portfolios,
  snapshots, systemCache, tenantMembers, tenants, users,
} from "@shared/schema";
import { currentIstIsoDate } from "@shared/ist-date";
import { db } from "./db";
import { registerRoutes } from "./routes";

const TAG = `live-route-fx-${process.pid}-${Date.now()}`;
let server: Server | undefined;
let baseUrl = "";
let tenantId = "";
let userId = "";
let entityId = "";
let portfolioId = "";
let snapshotId = "";
let foreignHoldingId = "";
let mfPortfolioId = "";
let mfSnapshotId = "";
let incompletePortfolioId = "";
let incompleteSnapshotId = "";
let incompleteHoldingId = "";
let familyGroupId = "";
let previousCache: { key: string; value: string; updatedAt: Date } | undefined;

before(async () => {
  [previousCache] = await db.select().from(systemCache)
    .where(eq(systemCache.key, "daily_market_close_quotes")).limit(1);
  const today = currentIstIsoDate();
  await db.insert(systemCache).values({
    key: "daily_market_close_quotes",
    value: JSON.stringify({
      resolverVersion: 14,
      marketDate: today,
      attemptedMarketDate: today,
      completedMarketDate: today,
      refreshedAt: `${today}T11:00:00.000Z`,
      quotes: {
        "USDINR=X": {
          price: 85,
          currency: "INR",
          source: "yahoo",
          observedAt: `${today}T10:00:00.000Z`,
        },
      },
    }),
  }).onConflictDoUpdate({
    target: systemCache.key,
    set: {
      value: JSON.stringify({
        resolverVersion: 14,
        marketDate: today,
        attemptedMarketDate: today,
        completedMarketDate: today,
        refreshedAt: `${today}T11:00:00.000Z`,
        quotes: {
          "USDINR=X": {
            price: 85, currency: "INR", source: "yahoo",
            observedAt: `${today}T10:00:00.000Z`,
          },
        },
      }),
      updatedAt: new Date(),
    },
  });

  [userId] = (await db.insert(users).values({
    username: `${TAG}-user`, password: "test-only",
  }).returning({ id: users.id })).map(row => row.id);
  [tenantId] = (await db.insert(tenants).values({
    name: TAG, slug: TAG, status: "active",
  }).returning({ id: tenants.id })).map(row => row.id);
  await db.insert(tenantMembers).values({ tenantId, userId, role: "admin" });
  [entityId] = (await db.insert(entities).values({
    name: `${TAG}-entity`, tenantId, userId,
  }).returning({ id: entities.id })).map(row => row.id);
  [familyGroupId] = (await db.insert(familyGroups).values({
    tenantId, name: `${TAG}-family`,
  }).returning({ id: familyGroups.id })).map(row => row.id);
  await db.insert(familyGroupMembers).values({
    tenantId, groupId: familyGroupId, entityName: `${TAG}-entity`,
  });
  [portfolioId] = (await db.insert(portfolios).values({
    name: `${TAG}-foreign`, type: "FOREIGN_STOCKS", currency: "USD",
    market: "US", tenantId, userId, entityId, familyGroupId,
  }).returning({ id: portfolios.id })).map(row => row.id);
  [snapshotId] = (await db.insert(snapshots).values({
    portfolioId, asOfDate: today, evidenceKind: "CURRENT", totalValue: 10,
  }).returning({ id: snapshots.id })).map(row => row.id);
  [incompletePortfolioId] = (await db.insert(portfolios).values({
    name: `${TAG}-incomplete`, type: "DIRECT_EQUITY", currency: "INR",
    market: "US", tenantId, userId, entityId, familyGroupId,
  }).returning({ id: portfolios.id })).map(row => row.id);
  [incompleteSnapshotId] = (await db.insert(snapshots).values({
    portfolioId: incompletePortfolioId, asOfDate: today,
    evidenceKind: "CURRENT", totalValue: 10,
  }).returning({ id: snapshots.id })).map(row => row.id);
  [incompleteHoldingId] = (await db.insert(equityHoldings).values({
    snapshotId: incompleteSnapshotId, entityId,
    companyName: `${TAG}-missing-fx`, currency: "CAD",
    quantity: 1, currentValue: 10, purchaseValue: 8,
  }).returning({ id: equityHoldings.id })).map(row => row.id);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: userId, username: `${TAG}-user`, password: "test-only" };
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) =>
      server!.close(error => error ? reject(error) : resolve()));
  }
  if (mfSnapshotId) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, mfSnapshotId));
  if (mfSnapshotId) await db.delete(snapshots).where(eq(snapshots.id, mfSnapshotId));
  if (mfPortfolioId) await db.delete(portfolios).where(eq(portfolios.id, mfPortfolioId));
  if (foreignHoldingId) await db.delete(equityHoldings).where(eq(equityHoldings.id, foreignHoldingId));
  if (snapshotId) await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
  if (incompleteHoldingId) await db.delete(equityHoldings).where(eq(equityHoldings.id, incompleteHoldingId));
  if (incompleteSnapshotId) await db.delete(snapshots).where(eq(snapshots.id, incompleteSnapshotId));
  if (incompletePortfolioId) await db.delete(portfolios).where(eq(portfolios.id, incompletePortfolioId));
  if (portfolioId) await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  if (familyGroupId) await db.delete(familyGroupMembers).where(eq(familyGroupMembers.groupId, familyGroupId));
  if (familyGroupId) await db.delete(familyGroups).where(eq(familyGroups.id, familyGroupId));
  if (entityId) await db.delete(entities).where(eq(entities.id, entityId));
  if (tenantId) await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  if (tenantId) await db.delete(tenants).where(eq(tenants.id, tenantId));
  if (userId) await db.delete(users).where(eq(users.id, userId));
  if (previousCache) {
    await db.insert(systemCache).values(previousCache).onConflictDoUpdate({
      target: systemCache.key,
      set: { value: previousCache.value, updatedAt: previousCache.updatedAt },
    });
  } else {
    await db.delete(systemCache).where(eq(systemCache.key, "daily_market_close_quotes"));
  }
});

test("foreign summary converts a snapshot-only USD portfolio with persisted daily FX", async () => {
  const response = await fetch(`${baseUrl}/api/portfolios/foreign-summary`);
  assert.equal(response.status, 200);
  const body = await response.json() as any;
  assert.equal(body.portfolioCount, 1);
  assert.equal(body.totalStocks, 0);
  assert.equal(body.knownValueInr, 850);
  assert.equal(body.totalValueInr, 850);
  assert.equal(body.valuationComplete, true);
  assert.deepEqual(body.warnings, []);
});

test("dashboard and family handlers expose incomplete valuation with known INR subtotal", async () => {
  // The canonical LRS register needs a real position, unlike the separate
  // snapshot-only foreign-summary case above.
  [foreignHoldingId] = (await db.insert(equityHoldings).values({
    snapshotId, entityId, companyName: `${TAG}-usd-position`, currency: "USD",
    quantity: 1, currentValue: 10, purchaseValue: 8,
  }).returning({ id: equityHoldings.id })).map(row => row.id);
  const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`);
  assert.equal(dashboardResponse.status, 200);
  const dashboard = await dashboardResponse.json() as any;
  assert.equal(dashboard.valuationComplete, false);
  assert.equal(dashboard.knownValueInr, 850);
  assert.ok(Array.isArray(dashboard.valuationWarnings) && dashboard.valuationWarnings.length > 0);

  const familyResponse = await fetch(`${baseUrl}/api/family-groups/summary`);
  assert.equal(familyResponse.status, 200);
  const family = await familyResponse.json() as any;
  assert.equal(family.valuationComplete, false);
  assert.equal(family.knownValueInr, 850);
  assert.ok(Array.isArray(family.valuationWarnings) && family.valuationWarnings.length > 0);
  assert.equal(family.groups.find((group: any) => group.id === familyGroupId)?.totalCurrent, 850);
});

test("MF gain percentages use effective cost and valuation, preserving imported records", async () => {
  [mfPortfolioId] = (await db.insert(portfolios).values({
    name: `${TAG}-mutual-funds`, type: "MUTUAL_FUND", currency: "INR", tenantId, userId, entityId,
  }).returning({ id: portfolios.id })).map(row => row.id);
  [mfSnapshotId] = (await db.insert(snapshots).values({
    portfolioId: mfPortfolioId, asOfDate: "2026-09-10", totalValue: 15328079.54,
  }).returning({ id: snapshots.id })).map(row => row.id);
  const rows = await db.insert(equityHoldings).values([
    { snapshotId: mfSnapshotId, companyName: `${TAG}-loss`, entityId, currency: "INR", quantity: 24179.12,
      purchaseValue: 15802491, currentValue: 15327869.54, gainPct: 37, purchaseDate: "27-02-2026" },
    { snapshotId: mfSnapshotId, companyName: `${TAG}-profit`, entityId, currency: "INR", quantity: 1,
      purchaseValue: 100, currentValue: 110, gainPct: -15 },
    { snapshotId: mfSnapshotId, companyName: `${TAG}-zero-cost`, entityId, currency: "INR", quantity: 1,
      purchaseValue: 0, currentValue: 50, gainPct: 37 },
    { snapshotId: mfSnapshotId, companyName: `${TAG}-missing-cost`, entityId, currency: "INR", quantity: 1,
      purchaseValue: null, currentValue: 50, gainPct: 37 },
  ]).returning();
  const response = await fetch(`${baseUrl}/api/portfolios/mf-consolidated`);
  assert.equal(response.status, 200);
  const body = await response.json() as any;
  const byId = new Map(body.holdings.map((h: any) => [h.id, h])) as Map<string, any>;
  assert.ok(Math.abs(byId.get(rows[0].id).gainPct - (-3.00346)) < 0.0001);
  assert.ok(Math.abs(byId.get(rows[0].id).gainValue - (-474621.46)) < 1);
  assert.equal(byId.get(rows[1].id).gainPct, 10);
  assert.equal(byId.get(rows[2].id).gainPct, null);
  assert.equal(byId.get(rows[3].id).gainPct, null);
  const [stored] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, rows[0].id));
  assert.equal(stored.gainPct, 37, "read-time calculation must preserve the source statement");
  assert.equal(stored.purchaseDate, "27-02-2026");
});