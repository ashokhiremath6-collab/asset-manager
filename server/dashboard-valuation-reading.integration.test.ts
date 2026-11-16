import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { auditLogs, tenants, tenantMembers, users, entities, portfolios, snapshots, equityHoldings, systemCache } from "@shared/schema";
import type { DashboardValuationReading } from "@shared/dashboard-valuation-reading";
import { db } from "./db";
import { saveDashboardValuationReading, DashboardConsistencyError, loadLastVerifiedDashboardReading, retryInterruptedDashboardRead } from "./dashboard-valuation-reading";
import { registerRoutes } from "./routes";
import { advanceWorkspaceRevision } from "./workspace-updates";

test("readings persist, unchanged reads keep the last difference, stale reads fail and tenant membership is enforced", async () => {
  const tag = `dashboard-reading-${randomUUID()}`;
  const userIds: string[] = [], tenantIds: string[] = [];
  try {
    for (const suffix of ["a", "b"]) {
      const [user] = await db.insert(users).values({ username: `${tag}-${suffix}`, password: "test-only" }).returning();
      userIds.push(user.id);
      const [tenant] = await db.insert(tenants).values({ name: `${tag}-${suffix}`, slug: `${tag}-${suffix}` }).returning();
      tenantIds.push(tenant.id);
      await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
    }
    const reading = (value: number, when: string, priceDate = "2026-10-21"): DashboardValuationReading => ({
      version: 1, scope: `${tenantIds[0]}::owner::u0`, calculatedAt: when, workspaceRevision: "1",
      totalValue: value, classes: { "Direct Equity": value },
      positions: [{ key: "stock", name: "Fixture stock", owner: "Owner", assetClass: "Direct Equity",
        valueInr: value, quantity: 10, price: value / 10, priceDate, fxRate: 1,
        fxDate: priceDate, source: "market-close", sourceRecord: "statement" }],
    });
    const first = await saveDashboardValuationReading(tenantIds[0], userIds[0], reading(1000, "2026-10-21T10:00:00Z"));
    assert.equal(first.status, "baseline");
    const second = await saveDashboardValuationReading(tenantIds[0], userIds[0], reading(1100, "2026-10-21T10:01:00Z"));
    assert.equal(second.delta, 100);
    assert.equal(second.unexplainedChange, false);
    const repeated = await saveDashboardValuationReading(tenantIds[0], userIds[0], reading(1100, "2026-10-21T10:02:00Z"));
    assert.equal(repeated.delta, 100, "a poll must not erase the last actual movement");
    const fallback = await loadLastVerifiedDashboardReading(tenantIds[0], userIds[0], reading(0, "").scope);
    assert.equal(fallback?.totalValue, 1100);
    assert.equal(await loadLastVerifiedDashboardReading(tenantIds[0], userIds[0], `${tenantIds[0]}::other::u0`), undefined,
      "an absent scope must not receive another selection's totals");
    assert.equal(await loadLastVerifiedDashboardReading(tenantIds[1], userIds[1], reading(0, "").scope), undefined,
      "another tenant must not receive the first tenant's saved totals");
    await assert.rejects(loadLastVerifiedDashboardReading(tenantIds[0], userIds[1], reading(0, "").scope), /not an active member/);
    const interrupted = new DashboardConsistencyError("Concurrent update", fallback, [], true);
    let attempts = 0;
    assert.equal(await retryInterruptedDashboardRead(async () => {
      if (++attempts === 1) throw interrupted;
      return 1200;
    }), 1200);
    assert.equal(attempts, 2);
    attempts = 0;
    await assert.rejects(retryInterruptedDashboardRead(async () => {
      attempts++;
      throw interrupted;
    }), error => error === interrupted && error.lastVerifiedDashboard?.totalValue === 1100);
    assert.equal(attempts, 2, "persistent interruption stops after one retry and retains only verified fallback");
    attempts = 0;
    await assert.rejects(retryInterruptedDashboardRead(async () => {
      attempts++;
      throw new DashboardConsistencyError("Older valuation evidence", fallback);
    }), /Older valuation evidence/);
    assert.equal(attempts, 1, "evidence rejection is never bypassed or retried");
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenantIds[0]));
    assert.equal(rows.length, 2);
    assert.equal((rows.find(row => (row.newValues as any).totalValue === 1100)!.newValues as any).positions[0].price, 110);
    await assert.rejects(saveDashboardValuationReading(tenantIds[0], userIds[0],
      reading(900, "2026-10-21T09:59:00Z")), DashboardConsistencyError);
    await assert.rejects(saveDashboardValuationReading(tenantIds[0], userIds[0],
      reading(900, "2026-10-21T10:03:00Z", "2026-10-20")), (error: unknown) => {
      assert.ok(error instanceof DashboardConsistencyError);
      assert.deepEqual(error.lastVerifiedDashboard, {
        calculatedAt: "2026-10-21T10:01:00Z", totalValue: 1100, classes: { "Direct Equity": 1100 },
      });
      assert.equal("positions" in error.lastVerifiedDashboard!, false, "fallback contains no cross-record detail");
      assert.deepEqual(error.evidenceRegressions, [{
        name: "Fixture stock", assetClass: "Direct Equity",
        previousPriceDate: "2026-10-21", receivedPriceDate: "2026-10-20",
        previousFxDate: "2026-10-21", receivedFxDate: "2026-10-20",
      }]);
      return true;
    });
    assert.equal((await db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenantIds[0]))).length, 2,
      "rejected totals must not replace or create verified receipts");
    await assert.rejects(saveDashboardValuationReading(tenantIds[0], userIds[1],
      reading(1100, "2026-10-21T10:04:00Z")), /not an active member/);
    const nextDay = await saveDashboardValuationReading(tenantIds[0], userIds[0],
      reading(1100, "2026-10-22T01:00:00Z"));
    assert.equal(nextDay.dailyBridge.comparison!.previousTotal, 1100);
    assert.equal(nextDay.dailyBridge.comparison!.delta, 0, "unchanged values still establish a new daily reading");
    const movement = await saveDashboardValuationReading(tenantIds[0], userIds[0],
      reading(1200, "2026-10-22T02:00:00Z", "2026-10-22"));
    assert.equal(movement.dailyBridge.comparison!.previousTotal, 1100);
    assert.equal(movement.dailyBridge.comparison!.currentTotal, 1200);
    assert.equal(movement.dailyBridge.comparison!.delta, 100);
    const sameDayPoll = await saveDashboardValuationReading(tenantIds[0], userIds[0],
      reading(1200, "2026-10-22T03:00:00Z", "2026-10-22"));
    assert.equal(sameDayPoll.dailyBridge.comparison!.previousTotal, 1100, "today's polls do not replace yesterday's baseline");
    const isolated = await saveDashboardValuationReading(tenantIds[1], userIds[1],
      { ...reading(500, "2026-10-21T10:05:00Z"), scope: `${tenantIds[1]}::owner::u0`,
        totalValue: 500, classes: { "Direct Equity": 500 }, positions: [] });
    assert.equal(isolated.status, "baseline");
  } finally {
    if (tenantIds.length) {
      await db.delete(auditLogs).where(inArray(auditLogs.tenantId, tenantIds));
      await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
      await db.delete(tenants).where(inArray(tenants.id, tenantIds));
    }
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  }
});

