import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { users, tenants, entities, portfolios, snapshots, equityHoldings, tradeTransactions,
  mfReconciliationRuns, mfReconciliationItems, mfReconciliationEvents } from "@shared/schema";
import { mfStatementCoversTrade, correctedMfHistoryMode, validateMfStatementBalance, projectMfStatementBalance, reviewMfStatementHistory, applyMfStatementHistory } from "./mf-statement-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
import { calculateMfPortfolioXirr } from "@shared/mf-portfolio-xirr";
import { historyOnlyCorrectionErrors } from "./trade-history";
import { checkMfHistoryUnits } from "@shared/mf-history-review";

test("imported statement dates separate history from new holding effects", () => {
  const statement = { asOfDate: "05-Sep-2026", sourceName: "MF Central" };
  assert.equal(mfStatementCoversTrade(statement, "2026-08-03"), true);
  assert.equal(mfStatementCoversTrade(statement, "2026-09-05"), true);
  assert.equal(mfStatementCoversTrade(statement, "2026-09-06"), false);
  assert.equal(mfStatementCoversTrade({ ...statement, sourceName: "Manual entry" }, "2026-09-01"), false);
  assert.equal(mfStatementCoversTrade({ ...statement, asOfDate: "unknown" }, "2026-09-01"), false);
});

test("a corrected redemption inside its statement remains current history without reducing saved units again", () => {
  const snapshot = { id: "statement", asOfDate: "05-Sep-2026", sourceName: "MF Reconciliation Link" };
  const original = { id: "old-sale", action: "SELL", quantity: 2047.89,
    tradeDate: "2026-09-26", portfolioType: "MUTUAL_FUND", entryMode: "APPLIED",
    appliedSnapshotId: snapshot.id };
  assert.equal(correctedMfHistoryMode(original, snapshot, "2025-06-28"), "HISTORY_ONLY");
  assert.equal(correctedMfHistoryMode(original, snapshot, "2026-09-06"), null);
  assert.equal(correctedMfHistoryMode(original, { ...snapshot, id: "other" }, "2025-06-28"), null);
  const current = selectCurrentLedgerVersions([
    { id: "purchase", action: "BUY", quantity: 11388.87 },
    { id: "first-sale", action: "SELL", quantity: 3008.7 },
    original,
    { id: "old-sale-reversal", action: "BUY", quantity: 2047.89, reversalOfTransactionId: original.id },
    { id: "corrected-sale", action: "SELL", quantity: 2047.89,
      correctionOfTransactionId: original.id, entryMode: "HISTORY_ONLY" },
    { id: "last-sale", action: "SELL", quantity: 2102.29 },
  ]);
  assert.equal(current.length, 4);
  assert.equal(checkMfHistoryUnits(current, 4229.987).complete, true);
  assert.equal(Math.round(checkMfHistoryUnits(current, 4229.987).netUnits * 100) / 100, 4229.99);
  validateMfStatementBalance(2182.097, 4229.987, [{ action: "SELL", quantity: 2047.89 }]);
});

test("fund history accepts income corrections without relaxing stock identity restrictions", () => {
  assert.deepEqual(historyOnlyCorrectionErrors({ amount: 100, action: "DIVIDEND", price: null }, true), {});
  assert.ok(historyOnlyCorrectionErrors({ amount: 100, action: "DIVIDEND" }).amount);
  assert.ok(historyOnlyCorrectionErrors({ entityId: "another-owner" }, true).entityId);
  assert.ok(historyOnlyCorrectionErrors({ appliedHoldingId: "another-position" }, true).appliedHoldingId);
});

