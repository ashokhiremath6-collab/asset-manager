import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import type { PoolClient } from "pg";
import { users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings,
  holdingCorrections, tradeTransactions } from "@shared/schema";
import { currentIstIsoDate } from "@shared/ist-date";
import { selectNewestDirectEquityHoldings } from "../client/src/lib/direct-equity-consolidation";
import { db, pool, navCachePool } from "./db";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { loadDirectStockSnapshotBatch } from "./direct-stock-snapshot-batch";
import { withTenantDbContext } from "./tenantContext";

const TAG = `stock-speed-${process.pid}-${Date.now()}`;
const BOOKS = 12, VINTAGES = 3, ROWS = 6;
const userIds: string[] = [], tenantIds: string[] = [], portfolioIds: string[] = [], snapshotIds: string[] = [];
const ownerIds: string[][] = [];
const queries: string[] = [];
const originals = new Map<PoolClient, PoolClient["query"]>();
let instrument = false, server: Server | undefined, baseUrl = "";
let originalFetch = globalThis.fetch;
const track = (client: PoolClient) => {
  if (originals.has(client)) return;
  const original = client.query;
  originals.set(client, original);
  client.query = function (...args: any[]) {
    const text = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
    if (instrument && /from "snapshots"|from "equity_holdings"/i.test(text)) queries.push(text);
    return (original as any).apply(client, args);
  } as PoolClient["query"];
};
function daysBefore(days: number) {
  const date = new Date(`${currentIstIsoDate()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
async function request(path: string, outsider = false) {
  const reply = await fetch(`${baseUrl}${path}`, { headers: { "x-fixture-outsider": outsider ? "1" : "0" } });
  assert.equal(reply.status, 200);
  return reply.json();
}
before(async () => {
  pool.on("acquire", track);
  for (let t = 0; t < 2; t++) {
    const [user] = await db.insert(users).values({ username: `${TAG}-${t}`, password: "synthetic-only" }).returning();
    userIds.push(user.id);
    const [tenant] = await db.insert(tenants).values({ name: `${TAG}-${t}`, slug: `${TAG}-${t}`, status: "active" }).returning();
    tenantIds.push(tenant.id);
    await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
    const owners = await db.insert(entities).values(Array.from({ length: 4 }, (_, i) => ({
      name: `${TAG}-${t}-owner-${i}`, tenantId: tenant.id, userId: user.id,
    }))).returning();
    ownerIds.push(owners.map(o => o.id));
    for (let p = 0; p < (t === 0 ? BOOKS : 1); p++) {
      const owner = owners[p % 4];
      const [book] = await db.insert(portfolios).values({
        name: `${TAG}-${t}-Direct Stocks`, type: "DIRECT_EQUITY", currency: "INR", market: "India",
        tenantId: tenant.id, userId: user.id, entityId: owner.id,
      }).returning();
      portfolioIds.push(book.id);
      for (let vintage = VINTAGES - 1; vintage >= 0; vintage--) {
        const [snapshot] = await db.insert(snapshots).values({
          portfolioId: book.id, asOfDate: daysBefore(1 + vintage * 30),
          createdAt: new Date(Date.now() + p * 1000 - vintage * 100000),
          evidenceKind: vintage === 2 ? "HISTORY_ONLY" : "CURRENT",
        }).returning();
        snapshotIds.push(snapshot.id);
        const holdings = await db.insert(equityHoldings).values(Array.from({ length: ROWS }, (_, i) => ({
          snapshotId: snapshot.id, entityId: owner.id, companyName: `${TAG} Security ${i}`,
          isin: `INE${777770000 + i}`, currency: "INR", market: "India",
          quantity: t === 0 ? 10 : 9999, avgCost: 10, purchaseValue: t === 0 ? 100 : 99990,
          marketPrice: 40, currentValue: t === 0 ? 400 : 399960, purchaseDate: daysBefore(366),
          // A newest owner marker must consume that owner's slice without
          // causing the older visible position to return.
          rawRowJson: p === BOOKS - 1 && vintage === 0 ? { __removedDirectStock: true } : null,
        }))).returning();
        if (t === 0 && p === BOOKS - 4 && vintage === 0) {
          await db.insert(holdingCorrections).values({
            tenantId: tenant.id, holdingFamily: "equity_holding", holdingId: holdings[0].id,
            correctionMode: "OVERLAY", version: 1, beforeValues: { quantity: 10, purchaseValue: 100, currentValue: 400 },
            afterValues: { quantity: 11, purchaseValue: 110, currentValue: 440 },
            actorUserId: user.id, reason: "Synthetic speed-test correction",
          });
        }
      }
    }
  }
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const t = req.get("x-fixture-outsider") === "1" ? 1 : 0;
    req.user = { id: userIds[t], username: TAG, password: "synthetic-only" };
    req.isAuthenticated = () => true;
    (req as any).session = { activeTenantId: tenantIds[t] };
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    if (!String(input).startsWith(baseUrl)) throw new Error("Unexpected external quote fetch");
    return originalFetch(input, init);
  }) as typeof fetch;
});

test("current stocks use five data requests instead of 48, with identical corrected owner slices", async () => {
  instrument = true; queries.length = 0;
  const index = await request("/api/direct-stocks/snapshot-index");
  instrument = false;
  assert.equal(queries.length, 1, "one tenant-scoped source join");
  assert.equal(index.length, BOOKS * VINTAGES);
  const ids = new Set(selectNewestDirectEquityHoldings(index, () => true).map(h => h.snapshotId));
  assert.equal(ids.size, 4, "one newest snapshot per owner, including the removed-owner marker");
  const needed = await Promise.all(index.filter((e: any) => ids.has(e.snapshotId)).map(async (e: any) => ({
    ...e, holdings: await request(`/api/snapshots/${e.snapshotId}/holdings`),
  })));
  const fastRows = selectNewestDirectEquityHoldings(needed, () => true);
  // Independent legacy retrieval: every snapshot's existing enriched endpoint.
  const legacy = await Promise.all(index.map(async (e: any) => ({
    ...e, holdings: await request(`/api/snapshots/${e.snapshotId}/holdings`),
  })));
  const legacyRows = selectNewestDirectEquityHoldings(legacy, () => true);
  const economics = (rows: any[]) => rows.map(h => ({
    id: h.id, owner: h.entityId, quantity: h.quantity, cost: h.purchaseValue,
    value: h.currentValue, date: h.purchaseDate, valuation: h.valuation, irr: h.irr,
    category: h.stockCategoryAllocations,
  })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(economics(fastRows), economics(legacyRows));
  assert.equal(fastRows.length, 3 * ROWS);
  assert.ok(fastRows.some(h => h.quantity === 11 && h.purchaseValue === 110));
  assert.ok(!fastRows.some(h => h.entityId === ownerIds[0][3]));
  assert.deepEqual(
    economics(selectNewestDirectEquityHoldings(needed, h => h.entityId === ownerIds[0][1])),
    economics(selectNewestDirectEquityHoldings(legacy, h => h.entityId === ownerIds[0][1])),
  );
  console.log(`Stock list source requests: ${BOOKS + BOOKS * VINTAGES} → ${1 + ids.size}`);
});

test("history source reads are batched and retain storage projections and tenant isolation", async () => {
  instrument = true; queries.length = 0;
  const history = await request("/api/trade-transactions/direct-equity-complete-history");
  instrument = false;
  assert.equal(queries.length, 1, "history must not read once per portfolio or statement");
  assert.ok(history.currentHoldingCount > 0);
  const primaryIndex = await request("/api/direct-stocks/snapshot-index");
  const otherIndex = await request("/api/direct-stocks/snapshot-index", true);
  assert.equal(otherIndex.length, VINTAGES);
  assert.ok(otherIndex.every((e: any) => !primaryIndex.some((p: any) => p.snapshotId === e.snapshotId)));
  await withTenantDbContext(userIds[0], tenantIds[0], async tx => {
    const batch = await loadDirectStockSnapshotBatch(tx, tenantIds[0], portfolioIds);
    assert.equal(batch.size, BOOKS, "foreign portfolio IDs cannot enter the batch");
    for (const [portfolioId, entries] of batch) {
      const oldSnapshots = await storage.getSnapshotsByPortfolio(portfolioId, tx);
      assert.deepEqual(entries.map(e => e.latest), oldSnapshots);
      for (const entry of entries) {
        const byId = (rows: any[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
        assert.deepEqual(byId(entry.holdings), byId(await storage.getHoldingsBySnapshot(entry.latest.id, tx)));
      }
    }
  });
  console.log(`Stock history source reads: ${BOOKS + BOOKS * VINTAGES} → 1`);
});

after(async () => {
  instrument = false; globalThis.fetch = originalFetch;
  pool.removeListener("acquire", track);
  for (const [client, original] of originals) client.query = original;
  if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(err => err ? reject(err) : resolve()));
  for (const tenantId of tenantIds) {
    await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
  }
  if (snapshotIds.length) {
    await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
    await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
  }
  if (portfolioIds.length) await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
  for (const tenantId of tenantIds) {
    await db.delete(entities).where(eq(entities.tenantId, tenantId));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
    await db.delete(tenants).where(eq(tenants.id, tenantId));
  }
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  await Promise.all([pool.end(), navCachePool.end()]);
});
