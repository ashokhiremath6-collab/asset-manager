// Real route handlers + populated synthetic tenants; never production data.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import type { PoolClient } from "pg";
import {
  users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings,
  holdingCorrections, familyGroups, familyGroupMembers, systemCache,
} from "@shared/schema";
import { currentIstIsoDate } from "@shared/ist-date";
import { db, pool, navCachePool } from "./db";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { fetchAmfiCurrentNavs, setAmfiNavPersistence } from "./mf-data";

const TAG = `wealth-perf-${process.pid}-${Date.now()}`;
const PORTFOLIOS = 16;
const PER_SNAPSHOT = 12;
const ISIN = "INF987654321";
const NAV = 42;
const EXPECTED = (PORTFOLIOS * PER_SNAPSHOT * 10 + PORTFOLIOS) * NAV;
const userIds: string[] = [];
const tenantIds: string[] = [];
const portfolioIds: string[] = [];
const snapshotIds: string[] = [];
const groupIds: string[] = [];
let server: Server | undefined;
let baseUrl = "";
let navDate = "";
let instrument = false;
let statementQueries: string[] = [];
let originalFetch = globalThis.fetch;
let externalCalls = 0;
const originals = new Map<PoolClient, PoolClient["query"]>();

const trackClient = (client: PoolClient) => {
  if (originals.has(client)) return;
  const original = client.query;
  originals.set(client, original);
  client.query = function (...args: any[]) {
    const text = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
    const isStatement = /from "snapshots"|from "equity_holdings"/i.test(text);
    if (instrument && isStatement) statementQueries.push(text);
    // Deliberate latency catches query fan-out without depending on machine speed.
    if (instrument && isStatement && !args.some(arg => typeof arg === "function"))
      return new Promise(resolve => setTimeout(resolve, 15))
        .then(() => (original as any).apply(client, args));
    return (original as any).apply(client, args);
  } as PoolClient["query"];
};