test("restoration permits real-column rounding, not unexplained balance differences", () => {
  validateMfStatementBalance(203142.02, 209009.98, [
    { action: "SELL", quantity: 2894.1064 }, { action: "SELL", quantity: 2973.8604 },
  ]);
  assert.throws(() => validateMfStatementBalance(203100, 209009.98, [
    { action: "SELL", quantity: 2894.1064 }, { action: "SELL", quantity: 2973.8604 },
  ]), /cannot be reconciled/);
  // At 525k units a float32 ULP is 0.0625, larger than the prior fixed guard.
  validateMfStatementBalance(525636.375, 528870.5,
    [{ action: "SELL", quantity: 3234.18505859375 }]);
  assert.throws(() => validateMfStatementBalance(525630, 528870.5,
    [{ action: "SELL", quantity: 3234.18505859375 }]), /cannot be reconciled/);
  const projected = projectMfStatementBalance({
    sourceUnits: 528870.5, sourceValue: 21112510, sourceNav: 39.92, sourceTotalCost: 21118854,
  }, [{ action: "SELL", quantity: 3234.18505859375, tradeDate: "2026-09-10" }]);
  assert.ok(Math.abs(projected.quantity - 525636.315) < .001);
  assert.ok(Math.abs(projected.purchaseValue - 20989706.54) < .01);
});

test("the actual fractional-unit history passes existing XIRR tolerance without changing evidence", () => {
  const rows = [
    { action: "BUY", quantity: 214878.73 },
    { action: "SELL", quantity: .731 },
    { action: "SELL", quantity: 2894.1064 },
    { action: "SELL", quantity: 2973.8604 },
  ];
  assert.equal(checkMfHistoryUnits(rows, 209009.98).complete, true);
  assert.equal(checkMfHistoryUnits(rows.slice(2), 209009.98).complete, false);
  const performance = calculateMfHoldingPerformance({
    holding: { id: "synthetic-holding", companyName: "Synthetic fund", entityId: "synthetic-owner",
      quantity: 209009.98, currency: "INR", isin: "TEST-ISIN" },
    portfolioId: "synthetic-portfolio", allowIdentityMatch: false,
    transactions: rows.map((r, i) => ({ ...r, id: `synthetic-${i}`, portfolioId: "synthetic-portfolio",
      entityId: "synthetic-owner", appliedHoldingId: "synthetic-holding", currency: "INR",
      amount: [21798910, 71.0491, 300003.1, 300003.03][i],
      tradeDate: ["2024-09-30", "2026-06-01", "2026-08-03", "2026-09-01"][i] })),
    currentValue: 20502395.07, valuationDate: "2026-09-17", statementDate: "2026-09-05",
  });
  assert.equal(performance.calculationStatus, "ok");
  assert.notEqual(performance.calculatedXirr, null);
});

