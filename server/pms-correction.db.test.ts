import { test, after } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { users, tenants, portfolios } from "@shared/schema";
import { activeCashFlows, calculatePmsXirrComparison } from "./pms-cash-flow-xirr";

after(() => pool.end());

test("PMS correction appends, retains original evidence, rejects stale edits and excludes superseded amounts", async () => {
  const rollback = new Error("rollback test fixtures");
  await assert.rejects(db.transaction(async tx => {
    const tag = `pms-correction-${crypto.randomUUID()}`;
    const [user] = await tx.insert(users).values({ username: tag, password: "test-only-not-a-login" }).returning();
    const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
    const [portfolio] = await tx.insert(portfolios).values({ name: tag, type: "ALTERNATIVES", tenantId: tenant.id, userId: user.id }).returning();
    // A transaction-local test role exercises forced RLS without borrowing the
    // unrelated, intentionally bank-only runtime role. Role creation rolls back.
    const role = `pms_correction_${crypto.randomUUID().replaceAll("-", "")}`;
    await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`));
    await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${role}`));
    await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE ON pms_cash_flows TO ${role}`));
    await tx.execute(sql.raw(`GRANT SELECT ON portfolios TO ${role}`));
    await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
    const original = await storage.createPmsCashFlow({
      portfolioId: portfolio.id, tenantId: tenant.id, actorUserId: user.id,
      currency: "INR", date: "2026-08-01", amount: 156007.5, type: "INVESTMENT",
      evidenceReference: "test-source", sourceType: "MANUAL",
    }, tx);
    const corrected = await storage.updatePmsCashFlow(original.id, { type: "DISTRIBUTION", actorUserId: user.id }, tx);
    assert.ok(corrected);
    assert.notEqual(corrected.id, original.id);
    assert.equal(corrected.supersedesId, original.id);
    assert.equal(corrected.entryKind, "CORRECTION");
    assert.equal(corrected.evidenceReference, original.evidenceReference);
    assert.deepEqual(await storage.getPmsCashFlow(original.id, tx), original);
    await assert.rejects(storage.updatePmsCashFlow(original.id, { type: "INTEREST", actorUserId: user.id }, tx), /already been corrected/);
    const all = await storage.getPmsCashFlows(portfolio.id, tx);
    assert.equal(all.length, 2);
    assert.deepEqual(activeCashFlows(all).map(flow => flow.type), ["DISTRIBUTION"]);
    const comparison = calculatePmsXirrComparison({ flows: all, currentValue: 6473544, terminalDate: "2026-08-04" });
    assert.equal(comparison.totalInvested, 0);
    assert.equal(comparison.totalReturned, 156007.5);
    assert.equal(comparison.calculatedXirr, null);
    const next = await storage.updatePmsCashFlow(corrected.id, { amount: 160000, actorUserId: user.id }, tx);
    assert.equal(next?.supersedesId, corrected.id);
    assert.deepEqual(activeCashFlows(await storage.getPmsCashFlows(portfolio.id, tx)).map(flow => flow.amount), [160000]);
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${crypto.randomUUID()}, true)`);
    assert.equal(await storage.updatePmsCashFlow(next!.id, { amount: 170000, actorUserId: user.id }, tx), undefined);
    throw rollback;
  }), error => error === rollback);
});