import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { contractNoteImports, tenantMembers, tenants, users } from "@shared/schema";
import { registerFinancialAuditRoutes } from "./financial-audit";

const tag = `audit-notes-${crypto.randomUUID()}`;
let userId: string, tenantId: string, otherTenantId: string, server: Server, base: string;
before(async () => {
  const [user] = await db.insert(users).values({ username: tag, password: "test-only-not-a-login" }).returning();
  userId = user.id;
  const [tenant, other] = await db.insert(tenants).values([
    { name: tag, slug: tag }, { name: `${tag}-other`, slug: `${tag}-other` },
  ]).returning();
  tenantId = tenant.id; otherTenantId = other.id;
  await db.insert(tenantMembers).values([
    { tenantId, userId, role: "owner", status: "active" },
    { tenantId: otherTenantId, userId, role: "owner", status: "active" },
  ]);
  await db.insert(contractNoteImports).values([
    {
      tenantId, bucket: "PORTFOLIO", noteNumber: "old-note", tradeDate: "2026-10-30",
      createdAt: new Date("2026-10-31T04:21:59.397Z"), entryMode: "HISTORY_ONLY", tradesCount: 207,
      holdingsAppliedAt: new Date("2026-10-31T04:23:29.097Z"), holdingsAppliedBy: userId,
      holdingApplicationStatus: "APPLIED",
    },
    {
      tenantId: otherTenantId, bucket: "PORTFOLIO", noteNumber: "private-other-workspace",
      tradeDate: "2026-10-30", sourceMetadata: { importedByUserId: userId },
    },
  ]);
  const app = express();
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => true) as any;
    req.user = { id: userId } as any;
    req.session = { activeTenantId: tenantId } as any;
    next();
  });
  registerFinancialAuditRoutes(app);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}/api/financial-audit`;
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  for (const id of [tenantId, otherTenantId].filter(Boolean)) {
    await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, id));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, id));
    await db.delete(tenants).where(eq(tenants.id, id));
  }
  if (userId) await db.delete(users).where(eq(users.id, userId));
  await pool.end();
});
test("real audit query includes historical note import and application with correct actor/date, and isolates tenants", async () => {
  const response = await fetch(`${base}?from=2026-10-31&to=2026-10-31`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.rows.length, 2);
  assert.match(data.rows[0].description, /Applied to holdings/);
  assert.equal(data.rows[0].actor, tag);
  assert.equal(data.rows[1].actor, "Uploader not recorded");
  assert.match(data.rows[1].description, /Trade date 2026-10-30/);
  assert.doesNotMatch(JSON.stringify(data), /private-other-workspace|sourceMetadata|undoState/);
  const filtered = await (await fetch(`${base}?actor=${tag}&from=2026-10-31&to=2026-10-31`)).json();
  assert.equal(filtered.rows.length, 1);
  assert.match(filtered.rows[0].description, /Applied to holdings/);
  const tradeDate = await (await fetch(`${base}?from=2026-10-30&to=2026-10-30`)).json();
  assert.equal(tradeDate.rows.length, 0);
});