async function fixture(run: (tx: any, f: any) => Promise<void>) {
  const rollback = new Error("fixture rollback");
  try {
    await db.transaction(async tx => {
      const tag = `mf-history-${randomUUID()}`;
      const [user] = await tx.insert(users).values({ username: tag, password: "unused" }).returning();
      const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(entities).values({ name: "Synthetic owner", tenantId: tenant.id }).returning();
      const [portfolio] = await tx.insert(portfolios).values({
        name: "Test fund portfolio", type: "MUTUAL_FUND", currency: "INR", tenantId: tenant.id, entityId: owner.id,
      }).returning();
      const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "05-Sep-2026",
        sourceName: "MF Central", totalValue: 23271.24, createdAt: new Date("2026-09-06") }).returning();
      const [sourceRun] = await tx.insert(mfReconciliationRuns).values({ tenantId: tenant.id, createdByUserId: user.id,
        sessionId: tag, sourceFileHash: tag, sourceAsOfDate: "05-Sep-2026" }).returning();
      const [item] = await tx.insert(mfReconciliationItems).values({ tenantId: tenant.id, runId: sourceRun.id,
        sourceIndex: 0, sourceIsin: "INF000TEST01", sourceFolio: "test-folio", assignedEntityId: owner.id,
        sourceUnits: 1969.27, sourceValue: 23631.24, sourceNav: 12, sourceTotalCost: 19692.7,
        sourceAvgCost: 10, resolution: "APPLIED", appliedSnapshotId: snapshot.id }).returning();
      const [holding] = await tx.insert(equityHoldings).values({ snapshotId: snapshot.id, companyName: "Synthetic fund",
        entityId: owner.id, currency: "INR", isin: item.sourceIsin, accountId: item.sourceFolio,
        quantity: 1939.27, purchaseValue: 19392.7, currentValue: 23271.24, marketPrice: 12, avgCost: 10,
        rawRowJson: { reconciledFrom: item.id } }).returning();
      const base = { tenantId: tenant.id, portfolioId: portfolio.id, portfolioName: portfolio.name,
        portfolioType: "MUTUAL_FUND", entityId: owner.id, entityName: owner.name, name: holding.companyName,
        assetType: "mutual_fund", currency: "INR", entryMode: "APPLIED", price: 10,
        createdAt: new Date("2026-09-07") };
      const rows = await tx.insert(tradeTransactions).values([
        { ...base, action: "BUY", tradeDate: "2024-09-30", quantity: 2000, amount: 20000 },
        { ...base, action: "SELL", tradeDate: "2026-06-01", quantity: .73, amount: 7.3 },
        { ...base, action: "SELL", tradeDate: "2026-06-01", quantity: .73, amount: 7.3, name: "Old name" },
        { ...base, action: "SELL", tradeDate: "2026-08-12", quantity: 1999.27, amount: 22000, name: "Old name" },
        { ...base, action: "SELL", tradeDate: "2026-08-03", quantity: 10, amount: 100, appliedHoldingId: holding.id, appliedSnapshotId: snapshot.id },
        { ...base, action: "SELL", tradeDate: "2026-09-01", quantity: 20, amount: 200, appliedHoldingId: holding.id, appliedSnapshotId: snapshot.id },
      ]).returning();
      await run(tx, { user, tenant, portfolio, snapshot, holding, item, rows });
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
}

test("audited reconciliation restores statement once and agrees across holding and portfolio XIRR", async () => fixture(async (tx, f) => {
  const preview = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  const decisions = f.rows.map((r: any, i: number) => ({ id: r.id, decision: i === 2 || i === 3 ? "REVERSE" : "KEEP" }));
  await applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id, preview.receipt, decisions, "Confirmed duplicate and erroneous full redemption.");
  const [holding] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holding.id));
  assert.ok(Math.abs(holding.quantity - 1969.27) < .001);
  assert.ok(Math.abs(holding.purchaseValue - 19692.7) < .01);
  const evidence = await storage.getTradeTransactions(f.tenant.id, tx);
  const active = selectCurrentLedgerVersions(evidence);
  assert.equal(active.length, 4);
  assert.ok(active.every(t => t.entryMode === "HISTORY_ONLY" && t.appliedHoldingId === holding.id));
  assert.equal(evidence.length, 16, "all six originals, six reversals, four replacements retained");
  const performance = calculateMfHoldingPerformance({ holding, portfolioId: f.portfolio.id,
    transactions: evidence, currentValue: holding.currentValue, valuationDate: "2026-09-05", statementDate: "2026-09-05" });
  assert.notEqual(performance.calculatedXirr, null);
  const positions = buildMfPortfolioPositions([{ ...holding, portfolioId: f.portfolio.id, performance }],
    evidence, [f.portfolio], []);
  const aggregate = calculateMfPortfolioXirr(positions, new Date("2026-09-18"));
  assert.equal(aggregate.status, "calculated");
  assert.equal(aggregate.value, performance.calculatedXirr);
  assert.equal((await tx.select().from(mfReconciliationEvents).where(eq(mfReconciliationEvents.tenantId, f.tenant.id))).length, 1);
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, decisions, "Do not apply this review twice."), /records changed/);
}));

