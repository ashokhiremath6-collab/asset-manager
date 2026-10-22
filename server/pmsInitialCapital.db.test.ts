import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, eq } from "drizzle-orm";
import { db, pool } from "./db";
import * as s from "@shared/schema";
import { preservePmsInitialCapital } from "./pms-initial-capital";
import { reviewPmsContinuity } from "./pms-continuity-review";
import { PmsContinuityReviewRequired } from "./pms-continuity";
import { calculatePmsStatementPerformance } from "./pms-statement-performance";
import { extractPmsHistoryPages } from "./pms-history-extraction";
import { classifyPmsStatement, validatePmsFlowSelection } from "./pms-statement-semantics";
import { dedupeCapitalFlows } from "./pms-capital-flows";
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
      const input = {
        tenantId: tenant.id, actorId: user.id, scope, asOfDate: "2026-08-15", currentValue: 30000000,
        rSI: null, figures: { initialInvestment: 3500000 }, pendingFlows: [],
      };
      let challenge!: PmsContinuityReviewRequired;
      await assert.rejects(() => reviewPmsContinuity(tx, input), error => {
        assert.ok(error instanceof PmsContinuityReviewRequired);
        challenge = error; return true;
      });
      assert.ok(challenge.issues.some(issue => issue.code === "BACKDATED_IMPORT"));
      assert.ok(challenge.issues.some(issue => issue.code === "UNUSUAL_VALUE_CHANGE"));
      const confirmation = { ...input, token: challenge.token, reason: "Verified against the original manager statement." };
      const review = await reviewPmsContinuity(tx, confirmation);
      assert.equal(review.audit.status, "confirmed_with_warnings");
      assert.equal(review.audit.actorId, user.id);
      assert.equal(review.audit.historyCompletenessCertified, false);
      const discrepancyInput = { ...input, statementEvidence: classifyPmsStatement({
        statementKind: "holdings", holdingsCost: 10000000, unrealizedGain: 1000000,
      }) };
      let discrepancyChallenge!: PmsContinuityReviewRequired;
      await assert.rejects(() => reviewPmsContinuity(tx, discrepancyInput), error => {
        assert.ok(error instanceof PmsContinuityReviewRequired);
        discrepancyChallenge = error;
        assert.ok(error.issues.some(issue => issue.code === "STATEMENT_VALUATION_DISCREPANCY"));
        return true;
      });
      const acceptedDiscrepancy = { ...discrepancyInput, token: discrepancyChallenge.token,
        reason: "User explicitly confirmed the displayed figures and discrepancies." };
      const approved = await reviewPmsContinuity(tx, acceptedDiscrepancy);
      assert.equal(approved.audit.status, "confirmed_with_warnings");
      assert.ok(approved.audit.issues.some(issue => issue.code === "STATEMENT_VALUATION_DISCREPANCY"));
      assert.ok(approved.audit.checkedAt);
      assert.equal(approved.audit.actorId, user.id);
      assert.equal(approved.audit.historyCompletenessCertified, false);
      await assert.rejects(() => reviewPmsContinuity(tx, { ...acceptedDiscrepancy,
        statementEvidence: classifyPmsStatement({ statementKind: "holdings", holdingsCost: 20000000, unrealizedGain: 1000000 }),
      }), PmsContinuityReviewRequired, "changed discrepancy needs fresh confirmation");
      await assert.rejects(() => reviewPmsContinuity(tx, { ...confirmation, currentValue: 31000000 }), PmsContinuityReviewRequired);
      await assert.rejects(() => reviewPmsContinuity(tx, { ...confirmation, actorId: randomUUID() }), PmsContinuityReviewRequired);
      assert.equal((await reviewPmsContinuity(tx, { ...input, scope: { ...scope, entityId: otherOwner.id } })).audit.status, "first_statement");
      assert.equal((await reviewPmsContinuity(tx, { ...input, scope: { ...scope, currency: "USD" } })).audit.status, "first_statement");
      const reviewed = await save(first, "2026-08-15", 30000000, repeated);
      await tx.update(s.equityHoldings).set({ rawRowJson: { ...(reviewed.rawRowJson as object), continuityReview: review.audit } }).where(eq(s.equityHoldings.id, reviewed.id));
      const [persisted] = await tx.select().from(s.equityHoldings).where(eq(s.equityHoldings.id, reviewed.id));
      assert.equal((persisted.rawRowJson as any).continuityReview.reason, confirmation.reason);
      await assert.rejects(() => reviewPmsContinuity(tx, confirmation), PmsContinuityReviewRequired, "changed history requires a fresh confirmation");
      const historyFlows = [
        { date: "2018-05-31", type: "INVESTMENT", amount: 3500000, description: "Initial investment" },
        { date: "2022-07-14", type: "WITHDRAWAL", amount: 100000, description: "Dated withdrawal" },
      ];
      const extracted = await extractPmsHistoryPages(3, async pages => ({
        pages: pages.map(page => ({ page, unreadableRows: 0,
          rows: page === 1 ? [historyFlows[0]] : page === 3 ? [historyFlows[1]] : [] })),
      }));
      const evidence = { ...classifyPmsStatement({ statementKind: "account_performance" }), cashFlowEvidence: extracted };
      const selectedFlows = validatePmsFlowSelection(evidence, extracted.flows);
      await tx.insert(s.pmsCashFlows).values(selectedFlows.map(flow => ({
        ...flow, portfolioId: first.id, tenantId: tenant.id, entityId: owner.id, currency: "INR",
      })));
      const storedFlows = await tx.select().from(s.pmsCashFlows).where(eq(s.pmsCashFlows.portfolioId, first.id));
      assert.equal(dedupeCapitalFlows(selectedFlows, storedFlows).toInsert.length, 0);
      const sourceHoldings = await tx.select().from(s.equityHoldings).where(eq(s.equityHoldings.id, original.id));
      await tx.update(s.equityHoldings).set({ rawRowJson: {
        ...(sourceHoldings[0].rawRowJson as object), capitalEvidence: evidence,
      } }).where(eq(s.equityHoldings.id, original.id));
      const statements = await tx.select().from(s.snapshots).where(eq(s.snapshots.portfolioId, first.id));
      const entries = await Promise.all(statements.map(async latest => ({
        latest, holdings: await tx.select().from(s.equityHoldings).where(eq(s.equityHoldings.snapshotId, latest.id)),
      })));
      const performance = calculatePmsStatementPerformance({ entries, flows: storedFlows, purchaseDate: "2018-05-31", currency: "INR" });
      const retained = entries.flatMap(entry => entry.holdings).find(holding => holding.id === original.id);
      assert.deepEqual((retained?.rawRowJson as any).capitalEvidence.cashFlowEvidence.pagesReviewed, [1, 2, 3]);
      assert.equal(performance.calculationStatus, "ok");
      assert.equal(performance.asOfDate, "2026-08-31");
      assert.equal(performance.currentValue, 14637929.50);
      assert.equal(performance.includedFlowCount, 2);
      assert.equal(performance.xirrCashFlows?.length, 3);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});