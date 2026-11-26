import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, eq, desc } from "drizzle-orm";
import { db, pool } from "./db";
import { savePeAccounting, readPeAccounting, peAccountingWriteReady } from "./private-equity-accounting";
import { users, tenants, tenantMembers, entities, privateEquityFunds, manualAssetCashFlows,
  bankCashAccounts, bankCashBalances, peFundRecords } from "@shared/schema";

test("PE fund accounting preserves scope, opening capital, cash, allocations and correction lineage", async () => {
  const rollback = new Error("synthetic fixture rollback");
  try {
    await assert.rejects(db.transaction(async tx => {
      const actor = randomUUID(), tenant = randomUUID(), other = randomUUID(), owner = randomUUID(), fund = randomUUID(), bank = randomUUID();
      await tx.insert(users).values({ id: actor, username: `pe-accounting-${actor}`, password: "synthetic" });
      await tx.insert(tenants).values([{ id: tenant, slug: tenant, name: "Synthetic PE" }, { id: other, slug: other, name: "Other" }]);
      await tx.insert(tenantMembers).values({ tenantId: tenant, userId: actor, role: "owner", status: "active" });
      await tx.execute(sql`SELECT set_config('app.active_tenant_id',${tenant},true),set_config('app.current_user_id',${actor},true)`);
      assert.equal(await peAccountingWriteReady(tx), true);
      await tx.insert(entities).values({ id: owner, tenantId: tenant, name: "Synthetic owner" });
      await tx.insert(privateEquityFunds).values({ id: fund, tenantId: tenant, userId: actor, entityId: owner, fundName: "Synthetic PE", currency: "INR" });
      await tx.insert(bankCashAccounts).values({ id: bank, tenantId: tenant, entityId: owner, bankName: "Synthetic bank", createdBy: actor, currency: "INR" });
      await tx.insert(bankCashBalances).values({ tenantId: tenant, accountId: bank, balanceDate: "2026-01-01", latestBalance: "500", source: "manual" });
      await tx.insert(manualAssetCashFlows).values({ tenantId: tenant, entityId: owner, assetId: fund, assetClass: "PRIVATE_EQUITY",
        date: "2026-01-01", amount: "1000", type: "INVESTMENT", currency: "INR", actorUserId: actor, sourceType: "MANUAL" });
      const save = (kind: string, data: any, extra: any = {}) => savePeAccounting(tx, tenant, actor, fund, { kind, entityId: owner, data, ...extra });
      const reject = async (fn: () => Promise<any>, pattern: RegExp) => {
        await tx.execute(sql`SAVEPOINT rejected`);
        await assert.rejects(fn, pattern);
        await tx.execute(sql`ROLLBACK TO SAVEPOINT rejected`);
      };
      const baseline = { baselineDate: "2026-01-01", commitment: 2000, capitalPaid: 1000, capitalReturned: 0,
        units: 10, accountingPolicy: "PERSONAL", policyNotes: "Reviewed opening", category: "II" };
      await save("SETUP", baseline);
      const receipt = { distributionDate: "2026-02-01", receiptDate: "2026-02-01", reference: "D1",
        currency: "INR", status: "FINAL", components: [{ kind: "RETURN_OF_CAPITAL", amount: 200 }, { kind: "INTEREST", amount: 100 }],
        withholding: 10, deductions: 0, netReceipt: 290, cancelledUnits: 2, bankTreatment: "NO_BANK_LINK" };
      const first = await save("DISTRIBUTION", receipt);
      let view = await readPeAccounting(tx, tenant, fund, owner);
      assert.equal(view.summary.capitalPaid, 1000);
      assert.equal(view.summary.capitalReturned, 200);
      assert.equal(view.summary.unreturnedCapital, 800);
      assert.equal(view.summary.incomePaid, 100);
      assert.equal(view.summary.unitsHeld, 8);
      assert.equal(view.cashFlows.length, 2);
      const balance = async () => Number((await tx.select().from(bankCashBalances).where(eq(bankCashBalances.accountId, bank))
        .orderBy(desc(bankCashBalances.createdAt)).limit(1))[0].latestBalance);
      assert.equal(await balance(), 500); // Optional bank link means no cash mutation.
      await reject(() => save("DISTRIBUTION", receipt), /already exists/);
      await reject(() => savePeAccounting(tx, other, actor, fund, { entityId: owner, kind: "SETUP", data: baseline }), /not found/);
      await reject(() => savePeAccounting(tx, tenant, actor, fund, { entityId: "other-owner", kind: "SETUP", data: baseline }), /not found/);
      await reject(() => save("DISTRIBUTION", { ...receipt, reference: "USD", currency: "USD" }), /currency/);
      const corrected = await save("DISTRIBUTION", { ...receipt, netReceipt: 390,
        components: [{ kind: "RETURN_OF_CAPITAL", amount: 300 }, { kind: "INTEREST", amount: 100 }] },
      { entryKind: "CORRECTION", supersedesId: first.id, reason: "Correct source amount" });
      view = await readPeAccounting(tx, tenant, fund, owner);
      assert.equal(view.summary.unreturnedCapital, 700);
      assert.equal(view.cashFlows.length, 2); // First receipt is superseded.
      assert.equal(view.cashFlows.find(row => row.id === corrected.cashFlowId)?.amount, 390);
      await save("DISTRIBUTION", {}, { entryKind: "REVERSAL", supersedesId: corrected.id, reason: "Reverse reviewed receipt" });
      view = await readPeAccounting(tx, tenant, fund, owner);
      assert.equal(view.summary.unreturnedCapital, 1000);
      assert.equal(view.cashFlows.length, 1);
      const tax = await save("TAX", { taxYear: "FY2025-26", date: "2026-03-01", form: "64C", reference: "T1",
        character: "Interest", income: 100, loss: 0, withholding: 10, alreadyRecorded: false });
      assert.equal((await readPeAccounting(tx, tenant, fund, owner)).cashFlows.length, 1); // Tax allocation is not cash.
      await save("DISTRIBUTION", { ...receipt, reference: "D2", distributionDate: "2026-04-01", receiptDate: "2026-04-01",
        components: [{ kind: "PREVIOUS_INCOME", allocationId: tax.id, amount: 100 }], netReceipt: 90,
        cancelledUnits: 0, bankTreatment: "NEW_CREDIT", bankAccountId: bank });
      assert.equal(await balance(), 590);
      await reject(() => save("TAX", {}, { entryKind: "REVERSAL", supersedesId: tax.id, reason: "Not allowed while paid" }), /allocation/);
      assert.equal((await tx.select().from(peFundRecords).where(eq(peFundRecords.portfolioId, fund))).length, 6);
      await tx.insert(manualAssetCashFlows).values({ tenantId: tenant, entityId: owner, assetId: fund, assetClass: "PRIVATE_EQUITY",
        date: "2026-05-01", amount: "100", units: "1.25", type: "INVESTMENT", currency: "INR", actorUserId: actor, sourceType: "MANUAL" });
      view = await readPeAccounting(tx, tenant, fund, owner);
      assert.equal(view.summary.capitalPaid, 1100);
      assert.equal(view.summary.unitsHeld, 11.25);
      const [existing] = await tx.insert(manualAssetCashFlows).values({ tenantId: tenant, entityId: owner, assetId: fund, assetClass: "PRIVATE_EQUITY",
        date: "2026-05-02", amount: "300", type: "DISTRIBUTION", currency: "INR", actorUserId: actor, sourceType: "MANUAL" }).returning();
      const linked = await save("DISTRIBUTION", { ...receipt, reference: "Linked existing receipt", distributionDate: "2026-05-02", receiptDate: "2026-05-02",
        existingCashFlowId: existing.id, netReceipt: 300, withholding: 0, cancelledUnits: 0 });
      view = await readPeAccounting(tx, tenant, fund, owner);
      assert.equal(view.cashFlows.length, 4);
      assert.ok(!view.cashFlows.some(row => row.id === existing.id));
      assert.equal(view.summary.unreturnedCapital, 900);
      await save("DISTRIBUTION", { ...linked.data, bankTreatment: "ALREADY_IN_BALANCE", bankAccountId: bank,
        bankEvidence: "Reviewed existing balance" }, { entryKind: "CORRECTION", supersedesId: linked.id, reason: "Link bank evidence later" });
      assert.equal(await balance(), 590);
      assert.equal((await readPeAccounting(tx, tenant, fund, owner)).cashFlows.length, 4);
      throw rollback;
    }), error => error === rollback);
  } finally { await pool.end(); }
});
