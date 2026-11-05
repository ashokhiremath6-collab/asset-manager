import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { reviewOrMovePms } from "./pms-alternatives-move";
import { auditLogs, entities, equityHoldings, pmsCashFlows, portfolios, snapshots,
  statementAttachments, tenantMembers, tenants, users } from "@shared/schema";

test("atomic in-place move preserves IDs, correction chains, statements and ownership; stale/replay/cross-workspace requests fail", async () => {
  const tag = `pms-alt-move-${Date.now()}`;
  const [user] = await db.insert(users).values({ username: tag, password: "test-only" }).returning();
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
  const rollback = new Error("roll back fixtures");
  try {
    await assert.rejects(withTenantDbContext(user.id, tenant.id, async tx => {
      const [owner] = await tx.insert(entities).values({ name: "Fixture Owner", tenantId: tenant.id, userId: user.id }).returning();
      const group = await tx.insert(portfolios).values(["old", "new"].map(() => ({
        name: "Fixture AIF", type: "PMS", currency: "INR", entityId: owner.id, tenantId: tenant.id, userId: user.id,
      }))).returning();
      const ids = group.map(p => p.id);
      const marks = await tx.insert(snapshots).values([
        { portfolioId: ids[0], asOfDate: "2026-09-30", totalValue: 100, sourceName: "PMS Statement" },
        { portfolioId: ids[1], asOfDate: "2026-10-31", totalValue: 120, sourceName: "PMS Statement" },
      ]).returning();
      const [holding] = await tx.insert(equityHoldings).values({
        snapshotId: marks[0].id, companyName: "Fixture AIF", quantity: 1, avgCost: 90,
        marketPrice: 100, currentValue: 100, purchaseValue: 90,
      }).returning();
      const [file] = await tx.insert(statementAttachments).values({
        snapshotId: marks[0].id, fileName: "fixture.pdf", mimeType: "application/pdf", fileData: Buffer.from("private fixture"),
      }).returning();
      const [original] = await tx.insert(pmsCashFlows).values({
        portfolioId: ids[0], tenantId: tenant.id, entityId: owner.id, currency: "INR",
        date: "2026-01-01", amount: 90, type: "INVESTMENT", actorUserId: user.id,
      }).returning();
      await tx.insert(pmsCashFlows).values({
        portfolioId: ids[0], tenantId: tenant.id, entityId: owner.id, currency: "INR",
        date: "2026-01-01", amount: 95, type: "INVESTMENT", actorUserId: user.id,
        entryKind: "CORRECTION", supersedesId: original.id,
      });
      const input = { tenantId: tenant.id, userId: user.id, id: ids[1] };
      const beforeFlows = await tx.select().from(pmsCashFlows).where(inArray(pmsCashFlows.portfolioId, ids));
      const beforeMarks = await tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids));
      const review = await reviewOrMovePms(tx, input);
      assert.equal(review.portfolioCount, 2); assert.equal(review.documentCount, 1);
      assert.equal(review.cashFlowCount, 2); assert.equal(review.latestValue, 120);
      await assert.rejects(reviewOrMovePms(tx, { ...input, reviewVersion: "0".repeat(64) }), /changed after the review/);
      assert.equal((await tx.select().from(portfolios).where(eq(portfolios.id, ids[0])))[0].type, "PMS");
      await assert.rejects(reviewOrMovePms(tx, { ...input, tenantId: "different-workspace" }), /not found/);
      await reviewOrMovePms(tx, { ...input, reviewVersion: review.reviewVersion });
      const after = await tx.select().from(portfolios).where(inArray(portfolios.id, ids));
      assert.equal(after.length, 2);
      assert.ok(after.every(p => p.type === "ALTERNATIVES" && p.category === "Other" && p.entityId === owner.id && p.currency === "INR"));
      assert.deepEqual(await tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids)), beforeMarks);
      assert.deepEqual(await tx.select().from(pmsCashFlows).where(inArray(pmsCashFlows.portfolioId, ids)), beforeFlows);
      assert.deepEqual((await tx.select().from(equityHoldings).where(eq(equityHoldings.id, holding.id)))[0], holding);
      assert.deepEqual((await tx.select().from(statementAttachments).where(eq(statementAttachments.id, file.id)))[0], file);
      const audit = await tx.select().from(auditLogs).where(eq(auditLogs.entityId, ids[1]));
      assert.equal(audit.length, 1); assert.equal(audit[0].actorUserId, user.id);
      assert.equal((audit[0].newValues as any).classificationOnly, true);
      await assert.rejects(reviewOrMovePms(tx, { ...input, reviewVersion: review.reviewVersion }), /no longer in PMS/);
      throw rollback;
    }), error => error === rollback);
  } finally {
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenant.id));
    await db.delete(tenants).where(eq(tenants.id, tenant.id));
    await db.delete(users).where(eq(users.id, user.id));
  }
});
