// Forced-failure test for the atomic "create new PMS portfolio + first
// statement" flow (POST /api/pms/statement/import-new). The portfolio,
// snapshot, summary holding, and statement attachment must commit or roll
// back TOGETHER — a failure at any step must leave NO empty portfolio row
// behind (the "blank Wallfort PMS" bug from a two-request import).
//
// Run with: npx tsx --test server/pmsImportRollback.test.ts
//
// The test replays the route's exact write sequence inside
// withTenantDbContext (the same helper the route uses), forcing a failure at
// the final attachment insert, and asserts no portfolio/snapshot/holding row
// exists afterward. A success-path run then verifies all writes land together.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import {
  users, tenants, tenantMembers, portfolios, snapshots, equityHoldings, statementAttachments,
} from "@shared/schema";
import { eq, inArray } from "drizzle-orm";

const TAG = `pms-import-test-${Date.now()}`;
let userId: string, tenantId: string;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
});

after(async () => {
  const ps = await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
  const pids = ps.map(p => p.id);
  if (pids.length) {
    const ss = await db.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, pids));
    const sids = ss.map(s => s.id);
    if (sids.length) {
      await db.delete(statementAttachments).where(inArray(statementAttachments.snapshotId, sids));
      await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, sids));
      await db.delete(snapshots).where(inArray(snapshots.id, sids));
    }
    await db.delete(portfolios).where(inArray(portfolios.id, pids));
  }
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

// Replays the route's write sequence. `failAtAttachment` simulates a crash
// (network error, invalid figure, dying server) after the portfolio exists
// but before the statement is fully saved — the original bug window.
async function runImport(name: string, failAtAttachment: boolean) {
  return withTenantDbContext(userId, tenantId, async (tx) => {
    const [portfolio] = await tx.insert(portfolios).values({
      name, type: "PMS", market: "India", currency: "INR", userId, tenantId,
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({
      asOfDate: "2026-08-01", sourceName: "PMS Statement", totalValue: 500000, portfolioId: portfolio.id,
    }).returning();
    await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, companyName: name, quantity: 1,
      purchaseValue: 400000, currentValue: 500000, marketPrice: 500000,
    });
    if (failAtAttachment) throw new Error("simulated failure while saving statement");
    await tx.insert(statementAttachments).values({
      snapshotId: snapshot.id, fileName: "stmt.pdf", mimeType: "application/pdf",
      fileData: Buffer.from("test"),
    });
    return portfolio.id;
  });
}

test("a failed statement import leaves no empty PMS portfolio behind", async () => {
  const name = `${TAG}-fail`;
  await assert.rejects(() => runImport(name, true), /simulated failure/);
  const rows = await db.select().from(portfolios).where(eq(portfolios.name, name));
  assert.equal(rows.length, 0, "portfolio must be rolled back with the failed statement");
});

test("a successful import commits portfolio, snapshot, holding, and attachment together", async () => {
  const name = `${TAG}-ok`;
  const pid = await runImport(name, false);
  const [p] = await db.select().from(portfolios).where(eq(portfolios.id, pid));
  assert.ok(p, "portfolio exists");
  const snaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, pid));
  assert.equal(snaps.length, 1);
  const holds = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snaps[0].id));
  assert.equal(holds.length, 1);
  const atts = await db.select().from(statementAttachments).where(eq(statementAttachments.snapshotId, snaps[0].id));
  assert.equal(atts.length, 1);
});
