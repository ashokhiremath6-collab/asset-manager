import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, eq } from "drizzle-orm";
import { db, pool } from "./db";
import * as s from "@shared/schema";
import { preservePmsInitialCapital } from "./pms-initial-capital";
after(() => pool.end());

test("July → August → re-import preserves confirmed capital, owner isolation and original evidence atomically", async () => {
  const rollback = new Error("rollback-fixture");
  try {
    await db.transaction(async tx => {
      const tag = `capital-fixture-${randomUUID()}`;
      const [user] = await tx.insert(s.users).values({ username: tag, password: "not-a-login" }).returning();
      const [tenant] = await tx.insert(s.tenants).values({ name: tag, slug: tag }).returning();
      await tx.insert(s.tenantMembers).values({ tenantId: tenant.id, userId: user.id, role: "owner", status: "active" });
      await tx.execute(sql`select set_config('app.active_tenant_id', ${tenant.id}, true), set_config('app.current_user_id', ${user.id}, true)`);
      const [owner, otherOwner] = await tx.insert(s.entities).values([
        { name: `${tag}-one`, tenantId: tenant.id }, { name: `${tag}-two`, tenantId: tenant.id },
      ]).returning();
      const scope = { name: "Synthetic strategy", entityId: owner.id, currency: "INR" };
      const createPortfolio = async (entityId: string, currency = "INR") =>
        (await tx.insert(s.portfolios).values({ ...scope, entityId, currency, tenantId: tenant.id, userId: user.id, type: "PMS" }).returning())[0];
      const first = await createPortfolio(owner.id);
      const save = async (portfolio: typeof first, date: string, currentValue: number, capital: any) => {
        const [snapshot] = await tx.insert(s.snapshots).values({
          portfolioId: portfolio.id, asOfDate: date, sourceName: "PMS Statement", totalValue: currentValue,
        }).returning();
        return (await tx.insert(s.equityHoldings).values({
          snapshotId: snapshot.id, entityId: portfolio.entityId, companyName: scope.name,
          quantity: 1, purchaseValue: capital.initialInvestment, currentValue,
          rawRowJson: { isPmsMandate: true, pmsCapital: capital },
        }).returning())[0];
      };
      const july = await preservePmsInitialCapital(tx, tenant.id, scope, 3500000);
      const original = await save(first, "2026-07-31", 13920478, july);
      const august = await preservePmsInitialCapital(tx, tenant.id, scope, null);
      assert.equal(august.initialInvestment, 3500000);
      await save(first, "2026-08-31", 14637929.50, august);
      const reimport = await createPortfolio(owner.id);
      const repeated = await preservePmsInitialCapital(tx, tenant.id, scope, null);
      await save(reimport, "2026-08-31", 14637929.50, repeated);
      assert.equal(repeated.initialInvestment, 3500000);
      await assert.rejects(() => preservePmsInitialCapital(tx, tenant.id, scope, 14637929.50), /conflicts/);
      assert.equal((await preservePmsInitialCapital(tx, tenant.id, { ...scope, entityId: otherOwner.id }, null)).initialInvestment, null);
      assert.equal((await preservePmsInitialCapital(tx, tenant.id, { ...scope, currency: "USD" }, null)).initialInvestment, null);
      const [unchanged] = await tx.select().from(s.equityHoldings).where(eq(s.equityHoldings.id, original.id));
      assert.deepEqual(unchanged.rawRowJson, original.rawRowJson);
      assert.equal(unchanged.purchaseValue, 3500000);
      const [corpusSnapshot] = await tx.insert(s.snapshots).values({
        portfolioId: first.id, asOfDate: "2026-09-01", sourceName: "Manual PMS corpus", totalValue: 15137929.50,
      }).returning();
      await tx.insert(s.equityHoldings).values({
        snapshotId: corpusSnapshot.id, entityId: owner.id, companyName: scope.name, quantity: 1,
        purchaseValue: 4000000, currentValue: 15137929.50, rawRowJson: { isPmsMandate: true },
      });
      const afterTopUp = await preservePmsInitialCapital(tx, tenant.id, scope, null);
      assert.equal(afterTopUp.initialInvestment, 3500000, "initial capital must not change after a top-up");
      assert.equal(afterTopUp.investedCapital, 4000000, "a holdings report must not erase a real top-up");
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});