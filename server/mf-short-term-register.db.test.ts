import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { applyMfShortTermRegister } from "./mf-short-term-register";
import { overlayHoldingRows } from "./holding-corrections";
import { users, tenants, entities, mfReconciliationRuns, mfReconciliationItems, equityLineHoldings,
  debtFunds, mfReconciliationEvents } from "@shared/schema";

test("MF Central creates and links STF rows without changing Debt Funds or ownership", async () => {
  const rollback = new Error("fixture rollback");
  await assert.rejects(db.transaction(async tx => {
    const tag = `mf-stf-${randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "test-only" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [owner, other] = await tx.insert(entities).values([
      { tenantId: tenant.id, userId: user.id, name: "Test owner" },
      { tenantId: tenant.id, userId: user.id, name: "Other test owner" },
    ]).returning();
    const [run] = await tx.insert(mfReconciliationRuns).values({ tenantId: tenant.id, createdByUserId: user.id,
      sessionId: tag, sourceFileHash: tag, sourceAsOfDate: "2026-08-01" }).returning();
    const [item] = await tx.insert(mfReconciliationItems).values({ tenantId: tenant.id, runId: run.id, sourceIndex: 0,
      sourceIsin: "INF000A01001", sourceFolio: "TEST-FOLIO", sourceSchemeName: "Test Liquid Fund",
      assignedEntityId: owner.id, sourceUnits: 100, sourceNav: 12, sourceValue: 1200, sourceTotalCost: 1000,
      matchStatus: "MISSING", resolution: "ASSIGNED", sourceRawJson: { publicIdentity: { register: "STF" } } }).returning();
    const apply = (source = item, id?: string) => applyMfShortTermRegister(tx, tenant.id, user.id, run, source, id, async () => []);
    await assert.rejects(apply({ ...item, sourceRawJson: {} }), /Confirm Short Term Funds/);
    const saved = await apply();
    assert.equal(saved.bucket, "STF");
    assert.equal(saved.entityName, owner.name);
    assert.equal(saved.purchaseValue, 1000);
    assert.equal(saved.currentValue, 1200);
    assert.equal((await tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenant.id))).length, 0);
    const [read] = await overlayHoldingRows(tx, tenant.id, "equity_line", [saved]);
    assert.equal(read.accountId, "TEST-FOLIO");
    assert.equal(read.asOfDate, "2026-08-01");
    const [next] = await tx.insert(mfReconciliationItems).values({ ...item, id: randomUUID(), sourceIndex: 1,
      sourceValue: 1250, sourceNav: 12.5 }).returning();
    await assert.rejects(apply(next), /already exist/);
    await assert.rejects(apply({ ...next, assignedEntityId: other.id }, saved.id), /another owner/);
    await assert.rejects(apply({ ...next, sourceFolio: "DIFFERENT-FOLIO" }, saved.id), /different ISIN or folio/);
    const linked = await apply(next, saved.id);
    assert.equal(linked.id, saved.id);
    assert.equal(linked.currentValue, 1250);
    assert.equal(linked.purchaseValue, 1000);
    const events = await tx.select().from(mfReconciliationEvents).where(eq(mfReconciliationEvents.tenantId, tenant.id));
    assert.equal(events.length, 2);
    assert.deepEqual(events.map(event => event.action).sort(), ["ADD_NEW", "LINK_EXISTING"]);
    assert.equal((await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenant.id))).length, 1);
    throw rollback;
  }), error => error === rollback);
});