test("statement review preserves a later applied redemption and restores only the statement-date history", async () => fixture(async (tx, f) => {
  const [later] = await tx.insert(tradeTransactions).values({
    tenantId: f.tenant.id, portfolioId: f.portfolio.id, portfolioName: f.portfolio.name,
    portfolioType: "MUTUAL_FUND", entityId: f.owner?.id || f.item.assignedEntityId,
    assetType: "mutual_fund", currency: "INR", name: f.holding.companyName,
    isin: f.holding.isin, action: "SELL", quantity: 50, price: 11,
    amount: 550, tradeDate: "2026-09-10", entryMode: "APPLIED",
    appliedHoldingId: f.holding.id, appliedSnapshotId: f.snapshot.id,
    createdAt: new Date("2026-09-11"),
  }).returning();
  await tx.update(equityHoldings).set({ quantity: 1889.27, purchaseValue: 18892.7,
    currentValue: 22671.24 }).where(eq(equityHoldings.id, f.holding.id));
  const preview = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  assert.equal(preview.publicReview.laterTransactions.length, 1);
  assert.equal(preview.publicReview.laterTransactions[0].id, later.id);
  assert.ok(Math.abs(preview.publicReview.projectedUnits - 1919.27) < .001);
  assert.ok(!preview.publicReview.transactions.some((t: any) => t.id === later.id));
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, [{ id: later.id, decision: "REVERSE" }], "Never reverse a later redemption here."),
  /outside this review/);
  await applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id, preview.receipt,
    f.rows.map((r: any, i: number) => ({ id: r.id, decision: i === 2 || i === 3 ? "REVERSE" : "KEEP" })),
    "Confirmed source history and preserved later sale.");
  const [holding] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holding.id));
  assert.ok(Math.abs(holding.quantity - 1919.27) < .001);
  assert.ok(Math.abs(holding.purchaseValue - 19692.7 * 1919.27 / 1969.27) < .01);
  const evidence = await storage.getTradeTransactions(f.tenant.id, tx);
  assert.equal(selectCurrentLedgerVersions(evidence).find(t => t.id === later.id)?.entryMode, "APPLIED");
  const repeated = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  await applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    repeated.receipt, [], "Rechecked unchanged statement history and later redemption.");
  assert.equal((await storage.getTradeTransactions(f.tenant.id, tx)).length, evidence.length);
}));

test("cross-tenant, changed-folio, and stale reviews fail closed without altering evidence", async () => fixture(async (tx, f) => {
  await assert.rejects(() => reviewMfStatementHistory(tx, "other-tenant", f.holding.id), /not found/);
  const preview = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, [{ id: "not-in-this-review", decision: "KEEP" }], "Reviewed invalid transaction selection."), /outside this review/);
  await tx.update(equityHoldings).set({ accountId: "different-folio" }).where(eq(equityHoldings.id, f.holding.id));
  await assert.rejects(() => reviewMfStatementHistory(tx, f.tenant.id, f.holding.id), /does not match/);
  assert.equal((await storage.getTradeTransactions(f.tenant.id, tx)).length, 6);
}));

