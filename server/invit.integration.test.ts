import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, tenants, entities, portfolios, invitDocuments, pmsCashFlows } from "../shared/schema";
import { invitDistributionSchema, activeInvitRows } from "../shared/invit";
import { saveInvitRecord, readInvit, invitWriteReady } from "./invit-routes";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";

test("InvIT database: single cash receipt across evidence, correction, reversal and scoped ownership", async () => {
  const rollback = new Error("rollback synthetic InvIT fixtures");
  try {
    await assert.rejects(db.transaction(async tx => {
      const actor = randomUUID(), tenant = randomUUID(), otherTenant = randomUUID();
      const owner = randomUUID(), otherOwner = randomUUID(), portfolio = randomUUID();
      await tx.insert(users).values({ id: actor, username: `invit-${actor}`, password: "synthetic-only" });
      await tx.insert(tenants).values([{ id: tenant, name: "Synthetic InvIT", slug: tenant }, { id: otherTenant, name: "Other synthetic", slug: otherTenant }]);
      await tx.execute(sql`SELECT set_config('app.active_tenant_id',${tenant},true), set_config('app.current_user_id',${actor},true)`);
      await tx.insert(entities).values([{ id: owner, tenantId: tenant, name: "Synthetic holder" }, { id: otherOwner, tenantId: otherTenant, name: "Foreign holder" }]);
      await tx.insert(portfolios).values({ id: portfolio, name: "Synthetic IndiGrid", type: "ALTERNATIVES", category: "Invits",
        tenantId: tenant, entityId: owner, userId: actor, currency: "INR" });
      assert.equal(await invitWriteReady(tx), true);
      const save = (kind: string, data: any, extra: any = {}) => saveInvitRecord(tx, tenant, actor, portfolio, { entityId: owner, kind, data, ...extra });
      await save("SETUP", { isin: "INE219X23014", issuer: "Synthetic IndiGrid", openingDate: "2026-04-01",
        openingLots: [{ id: "lot", date: "2026-04-01", quantity: 1000, amount: 150000, charges: 0 }] });
      const data = invitDistributionSchema.parse({
        reference: "Advice 1", isin: "INE219X23014", eligibleUnits: 1000, recordDate: "2026-07-01",
        paymentDate: "2026-07-15", gross: 4120, tds: null, net: 4120, status: "RECONCILED", bankReference: "Bank evidence",
        components: [{ label: "Interest", amount: 3187.8, category: "INTEREST" }, { label: "Capital", amount: 932.2, category: "CAPITAL_REPAYMENT" }],
      });
      const receipt = await save("DISTRIBUTION", data);
      assert.ok(receipt.cashFlowId);
      const [document] = await tx.insert(invitDocuments).values({ tenantId: tenant, entityId: owner, portfolioId: portfolio,
        actorUserId: actor, fileName: "Synthetic Form77.pdf", mimeType: "application/pdf", fileHash: "synthetic-hash",
        fileData: Buffer.from("synthetic source, not a real document"), sourceKind: "ANNUAL", extraction: { payouts: [data] } }).returning();
      await save("EVIDENCE", { distributionId: receipt.id, notes: "Matched annual and bank evidence" }, { documentId: document.id });
      const reject = async (f: () => Promise<unknown>, message: RegExp) => {
        await tx.execute(sql`SAVEPOINT rejected_invit_write`);
        await assert.rejects(f, message);
        await tx.execute(sql`ROLLBACK TO SAVEPOINT rejected_invit_write`);
      };
      await reject(() => save("DISTRIBUTION", { ...data, reference: "Annual form line 1" }, { documentId: document.id }), /same payout/);
      let view = await readInvit(tx, tenant, owner, portfolio);
      assert.equal(view.distributions.length, 1);
      assert.equal(view.summary.net, 4120);
      assert.equal(view.summary.tds, null);
      assert.equal(view.projection.lots[0].adjustedTaxCost, null);
      assert.equal((await tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, portfolio))).length, 1);
      await reject(() => saveInvitRecord(tx, tenant, actor, portfolio, { entityId: otherOwner, kind: "DISTRIBUTION", data }), /recorded legal holder/);
      await reject(() => readInvit(tx, otherTenant, otherOwner, portfolio), /recorded legal holder/);
      const correction = await save("DISTRIBUTION", { ...data, tds: 300, net: 3820,
        taxEvidence: { method: "CA_APPROVED", caCostReduction: 932.2, evidence: "Documented synthetic CA review" } },
      { entryKind: "CORRECTION", supersedesId: receipt.id, reason: "Confirmed actual TDS and CA allocation" });
      view = await readInvit(tx, tenant, owner, portfolio);
      assert.equal(view.summary.net, 3820);
      assert.equal(view.projection.lots[0].adjustedTaxCost, 149067.8);
      const allFlows = await tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, portfolio));
      assert.equal(activeInvitRows(allFlows.map(f => ({ ...f, kind: "DISTRIBUTION", data: {} }))).length, 1);
      const perf = calculatePmsXirrComparison({ scope: { currency: "INR", entityId: owner, portfolioIds: [portfolio] },
        flows: [{ date: "2026-04-01", amount: 150000, type: "INVESTMENT" }, ...allFlows], currentValue: 155000, terminalDate: "2026-09-30" });
      const expected = calculatePmsXirrComparison({ flows: [
        { date: "2026-04-01", amount: 150000, type: "INVESTMENT" },
        { date: "2026-07-15", amount: 3820, type: "DISTRIBUTION" },
      ], currentValue: 155000, terminalDate: "2026-09-30" });
      assert.equal(perf.calculatedPostTaxXirr, expected.calculatedPostTaxXirr);
      assert.ok(perf.calculatedPostTaxXirr != null);
      await save("DISTRIBUTION", {}, { entryKind: "REVERSAL", supersedesId: correction.id, reason: "Synthetic reversal check" });
      view = await readInvit(tx, tenant, owner, portfolio);
      assert.equal(view.distributions.length, 0);
      assert.equal(view.projection.lots[0].adjustedTaxCost, 150000);
      throw rollback;
    }), error => error === rollback);
  } finally { await pool.end(); }
});