function earlier(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
function amfiDate(iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  return `${date.getUTCDate()}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}
async function request(path: string, outsider = false) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { "x-fixture-outsider": outsider ? "yes" : "no" } });
  assert.equal(response.status, 200, `${path} must load`);
  return response.json();
}

before(async () => {
  pool.on("acquire", trackClient);
  const today = currentIstIsoDate();
  navDate = earlier(today, 1);
  for (let tenantIndex = 0; tenantIndex < 2; tenantIndex++) {
    const [user] = await db.insert(users).values({ username: `${TAG}-${tenantIndex}`, password: "synthetic-test-only" }).returning();
    userIds.push(user.id);
    const [tenant] = await db.insert(tenants).values({ name: `${TAG}-${tenantIndex}`, slug: `${TAG}-${tenantIndex}`, status: "active" }).returning();
    tenantIds.push(tenant.id);
    await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
    const owners = await db.insert(entities).values(Array.from({ length: 4 }, (_, i) => ({
      name: `${TAG}-${tenantIndex}-owner-${i}`, tenantId: tenant.id, userId: user.id,
    }))).returning();
    const [group] = await db.insert(familyGroups).values({ name: `${TAG}-${tenantIndex}-family`, tenantId: tenant.id }).returning();
    groupIds.push(group.id);
    await db.insert(familyGroupMembers).values(owners.map(owner => ({
      groupId: group.id, entityName: owner.name, tenantId: tenant.id,
    })));
    const seededPortfolios = await db.insert(portfolios).values(Array.from({
      length: tenantIndex === 0 ? PORTFOLIOS : 1,
    }, (_, i) => ({
      name: `${TAG}-${tenantIndex}-fund-${i}`, type: "MUTUAL_FUND", currency: "INR",
      market: "India", tenantId: tenant.id, userId: user.id, entityId: owners[i % owners.length].id,
    }))).returning();
    for (const [index, portfolio] of seededPortfolios.entries()) {
      portfolioIds.push(portfolio.id);
      for (let vintage = 2; vintage >= 0; vintage--) {
        const [snapshot] = await db.insert(snapshots).values({
          portfolioId: portfolio.id, asOfDate: earlier(navDate, vintage * 30),
          evidenceKind: "CURRENT", totalValue: PER_SNAPSHOT * 400,
        }).returning();
        snapshotIds.push(snapshot.id);
        const rows = await db.insert(equityHoldings).values(Array.from({ length: PER_SNAPSHOT }, (_, i) => ({
          snapshotId: snapshot.id, entityId: owners[index % owners.length].id,
          companyName: `${TAG} Growth Fund - Regular Plan - Growth`,
          accountId: `${TAG}-${tenantIndex}-${index}-${i}`, isin: ISIN,
          market: "India", currency: "INR", quantity: tenantIndex === 0 ? 10 : 9999,
          avgCost: 10, purchaseValue: 100, marketPrice: 40, currentValue: 400,
          purchaseDate: earlier(navDate, 365),
        }))).returning();
        if (vintage === 0 && tenantIndex === 0) await db.insert(holdingCorrections).values({
          tenantId: tenant.id, holdingFamily: "equity_holding", holdingId: rows[0].id,
          correctionMode: "OVERLAY", version: 1, beforeValues: { quantity: 10 },
          afterValues: { quantity: 11 }, actorUserId: user.id, reason: "Synthetic performance fixture",
        });
      }
    }
  }
  setAmfiNavPersistence({ load: async () => ({
    "999999": { nav: NAV, date: amfiDate(navDate), schemeName: `${TAG} Growth Fund - Regular Plan - Growth`, isinGrowth: ISIN, isinDiv: null },
  }), save: async () => {} });
  await fetchAmfiCurrentNavs();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const outsider = req.get("x-fixture-outsider") === "yes";
    req.user = { id: userIds[outsider ? 1 : 0], username: TAG, password: "synthetic-test-only" };
    req.isAuthenticated = () => true;
    (req as any).session = { activeTenantId: tenantIds[outsider ? 1 : 0] };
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
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    if (!String(input).startsWith(baseUrl)) {
      externalCalls++;
      throw new Error("Unexpected provider call in wealth-page display");
    }
    return originalFetch(input, init);
  }) as typeof fetch;
});

test("populated MF source reads collapse 64 historical queries to one scoped join", async () => {
  instrument = true;
  try {
    for (const id of portfolioIds.slice(0, PORTFOLIOS)) {
      const history = await storage.getSnapshotsByPortfolio(id);
      for (const snapshot of history) await storage.getHoldingsBySnapshot(snapshot.id);
    }
    assert.equal(statementQueries.length, PORTFOLIOS * 4, "The fixture must exercise real historical reads");
    statementQueries = [];
    const mf = await request("/api/portfolios/mf-consolidated");
    assert.equal(mf.totalSchemes, PORTFOLIOS * PER_SNAPSHOT);
    assert.equal(mf.totalValue, EXPECTED);
    assert.equal(statementQueries.length, 1, "Portfolio/history count must not increase source-query count");
    assert.match(statementQueries[0], /left join "equity_holdings"/i);
    assert.ok(mf.holdings.every((h: any) => h.entityId && h.priceDate === navDate));
    const corrected = mf.holdings.filter((h: any) => h.quantity === 11);
    assert.equal(corrected.length, PORTFOLIOS);
    assert.ok(corrected.every((h: any) => h.currentValue === 11 * NAV));
    // Display overlays must not write back corrected units or prices.
    const stored = await db.select().from(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds.slice(0, PORTFOLIOS * 3)));
    assert.ok(stored.every(row => row.quantity === 10 && row.marketPrice === 40));
    console.log(`[wealth-perf] synthetic holdings=${stored.length}; MF source queries=64 -> 1`);
  } finally { instrument = false; statementQueries = []; }
});

test("dashboard, family and fund views retain the same scoped dated value", async () => {
  const dashboard = await request("/api/dashboard");
  assert.equal(dashboard.totalValue, EXPECTED);
  const family = await request("/api/family-groups/summary");
  assert.equal(family.knownValueInr, EXPECTED);
  const outsider = await request("/api/portfolios/mf-consolidated", true);
  assert.equal(outsider.totalSchemes, PER_SNAPSHOT);
  assert.ok(outsider.totalValue > EXPECTED, "Separate tenant data must remain distinct");
  assert.equal(externalCalls, 0);
});

test("a slow or failed shared NAV reload cannot block populated wealth-page reads", async () => {
  let release!: (value: any) => void;
  const pending = new Promise<any>(resolve => { release = resolve; });
  let reads = 0;
  setAmfiNavPersistence({ load: () => { reads++; return pending; }, save: async () => {} });
  // Advance just the cache clock to trigger its cooldown, without redating marks.
  const originalNow = Date.now;
  const cacheClock = originalNow() + 30_001;
  Date.now = () => cacheClock;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const replies = await Promise.race([
      Promise.all([
        request("/api/portfolios/mf-consolidated"),
        request("/api/dashboard"),
        request("/api/family-groups/summary"),
      ]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Populated pages waited on the stalled NAV reload")), 5000);
      }),
    ]);
    assert.equal(reads, 1);
    assert.equal(replies[0].totalValue, EXPECTED);
    assert.equal(replies[1].totalValue, EXPECTED);
    assert.equal(replies[2].knownValueInr, EXPECTED);
    release(null);
    await fetchAmfiCurrentNavs();
    Date.now = () => cacheClock + 30_001;
    setAmfiNavPersistence({ load: async () => { throw new Error("Synthetic cache failure"); }, save: async () => {} });
    const recovered = await request("/api/portfolios/mf-consolidated");
    assert.equal(recovered.totalValue, EXPECTED);
    assert.ok(recovered.holdings.every((h: any) => h.priceDate === navDate));
    assert.equal(externalCalls, 0);
  } finally {
    if (timer) clearTimeout(timer);
    release(null);
    Date.now = originalNow;
  }
});

after(async () => {
  instrument = false;
  globalThis.fetch = originalFetch;
  pool.removeListener("acquire", trackClient);
  for (const [client, query] of originals) client.query = query;
  if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  setAmfiNavPersistence({ load: async () => null, save: async () => {} });
  // Only delete rows belonging to the unique synthetic tenant IDs above.
  for (const id of tenantIds) {
    await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, id));
    await db.delete(familyGroupMembers).where(eq(familyGroupMembers.tenantId, id));
    await db.delete(systemCache).where(eq(systemCache.key, `workspace-data-revision:v1:${id}`));
    await db.delete(systemCache).where(eq(systemCache.key, `dashboard_classification_result:${id}`));
  }
  if (snapshotIds.length) {
    await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
    await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
  }
  if (portfolioIds.length) await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
  if (groupIds.length) await db.delete(familyGroups).where(inArray(familyGroups.id, groupIds));
  for (const id of tenantIds) {
    await db.delete(entities).where(eq(entities.tenantId, id));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, id));
    await db.delete(tenants).where(eq(tenants.id, id));
  }
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  await Promise.all([pool.end(), navCachePool.end()]);
});
