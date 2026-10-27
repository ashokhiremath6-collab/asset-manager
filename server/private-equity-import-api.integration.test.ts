import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { eq, and } from "drizzle-orm";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { users, tenants, tenantMembers, entities, privateEquityFunds, assetValuationObservations,
  holdingCorrections, auditLogs } from "@shared/schema";

test("reviewed PE statement updates the selected investment, preserves identity/history, and cannot create accidental duplicates", { timeout: 60_000 }, async () => {
  const tag = `pe-import-review-${randomUUID()}`;
  let userId = "";
  const tenantIds: string[] = [];
  let server: ReturnType<typeof createServer> | undefined;
  try {
    const [user] = await db.insert(users).values({ username: tag, password: "test-only" }).returning();
    userId = user.id;
    const [workspace, foreign] = await db.insert(tenants).values([
      { name: tag, slug: tag }, { name: `${tag}-foreign`, slug: `${tag}-foreign` },
    ]).returning();
    tenantIds.push(workspace.id, foreign.id);
    await db.insert(tenantMembers).values({ tenantId: workspace.id, userId, role: "owner", status: "active" });
    const [owner, parsedOwner] = await db.insert(entities).values([
      { tenantId: workspace.id, userId, name: `${tag}-short-owner` },
      { tenantId: workspace.id, userId, name: `${tag}-long-owner` },
    ]).returning();
    const [original] = await db.insert(privateEquityFunds).values({
      tenantId: workspace.id, userId, entityId: owner.id, fundName: "Green Stone",
      nav: 3365900, calledCapital: 3365900, committedCapital: 3365900,
      investmentDate: "2020-01-01", currency: "INR",
    }).returning();
    const [otherScheme, foreignFund] = await db.insert(privateEquityFunds).values([
      { tenantId: workspace.id, userId, entityId: owner.id, fundName: "Greenstone Fund - Scheme II", nav: 123 },
      { tenantId: foreign.id, userId, fundName: "Foreign investment", nav: 456 },
    ]).returning();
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
    const url = `http://127.0.0.1:${(server.address() as any).port}/api/private-equity/bulk-create`;
    const extracted: any = {
      fundName: "Greenstone Fund - Scheme I - Class A2", entityId: parsedOwner.id,
      entityName: parsedOwner.name, currency: "INR", committedCapital: 10000000, calledCapital: 3365900,
      investmentDate: "2026-08-14",
    };
    async function post(funds: any[], asOfDate: string | null = null) {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ funds, asOfDate }) });
      return { status: response.status, body: await response.json() as any };
    }
    async function current() {
      const [row] = await db.select().from(privateEquityFunds).where(eq(privateEquityFunds.id, original.id));
      return row;
    }
    const unknown = await post([extracted]);
    assert.equal(unknown.status, 409);
    assert.equal(unknown.body.code, "PE_IMPORT_REVIEW_REQUIRED");
    assert.equal((await current()).committedCapital, 3365900);
    const reviewed = { ...extracted, importAction: "update", targetFundId: original.id };
    const update = await post([reviewed]);
    assert.equal(update.status, 200, JSON.stringify(update.body));
    assert.equal(update.body.funds[0].action, "updated");
    assert.equal(update.body.funds[0].id, original.id);
    const saved = await current();
    assert.equal(saved.fundName, original.fundName);
    assert.equal(saved.entityId, owner.id);
    assert.equal(saved.investmentDate, "2020-01-01");
    assert.equal(saved.nav, 3365900, "a capital-only statement must not become a NAV update");
    assert.equal(saved.committedCapital, 10000000);
    const exactMarks = () => db.select().from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, workspace.id),
      eq(assetValuationObservations.assetId, original.id),
    ));
    assert.equal((await exactMarks()).length, 0);
    const marked = { ...reviewed, nav: 3600000 };
    assert.equal((await post([marked], "2026-10-20")).status, 200);
    assert.equal((await post([marked], "2026-10-20")).status, 200);
    assert.equal((await exactMarks()).length, 1, "repeat imports do not duplicate the statement mark");
    const older = await post([{ ...marked, nav: 3400000, calledCapital: 3000000 }], "2026-09-01");
    assert.equal(older.status, 200);
    assert.equal((await current()).nav, 3600000, "older evidence cannot replace the latest current NAV");
    assert.equal((await current()).calledCapital, 3365900);
    assert.equal((await exactMarks()).length, 2, "older evidence is retained for history");
    assert.equal((await post([{ ...marked, nav: 999 }], "2026-10-20")).status, 409);
    assert.equal((await current()).nav, 3600000, "a failed conflicting mark rolls back its register update");
    assert.equal((await post([{ ...reviewed, targetFundId: foreignFund.id }])).status, 409);
    assert.equal((await post([{ ...reviewed, currency: "USD" }])).status, 409);
    const countBefore = await db.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, workspace.id));
    const atomic = await post([
      { ...reviewed, committedCapital: 7 },
      { ...extracted, fundName: "Unreviewed second row" },
    ]);
    assert.equal(atomic.status, 409);
    assert.equal((await current()).committedCapital, 10000000, "all destinations validate before any write");
    assert.equal((await post([reviewed, reviewed])).status, 409);
    const created = await post([{ ...extracted, fundName: "Deliberately new fund", importAction: "create",
      nav: 0, calledCapital: 0, distributions: 0 }], "2026-10-20");
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.funds[0].action, "created");
    assert.equal(created.body.funds[0].nav, 0, "explicit zero is not missing NAV");
    assert.equal((await post([{ ...created.body.funds[0], importAction: "create" }], "2026-10-20")).status, 409);
    const after = await db.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, workspace.id));
    assert.equal(after.length, countBefore.length + 1, "only the deliberate create adds an investment");
    assert.equal(after.find(row => row.id === otherScheme.id)?.nav, 123, "other schemes remain untouched");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    for (const tenantId of tenantIds) {
      await db.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId));
      await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
      await db.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
      await db.delete(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenantId));
      await db.delete(entities).where(eq(entities.tenantId, tenantId));
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
  }
});