test("failure at the final audit insert rolls back the restored balance and every ledger correction", async () => fixture(async (tx, f) => {
  const preview = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  await assert.rejects(() => tx.transaction(async (nested: any) => {
    const failing = new Proxy(nested, { get(target, property) {
      if (property === "insert") return (table: any) => {
        if (table === mfReconciliationEvents) throw new Error("forced audit failure");
        return target.insert(table);
      };
      const value = target[property];
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await applyMfStatementHistory(failing, f.tenant.id, f.user.id, f.holding.id, preview.receipt,
      f.rows.map((r: any, i: number) => ({ id: r.id, decision: i === 2 || i === 3 ? "REVERSE" : "KEEP" })),
      "Testing atomic rollback of the complete review.");
  }), /forced audit failure/);
  const [holding] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holding.id));
  assert.equal(holding.quantity, f.holding.quantity);
  assert.equal(holding.purchaseValue, f.holding.purchaseValue);
  assert.equal((await storage.getTradeTransactions(f.tenant.id, tx)).length, 6);
}));

test("a previously partial reconciliation cannot succeed again until the missing purchase and redemption are linked", async () => fixture(async (tx, f) => {
  // Reproduce the old two-stage save: wrong rows reversed, two valid sales
  // linked, but purchase and first redemption still unlinked.
  for (const index of [2, 3, 4, 5]) {
    const row = f.rows[index];
    await storage.createTradeTransaction({ ...row, id: undefined, createdAt: undefined,
      action: "BUY", amount: -row.amount, entryMode: "HISTORY_ONLY",
      reversalOfTransactionId: row.id }, tx);
    if (index >= 4) await storage.createTradeTransaction({ ...row, id: undefined, createdAt: undefined,
      entryMode: "HISTORY_ONLY", isin: f.holding.isin, correctionOfTransactionId: row.id }, tx);
  }
  await tx.update(equityHoldings).set({ quantity: f.item.sourceUnits, currentValue: f.item.sourceValue,
    purchaseValue: f.item.sourceTotalCost }).where(eq(equityHoldings.id, f.holding.id));
  const preview = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  const evidenceBefore = await storage.getTradeTransactions(f.tenant.id, tx);
  const beforePerformance = calculateMfHoldingPerformance({
    holding: preview.record.holding, portfolioId: f.portfolio.id, transactions: evidenceBefore,
    currentValue: f.item.sourceValue, valuationDate: "2026-09-17", statementDate: "2026-09-05",
  });
  assert.match(beforePerformance.unavailableReason!, /No purchase is linked/);
  assert.equal(preview.publicReview.transactions.length, 4);
  assert.ok(preview.publicReview.transactions.slice(0, 2).every((r: any) => !r.linked));
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, [], "Keep already-linked entries only."), /each unlinked entry/);
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, [f.rows[0], f.rows[1]].map(row => ({ id: row.id, decision: "SKIP" })),
    "Exclude all purchase history."), /No purchase is included/);
  await assert.rejects(() => applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id,
    preview.receipt, [{ id: f.rows[0].id, decision: "KEEP" }], "Purchase without the first redemption."),
  /each unlinked entry/);
  assert.equal((await storage.getTradeTransactions(f.tenant.id, tx)).length, evidenceBefore.length);
  await applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id, preview.receipt,
    [f.rows[0], f.rows[1]].map(row => ({ id: row.id, decision: "KEEP" })), "Confirm both unlinked entries belong to this position.");
  const evidence = await storage.getTradeTransactions(f.tenant.id, tx);
  assert.equal(evidence.length, evidenceBefore.length + 4, "only the two newly linked entries need reversal/replacement");
  const active = selectCurrentLedgerVersions(evidence);
  assert.equal(active.length, 4);
  assert.ok(active.every(row => row.appliedHoldingId === f.holding.id));
  const performance = calculateMfHoldingPerformance({
    holding: preview.record.holding, portfolioId: f.portfolio.id, transactions: evidence,
    currentValue: f.item.sourceValue, valuationDate: "2026-09-17", statementDate: "2026-09-05",
  });
  assert.equal(performance.calculationStatus, "ok");
  const positions = buildMfPortfolioPositions([{ ...preview.record.holding, portfolioId: f.portfolio.id, performance }],
    evidence, [f.portfolio], []);
  const aggregate = calculateMfPortfolioXirr(positions, new Date("2026-09-18"));
  assert.equal(aggregate.status, "calculated");
  assert.equal(aggregate.value, performance.calculatedXirr);
  const repeated = await reviewMfStatementHistory(tx, f.tenant.id, f.holding.id);
  await applyMfStatementHistory(tx, f.tenant.id, f.user.id, f.holding.id, repeated.receipt, [], "Confirm unchanged completed history.");
  assert.equal((await storage.getTradeTransactions(f.tenant.id, tx)).length, evidence.length);
}));