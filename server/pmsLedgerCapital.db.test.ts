import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, pool } from "./db";
import * as s from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import { storage } from "./storage";
import { activeCashFlows, buildPmsFundGroupKey } from "./pms-cash-flow-xirr";

after(() => pool.end());

test("all holding readers reconcile PMS source capital with the active mandate ledger without changing stored evidence", async () => {
  const rollback = new Error("rollback-fixture");
  try {
    await db.transaction(async tx => {
      const tag = `pms-reconcile-${randomUUID()}`;
      const [tenant] = await tx.insert(s.tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(s.entities).values({ tenantId: tenant.id, name: tag, type: "TRUST" }).returning();
      const [parent] = await tx.insert(s.portfolios).values({
        tenantId: tenant.id, name: tag, entityId: owner.id, type: "PMS", currency: "INR", purchaseDate: "28-01-2026",
      }).returning();
      const [snapshot] = await tx.insert(s.snapshots).values({
        tenantId: tenant.id, portfolioId: parent.id, asOfDate: "2026-10-01", sourceName: "PMS Statement", totalValue: 208541198.38,
      }).returning();
      const [holding] = await tx.insert(s.equityHoldings).values({
        snapshotId: snapshot.id, entityId: owner.id, companyName: tag, quantity: 1,
        purchaseValue: 120000000, currentValue: 208541198.38, rawRowJson: { isPmsMandate: true,
          pmsCapital: { basis: "legacy_unverified", investedCapital: 120000000, initialInvestment: 60000000 } },
      }).returning();
      const key = buildPmsFundGroupKey(parent);
      for (const [date, amount, sourceType, type] of [
        ["2026-01-28", 45000000, "MANUAL", "INVESTMENT"],
        ["2026-04-17", 15000000, "MANUAL", "INVESTMENT"],
        ["2026-06-24", 30000000, "MANUAL", "INVESTMENT"],
        ["2026-08-25", 30000000, "MANUAL", "CONTRIBUTION"],
        ["2026-09-16", 40000000, "MANUAL", "INVESTMENT"],
        ["2026-01-29", 45000000, "STATEMENT", "INVESTMENT"],
        ["2026-08-28", 30000000, "STATEMENT", "INVESTMENT"],
        ["2026-09-17", 40000000, "STATEMENT", "INVESTMENT"],
        ["2026-09-30", 7948.28, "STATEMENT", "WITHDRAWAL"],
      ] as const) await tx.insert(s.pmsCashFlows).values({
        tenantId: tenant.id, portfolioId: parent.id, entityId: owner.id, currency: "INR",
        fundGroupKey: sourceType === "MANUAL" ? tag.toUpperCase() : key,
        date, amount, sourceType, type, financialYear: "FY2026-27",
      });
      const effective = await overlayHoldingRows(tx, tenant.id, "equity_holding", [holding]);
      assert.equal(effective[0].purchaseValue, 160000000 - 7948.28);
      assert.equal(effective[0].pmsLedgerCapital.contributedCapital, 160000000);
      assert.equal(effective[0].gainValue, 208541198.38 + 7948.28 - 160000000);
      assert.equal(effective[0].pmsLedgerCapital.sourcePurchaseValue, 120000000);
      assert.equal(effective[0].pmsLedgerCapital.asOfDate, "2026-09-30");
      assert.equal(effective[0].rawRowJson.pmsCapital.investedCapital, 120000000);
      const ledger = await storage.getPmsCashFlows(parent.id, tx);
      assert.equal(ledger.length, 9, "source transactions stay append-only");
      assert.equal(activeCashFlows(ledger).filter(row => ["INVESTMENT", "CONTRIBUTION"].includes(row.type))
        .reduce((sum, row) => sum + row.amount, 0), 160000000);
      const otherTenant = await overlayHoldingRows(tx, randomUUID(), "equity_holding", [holding]);
      assert.equal(otherTenant[0].purchaseValue, 120000000, "a different tenant cannot project this ledger");
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
});
