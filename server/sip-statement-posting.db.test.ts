import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, eq } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db, pool } from "./db";
import * as s from "@shared/schema";
import { confirmFundHistory, fundHistoryReview, parseFundHistory } from "./fund-history-import";
import { overlayHoldingRows } from "./holding-corrections";

after(() => pool.end());
test("statement-confirmed SIP applies once, preserves the baseline and rejects stale review", async () => {
  const rollback = new Error("rollback-sip-fixture");
  try {
    await db.transaction(async tx => {
      const tag = `sip-test-${randomUUID()}`;
      const [actor] = await tx.insert(s.users).values({ username: tag, password: "test-only-not-a-login" }).returning();
      const [tenant] = await tx.insert(s.tenants).values({ name: tag, slug: tag }).returning();
      await tx.execute(sql`select set_config('app.active_tenant_id', ${tenant.id}, true)`);
      const [owner] = await tx.insert(s.entities).values({ tenantId: tenant.id, name: tag, type: "INDIVIDUAL" }).returning();
      const [portfolio] = await tx.insert(s.portfolios).values({
        tenantId: tenant.id, name: tag, entityId: owner.id, type: "MUTUAL_FUND", currency: "INR",
      }).returning();
      const [snapshot] = await tx.insert(s.snapshots).values({
        tenantId: tenant.id, portfolioId: portfolio.id, asOfDate: "2026-09-30", sourceName: "CAS Statement", totalValue: 12000,
      }).returning();
      const scheme = "Example Flexi Cap Fund Regular Growth";
      const [holding] = await tx.insert(s.equityHoldings).values({
        snapshotId: snapshot.id, entityId: owner.id, companyName: scheme,
        accountId: "TEST-FOLIO", isin: "INF000000001", quantity: 100,
        purchaseValue: 10000, currentValue: 12000, avgCost: 100, currency: "INR",
      }).returning();
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
        ["Scheme Name", "Transaction Description", "Date", "NAV", "Units", "Amount"],
        [scheme, "Purchase", "01-JUN-2026", 100, 100, 10000],
        [scheme, "SIP Purchase", "05-OCT-2026", 120, 10, 1200],
      ]), "Transactions");
      const source = parseFundHistory(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
      const review = await fundHistoryReview(tx, tenant.id, source, holding.id);
      assert.equal(review.balanced, true);
      assert.equal(review.applyCount, 1);
      assert.equal(review.projectedUnits, 110);
      assert.equal(review.projectedCost, 11200);
      const result = await confirmFundHistory(tx, tenant.id, source, actor.id, holding.id, review.receipt!, true);
      assert.equal(result.applied, 1);
      const [original] = await tx.select().from(s.equityHoldings).where(eq(s.equityHoldings.id, holding.id));
      assert.equal(original.quantity, 100, "original source balance is retained");
      const [effective] = await overlayHoldingRows(tx, tenant.id, "equity_holding", [original]);
      assert.equal(effective.quantity, 110);
      assert.equal(effective.purchaseValue, 11200);
      const fresh = await fundHistoryReview(tx, tenant.id, source, holding.id);
      assert.equal(fresh.rows.filter(row => row.status === "MATCHED").length, 2);
      assert.equal(fresh.applyCount, 0);
      const repeat = await confirmFundHistory(tx, tenant.id, source, actor.id, holding.id, fresh.receipt!, true);
      assert.equal(repeat.saved, 0);
      await assert.rejects(() => confirmFundHistory(tx, tenant.id, source, actor.id,
        holding.id, review.receipt!, true), /changed/);
      const [mandate] = await tx.insert(s.sipSchedules).values({
        tenantId: tenant.id, entityId: owner.id, schemeName: scheme, folio: "TEST-FOLIO",
        isin: "INF000000001", plan: "REGULAR", option: "GROWTH", amount: 1200,
        dayOfMonth: 5, startDate: "2026-10-01",
      }).returning();
      assert.equal(mandate.amount, 1200);
      const policies = await tx.execute(sql`select relrowsecurity, relforcerowsecurity
        from pg_class where oid='sip_schedules'::regclass`);
      assert.equal(policies.rows[0].relrowsecurity, true);
      assert.equal(policies.rows[0].relforcerowsecurity, true);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
});
