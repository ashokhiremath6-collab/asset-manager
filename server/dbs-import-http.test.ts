import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { dbsStatementDocuments, entities, equityHoldings, portfolios, snapshots, tenantMembers, tenants, users } from "@shared/schema";
import { dbsPdf } from "./test-fixtures/dbs-investment";
import { clearDatedFxCacheForTests } from "./dated-fx";

const tag = `dbs-gate-${crypto.randomUUID()}`;
let userId = "", tenantId = "", entityId = "", base = "";
let server: Server | undefined;

before(async () => {
  [userId] = (await db.insert(users).values({ username: tag, password: "test-only" })
    .returning({ id: users.id })).map(row => row.id);
  [tenantId] = (await db.insert(tenants).values({ name: tag, slug: tag })
    .returning({ id: tenants.id })).map(row => row.id);
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  [entityId] = (await db.insert(entities).values({ tenantId, userId, name: "TEST OWNER" })
    .returning({ id: entities.id })).map(row => row.id);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: userId, username: tag, password: "test-only" };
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
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) =>
    server!.close(error => error ? reject(error) : resolve()));
  if (tenantId) {
    await db.delete(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId));
    const portfolioIds = (await db.select({ id: portfolios.id }).from(portfolios)
      .where(eq(portfolios.tenantId, tenantId))).map(row => row.id);
    if (portfolioIds.length) {
      const snapshotIds = (await db.select({ id: snapshots.id }).from(snapshots)
        .where(inArray(snapshots.portfolioId, portfolioIds))).map(row => row.id);
      if (snapshotIds.length) {
        await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
        await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
      }
      await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
    }
  }
  if (entityId) await db.delete(entities).where(eq(entities.id, entityId));
  if (tenantId) await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  if (tenantId) await db.delete(tenants).where(eq(tenants.id, tenantId));
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

test("DBS PDF preview is server-owned; unrechecked confirmation writes nothing", async () => {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dbsPdf())], { type: "application/pdf" }), "synthetic-dbs.pdf");
  const preview = await fetch(`${base}/api/snapshots/upload-wealth-register`,
    { method: "POST", body: form });
  assert.equal(preview.status, 200, JSON.stringify(await preview.clone().json()));
  const body = await preview.json();
  assert.equal(body.sourceKind, "dbs-investment-statement");
  assert.equal(body.groups.length, 1);
  assert.equal(body.groups[0].holdings.length, 1);
  assert.ok(body.parseSessionId);
  const rejected = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parseSessionId: body.parseSessionId, selectedGroups: [body.groups[0].groupKey],
      entitySelections: { [body.groups[0].groupKey]: entityId },
    }),
  });
  assert.equal(rejected.status, 409, JSON.stringify(await rejected.clone().json()));
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId))).length, 0);

  const selection = {
    parseSessionId: body.parseSessionId, selectedGroups: [body.groups[0].groupKey],
    entitySelections: { [body.groups[0].groupKey]: entityId },
  };
  const recheck = await fetch(`${base}/api/snapshots/recheck-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(selection),
  });
  assert.equal(recheck.status, 200, JSON.stringify(await recheck.clone().json()));
  const reviewed = await recheck.json();
  assert.ok(reviewed.reconciliationReceipt);
  const changed = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...selection, entitySelections: { [body.groups[0].groupKey]: crypto.randomUUID() },
      reconciliationReceipt: reviewed.reconciliationReceipt,
      reconciliationFingerprint: reviewed.reconciliationFingerprint }),
  });
  assert.equal(changed.status, 409);
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId))).length, 0);

  const originalFetch = globalThis.fetch;
  clearDatedFxCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("finance.yahoo.com/v8/finance/chart/SGDINR")) {
      return Promise.resolve(new Response(JSON.stringify({ chart: { result: [{
        meta: { symbol: "SGDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2026-08-31T10:00:00.000Z") / 1000],
        indicators: { quote: [{ close: [60] }] },
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    const acknowledgment = Object.values(reviewed.reconciliations as Record<string, any>)
      .filter(row => row.status === "UNAVAILABLE").map(row => row.key);
    const confirmation = {
      ...selection, unavailableReconciliationKeys: acknowledgment,
      reconciliationReceipt: reviewed.reconciliationReceipt,
      reconciliationFingerprint: reviewed.reconciliationFingerprint,
    };
    const save = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmation),
    });
    assert.equal(save.status, 200, JSON.stringify(await save.clone().json()));
    const saved = await save.json();
    assert.equal(saved.created.length, 1);
    const [portfolio] = await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId));
    assert.equal(portfolio.entityId, entityId);
    const [snapshot] = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
    assert.equal(holding.currentValue, 7200);
    const [document] = await db.select().from(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId));
    assert.deepEqual(document.fileData, dbsPdf());
    const repeat = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmation),
    });
    assert.equal(repeat.status, 200, JSON.stringify(await repeat.clone().json()));
    assert.equal((await repeat.json()).created[0].status, "already imported");
    assert.equal((await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id))).length, 1);
    assert.equal((await db.select().from(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId))).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearDatedFxCacheForTests();
  }
});