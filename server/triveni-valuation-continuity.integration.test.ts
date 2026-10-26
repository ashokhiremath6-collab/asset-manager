import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { saveDashboardValuationReading } from "./dashboard-valuation-reading";
import { TRIVENI_ALLOTMENT_IDS, TRIVENI_CONTINUITY_SNAPSHOT } from "./reviewed-triveni-continuity";
import { users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings, auditLogs, systemCache, tradeTransactions } from "@shared/schema";

test("Dashboard, Family Summary and Stocks retain omitted allotments beside the fresh purchase at one dated close", async () => {
  const tag = `power-price-${randomUUID()}`;
  let userId = "", tenantId = "", portfolioId = "", snapshotId = "";
  let server: ReturnType<typeof createServer> | undefined;
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-22T14:00:00Z") });
  const getSystemCache = storage.getSystemCache.bind(storage);
  mock.method(storage, "getSystemCache", async (key: string) => key === "daily_market_close_quotes"
    ? { key, updatedAt: new Date(), value: JSON.stringify({
      resolverVersion: 21, refreshedAt: "2026-10-22T13:00:00Z",
      quotes: {
        "TRIVENIPT.NS": { price: 505.35, currency: "INR", source: "yahoo",
          observedAt: "2026-10-21T03:45:00Z", priceBasis: "completed-close" },
        "TRIVENI.NS": { price: 234.54, currency: "INR", source: "yahoo",
          observedAt: "2026-10-22T03:45:00Z", priceBasis: "completed-close" },
      },
    }) } : getSystemCache(key));
  try {
    [userId] = (await db.insert(users).values({ username: tag, password: "test-only" }).returning()).map(row => row.id);
    [tenantId] = (await db.insert(tenants).values({ name: tag, slug: tag }).returning()).map(row => row.id);
    await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
    const owners = await db.insert(entities).values(["a", "b", "c"].map(suffix => ({
      tenantId, userId, name: `${tag}-${suffix}`,
    }))).returning();
    [portfolioId] = (await db.insert(portfolios).values({
      tenantId, userId, name: tag, type: "DIRECT_EQUITY", currency: "INR", market: "India",
    }).returning()).map(row => row.id);
    // Mirror the actual omission: three saved allotments in the previous
    // statement, but only the fresh purchase copied to the reviewed note.
    // Never overwrite a pre-existing record when using exact recovery IDs.
    assert.equal((await db.select().from(snapshots).where(eq(snapshots.id, TRIVENI_CONTINUITY_SNAPSHOT))).length, 0);
    const [sourceSnapshot] = await db.insert(snapshots).values({
      portfolioId, asOfDate: "2026-10-12", sourceName: "Saved demerger evidence", totalValue: 23349263.4,
    }).returning();
    [snapshotId] = (await db.insert(snapshots).values({
      id: TRIVENI_CONTINUITY_SNAPSHOT,
      portfolioId, asOfDate: "2026-10-21", sourceName: "Reviewed contract note", totalValue: 23349263.4,
    }).returning()).map(row => row.id);
    const lots = await db.insert(equityHoldings).values([
      { entityId: owners[0].id, companyName: "Triveni Power Transmission Ltd", quantity: 20100, purchaseValue: 10210800, currentValue: 13060980, ticker: "TRIVENIPT" },
      { entityId: owners[1].id, companyName: "Triveni Power Transmission Ltd", quantity: 8300, purchaseValue: 3469400, currentValue: 5393340, ticker: "TRIVENIPT" },
      { entityId: owners[2].id, companyName: "Triveni Power Transmission Ltd", quantity: 7533, purchaseValue: 2885139, currentValue: 4894943.4, ticker: "TRIVENIPT" },
      { entityId: owners[2].id, companyName: "TRIVENI POWER TRANSM", quantity: 11000, purchaseValue: 5888970.53, currentValue: null, ticker: "TRIVENI" },
    ].map((row, index) => ({
      ...row,
      id: index < 3 ? TRIVENI_ALLOTMENT_IDS[index] : "d71247ce-6a53-4a38-b51a-f318b3ef1a16",
      snapshotId: index < 3 ? sourceSnapshot.id : snapshotId,
      rawRowJson: index < 3 ? { mergerEventId: `${tag}-${index}` } : null,
      currency: "INR", isin: "INE2WKE01011",
    }))).returning();
    await db.insert(tradeTransactions).values(lots.map((lot, index) => ({
      tenantId, portfolioId, entityId: lot.entityId, appliedHoldingId: lot.id,
      name: lot.companyName, isin: lot.isin, currency: "INR",
      action: index === 3 ? "BUY" : "MERGER_IN",
      quantity: lot.quantity!, amount: index === 3 ? lot.purchaseValue! : 0,
      tradeDate: index === 3 ? "2026-10-21" : "2026-07-28",
    })));
    const originalLedger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    const priorValue = 11000 * 234.54;
    await saveDashboardValuationReading(tenantId, userId, {
      version: 1, scope: `${tenantId}::all::u0`, workspaceRevision: 0,
      valuationBasis: "completed-close", calculatedAt: "2026-10-22T13:00:00Z",
      totalValue: priorValue, classes: { "Direct Equity": priorValue },
      positions: [{ key: `${portfolioId}:${lots[3].id}`, name: lots[3].companyName,
        assetClass: "Direct Equity", owner: owners[2].id, quantity: 11000, valueInr: priorValue,
        sourceRecord: snapshotId, source: "market-close", price: 234.54,
        priceDate: "2026-10-22", fxRate: 1, fxDate: "2026-10-22" }],
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: userId, username: tag, password: "test-only" };
      req.isAuthenticated = (() => true) as any;
      (req as any).session = {};
      next();
    });
    server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const response = await fetch(`${base}/api/dashboard`);
    const dashboard = await response.json() as any;
    assert.equal(response.status, 200, JSON.stringify(dashboard));
    const holdingsResponse = await fetch(`${base}/api/snapshots/${snapshotId}/holdings`);
    assert.equal(holdingsResponse.status, 200);
    const holdings = await holdingsResponse.json() as any[];
    assert.ok(Math.abs(dashboard.totalValue - 46933 * 505.35) < 0.01,
      JSON.stringify(holdings.map(row => ({ name: row.companyName, current: row.currentValue,
        reason: row.livePricingUnavailableReason, issue: row.workingHistoryIssue }))));
    assert.equal(dashboard.typeBreakdown["Direct Equity"], dashboard.totalValue);
    assert.equal(holdings.length, 4);
    for (const row of holdings) {
      assert.equal(row.marketPrice, 505.35);
      assert.equal(row.valuation.asOfDate, "2026-10-21", "stale close must not be relabelled today");
      assert.equal(row.workingHistoryIssue, undefined);
      assert.ok(Math.abs(row.currentValue - row.quantity * 505.35) < 0.01);
    }
    const retry = await fetch(`${base}/api/dashboard`);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json() as any).totalValue, dashboard.totalValue);
    const familyResponse = await fetch(`${base}/api/family-groups/summary`);
    const family = await familyResponse.json() as any;
    assert.equal(familyResponse.status, 200);
    assert.equal(family.knownValueInr, dashboard.totalValue,
      "Family Summary must use the same four-lot valuation, even without configured branches");
    assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId)), [lots[3]],
      "pricing and return reads must never rewrite approved position economics");
    assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, sourceSnapshot.id)), lots.slice(0, 3),
      "restored allotments remain immutable in their original source statement");
    assert.deepEqual(await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId)), originalLedger,
      "repeated valuation reads must neither replace allotments nor duplicate new purchases");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    mock.restoreAll();
    mock.timers.reset();
    if (tenantId) await db.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
    if (tenantId) await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    if (portfolioId) {
      const ownedSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
      for (const snapshot of ownedSnapshots) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
    }
    if (portfolioId) await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolioId));
    if (portfolioId) await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
    if (tenantId) {
      await db.delete(systemCache).where(eq(systemCache.key, `dashboard_classification_result:${tenantId}`));
      await db.delete(entities).where(eq(entities.tenantId, tenantId));
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
  }
});