test("the real dashboard API saves its exact scoped total and reports a changed statement without inventing market movement", async () => {
  const tag = `dashboard-api-reading-${randomUUID()}`;
  let userId = "", tenantId = "", entityId = "", portfolioId = "", snapshotId = "";
  let server: Server | undefined;
  try {
    [userId] = (await db.insert(users).values({ username: tag, password: "test-only" }).returning()).map(row => row.id);
    [tenantId] = (await db.insert(tenants).values({ name: tag, slug: tag }).returning()).map(row => row.id);
    await db.insert(tenantMembers).values({ userId, tenantId, role: "owner", status: "active" });
    [entityId] = (await db.insert(entities).values({ name: tag, tenantId, userId }).returning()).map(row => row.id);
    [portfolioId] = (await db.insert(portfolios).values({
      name: tag, type: "DIRECT_EQUITY", currency: "INR", market: "India", tenantId, userId, entityId,
    }).returning()).map(row => row.id);
    [snapshotId] = (await db.insert(snapshots).values({
      portfolioId, asOfDate: "2026-10-20", sourceName: "Fixture statement", totalValue: 1000,
    }).returning()).map(row => row.id);
    await db.insert(equityHoldings).values({
      snapshotId, entityId, companyName: tag, currency: "INR", quantity: 10, marketPrice: 100,
      currentValue: 1000, purchaseValue: 900,
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: userId, username: tag, password: "test-only" } as any;
      req.isAuthenticated = (() => true) as any;
      (req as any).session = {};
      next();
    });
    server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const get = async () => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/dashboard?entityIds=${entityId}`);
      const body = await response.json() as any;
      assert.equal(response.status, 200, JSON.stringify(body));
      return body;
    };
    const first = await get();
    assert.equal(first.totalValue, 1000);
    assert.equal(first.typeBreakdown["Direct Equity"], 1000);
    assert.equal(first.valuationReading.status, "baseline");
    assert.equal(first.valuationReading.saved, true);
    assert.equal(first.marketCapDistribution.totalEquity, 1000);
    assert.equal(Object.values(first.marketCapDistribution.buckets).reduce((sum: number, value) => sum + Number(value), 0), 1000);
    await db.update(snapshots).set({ totalValue: 1100 }).where(eq(snapshots.id, snapshotId));
    await db.update(equityHoldings).set({ currentValue: 1100, marketPrice: 110 }).where(eq(equityHoldings.snapshotId, snapshotId));
    await advanceWorkspaceRevision(tenantId);
    const second = await get();
    assert.equal(second.totalValue, 1100);
    assert.equal(second.valuationReading.previousTotal, 1000);
    assert.equal(second.valuationReading.delta, 100);
    assert.equal(second.marketCapDistribution.totalEquity, 1100);
    assert.equal(second.valuationReading.unexplainedChange, true,
      "editing a stored statement must not be presented as a verified market gain");
  } finally {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (snapshotId) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
    if (snapshotId) await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
    if (portfolioId) await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
    if (entityId) await db.delete(entities).where(eq(entities.id, entityId));
    if (tenantId) {
      await db.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
      await db.delete(systemCache).where(eq(systemCache.key, `workspace-data-revision:v1:${tenantId}`));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
  }
});
