import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { users, tenants, tenantMembers } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createImportDraft, getImportDraft, updateImportDraft, assertDraftVersion } from "./import-drafts";

test("durable draft retains source, deduplicates retries, scopes access and rolls back application state", async () => {
  const tag = `draft-test-${crypto.randomUUID()}`;
  const [user] = await db.insert(users).values({ username: tag, password: "test-only" }).returning();
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  try {
    await db.insert(tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
    const input = { tenantId: tenant.id, userId: user.id, kind: "PMS",
      fileName: "changed-layout.pdf", mimeType: "application/pdf",
      fileData: Buffer.from("original source retained even when extraction fails") };
    const draft = await withTenantDbContext(user.id, tenant.id, tx => createImportDraft(tx, input));
    const retry = await withTenantDbContext(user.id, tenant.id, tx => createImportDraft(tx, input));
    assert.equal(retry.id, draft.id);
    await assert.rejects(withTenantDbContext(user.id, tenant.id, tx =>
      getImportDraft(tx, crypto.randomUUID(), draft.id)), /not found/i);
    const reviewed = await withTenantDbContext(user.id, tenant.id, tx => updateImportDraft(tx, draft, user.id,
      "review_accepted", { status: "REVIEWED", review: { name: "Manual review", asOfDate: "2026-09-30", currentValue: 0 },
        issues: ["Changed layout: user checked the original report"] }));
    assert.throws(() => assertDraftVersion(reviewed, draft.version), /changed/i);
    assert.deepEqual(reviewed.fileData, input.fileData);
    assert.equal(reviewed.review?.currentValue, 0);
    assert.equal(reviewed.audit.at(-1)?.review?.currentValue, 0);
    await assert.rejects(withTenantDbContext(user.id, tenant.id, async tx => {
      await updateImportDraft(tx, reviewed, user.id, "applied", { status: "APPLIED" });
      throw new Error("simulated financial transaction rollback");
    }), /rollback/);
    const saved = await withTenantDbContext(user.id, tenant.id, tx => getImportDraft(tx, tenant.id, draft.id));
    assert.equal(saved.status, "REVIEWED");
    assert.equal(saved.version, reviewed.version);
    assert.deepEqual(saved.fileData, input.fileData);
  } finally {
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenant.id));
    await db.delete(tenants).where(eq(tenants.id, tenant.id));
    await db.delete(users).where(eq(users.id, user.id));
  }
});
