import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, tenants, entities, portfolios, snapshots, equityHoldings, tradeTransactions, holdingCorrections, fundHistoryLinks } from "@shared/schema";
import { projectFundHistoryBalances } from "@shared/fund-opening-history";
import { parseFundHistory, planFundHistoryBalance, reconcileFundHistory, validateFundOpening,
  fundHistoryReview, confirmFundHistory, reviewKotakFlexiHistoryReplacement,
  confirmKotakFlexiHistoryReplacement } from "./fund-history-import";

test("pasted six-column text reviews SIPs without importing a failed same-day instalment", () => {
  const text = `From Date\t01-Jan-2023
To Date\t28-Sep-2026
Scheme Name\tTransaction Description\tDate\tNAV\tUnits\tAmount
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer) - Instalment 11/934
25-JAN-2023\t50.000\t400.000\t20,000
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer)84/ER04: Insufficient Balance - Instalment No 12
25-FEB-2023\t50.000\t-400.000\t-20,000
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer) - Instalment 12/934
25-FEB-2023\t50.000\t400.000\t20,000`;
  const source = parseFundHistory(Buffer.from(text), "history.txt");
  assert.equal(source.rows.length, 1);
  assert.equal(source.rows[0].date, "2023-01-25");
  assert.equal(source.nonFinancial, 2);
  assert.match(source.coverageNote!, /installment 11/);
  assert.throws(() => parseFundHistory(Buffer.from(text.replace(
    "25-FEB-2023\t50.000\t400.000\t20,000",
    "26-FEB-2023\t50.000\t400.000\t20,000")), "history.txt"), /Unpaired/);
  assert.throws(() => parseFundHistory(Buffer.from(text.replace(
    "25-JAN-2023\t50.000\t400.000\t20,000",
    "25-JAN-2023\t50.000\t400.000")), "history.txt"), /expected a scheme/);
});

const columns = ["Scheme Name", "Transaction Description", "Date", "NAV", "Units", "Amount"];
const scheme = "HDFC Balanced Advantage Fund - Direct Plan - Growth Option";
function workbook(lines: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...lines]), "Transactions");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("parses switch-ins, split STT-net redemptions and ignores zero-unit registration", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From HDFC Overnight Fund - Instalment 1/2", "20-APR-2026", 564.34, 1594.704, 899955],
    [scheme, "SWPRegistered - 04/06/2026", "05-JUN-2026", 0, 0, 0],
    [scheme, "Redemption (under SWP) - less STT", "15-JUL-2026", 562.815, -444.2, -250000],
    [scheme, "*Redemption (under SWP) - less STT", "15-SEP-2026", 554.931, -190.99, -105985.35],
    [scheme, "*Redemption (under SWP) - less STT", "15-SEP-2026", 549.382, -262.142, -144014.65],
  ]));
  assert.equal(source.nonFinancial, 1);
  assert.deepEqual(source.rows.map(r => r.action), ["SWITCH_IN", "SELL", "SELL", "SELL"]);
  assert.equal(source.rows[1].amount, 250000);
  assert.notEqual(source.rows[2].fingerprint, source.rows[3].fingerprint);
});

test("reads validated Excel serial dates alongside printed text dates", () => {
  const source = parseFundHistory(workbook([
    ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 01/55", 44644, 50, 2, 100],
    ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 54/55", "25-AUG-2026", 50, 3, 150],
    ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 55/55", "25-SEP-2026", 50, 4, 200],
  ]));
  assert.deepEqual(source.rows.map(row => row.date), ["2022-03-24", "2026-08-25", "2026-09-25"]);
  const printedSip = workbook([
    ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 03/55", 44706, 47.44, 421.82, 19999],
  ]);
  assert.throws(() => parseFundHistory(printedSip), /does not reconcile/);
  assert.equal(parseFundHistory(printedSip, "Kotak_flexi.xlsx", {
    maxRelativeAmountDeviation: 0.001,
  }).rows.length, 1);
  assert.throws(() => parseFundHistory(workbook([
    ["Kotak Flexi Cap Fund Regular Growth", "Purchase", 0, 50, 2, 100],
  ])), /invalid transaction date/);
});

test("identical source lines match distinct saved transactions only once", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
  ]));
  const existing = [{ id: "one", action: "BUY", tradeDate: "2026-04-20",
    quantity: 10, price: 100, amount: 1000, rowFingerprint: null }];
  const rows = reconcileFundHistory(source.rows, existing as any);
  assert.deepEqual(rows.map(r => r.status), ["MATCHED", "NEW"]);
});

test("conflicting saved amount blocks import instead of duplicating a purchase", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
  ]));
  const rows = reconcileFundHistory(source.rows, [{ id: "one", action: "BUY", tradeDate: "2026-04-20",
    quantity: 10, price: 100, amount: 900, rowFingerprint: null }] as any);
  assert.equal(rows[0].status, "CONFLICT");
});

test("rejects unknown economic rows and materially inconsistent amounts", () => {
  assert.throws(() => parseFundHistory(workbook([
    [scheme, "Dividend", "20-APR-2026", 100, 10, 1000],
  ])), /unsupported transaction type/);
  assert.throws(() => parseFundHistory(workbook([
    [scheme, "Switch-In", "20-APR-2026", 100, 10, 900],
  ])), /does not reconcile/);
});

test("a 47-line file matches 15 prior buys, adds 31 entries, and applies only two later redemptions", () => {
  const lines: unknown[][] = Array.from({ length: 40 }, (_, i) => [
    scheme, `Switch-In - From Overnight - Instalment ${i + 1}/40`,
    `2026-${i < 20 ? "04" : "05"}-${String(i % 20 + 1).padStart(2, "0")}`, 100, 10, 1000,
  ]);
  lines.push([scheme, "SWPRegistered", "2026-06-05", 0, 0, 0]);
  for (const date of ["2026-06-15", "2026-06-15", "2026-07-15", "2026-08-17",
    "2026-09-15", "2026-09-15"]) {
    lines.push([scheme, "*Redemption (under SWP) - less STT", date, 100, -10, -1000]);
  }
  const source = parseFundHistory(workbook(lines));
  const existing = source.rows.slice(0, 15).map((row, i) => ({
    id: `saved-${i}`, action: "BUY", tradeDate: row.date,
    quantity: row.units, price: row.nav, amount: row.amount, rowFingerprint: null,
    entryMode: "HISTORY_ONLY",
  }));
  const reviewed = reconcileFundHistory(source.rows, existing as any);
  const plan = planFundHistoryBalance(reviewed, existing as any, {
    units: 360.002, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  });
  assert.equal(source.nonFinancial, 1);
  assert.equal(reviewed.filter(r => r.status === "MATCHED").length, 15);
  assert.equal(reviewed.filter(r => r.status === "NEW").length, 31);
  assert.equal(plan.balanced, true);
  assert.equal(plan.applyRows.length, 2);
  assert.equal(plan.expectedUnits, 340);
  assert.ok(Math.abs(plan.projectedUnits! - 340.002) < 0.00001);
  assert.equal(planFundHistoryBalance(reviewed, existing as any, {
    units: 340.002, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  }).applyRows.length, 0);
  assert.equal(planFundHistoryBalance(reviewed, existing as any, {
    units: 370, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  }).balanced, false);
});

test("2022 manual rows and 2023 Excel rows form one history for the selected holding", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Purchase - Instalment 11/20", "20-JAN-2023", 100, 10, 1000],
    [scheme, "Redemption", "20-FEB-2023", 100, -2, -200],
  ]));
  const manual2022 = [
    { id: "buy-2022", action: "BUY", tradeDate: "2022-06-15",
      quantity: 5, price: 100, amount: 500, entryMode: "HISTORY_ONLY" },
    { id: "sell-2022", action: "SELL", tradeDate: "2022-08-15",
      quantity: 1, price: 100, amount: 100, entryMode: "HISTORY_ONLY" },
  ];
  const reviewed = reconcileFundHistory(source.rows, manual2022 as any);
  assert.deepEqual(reviewed.map(row => row.status), ["NEW", "NEW"]);
  const plan = planFundHistoryBalance(reviewed, manual2022 as any,
    { units: 12, snapshotDate: "2023-03-01", sourceName: "CAS statement" });
  assert.equal(plan.earlierTransactions, 2);
  assert.equal(plan.extraTransactions, 0);
  assert.equal(plan.expectedUnits, 12);
  assert.equal(plan.balanced, true);
  // A different balance must not be justified by pre-file rows alone.
  assert.equal(planFundHistoryBalance(reviewed, manual2022 as any,
    { units: 13, snapshotDate: "2023-03-01", sourceName: "CAS statement" }).balanced, false);
  // Missing saved entries inside the workbook period remain a hard block.
  const unlisted2023 = { id: "unlisted", action: "BUY", tradeDate: "2023-01-25",
    quantity: 1, price: 100, amount: 100, entryMode: "HISTORY_ONLY" };
  const conflict = planFundHistoryBalance(reviewed, [...manual2022, unlisted2023] as any,
    { units: 13, snapshotDate: "2023-03-01", sourceName: "CAS statement" });
  assert.equal(conflict.extraTransactions, 1);
  assert.equal(conflict.balanced, false);
});

test("Excel import preserves 2022 manual rows and remains idempotent on the same fund", async () => {
  const rollback = new Error("fixture rollback");
  try {
    await db.transaction(async tx => {
      const tag = `fund-excel-${randomUUID()}`;
      const [user] = await tx.insert(users).values({ username: tag, password: "unused" }).returning();
      const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(entities).values({ name: "Test owner", tenantId: tenant.id }).returning();
      const [portfolio] = await tx.insert(portfolios).values({
        name: "Test fund account", type: "MUTUAL_FUND", currency: "INR",
        tenantId: tenant.id, entityId: owner.id,
      }).returning();
      const [snapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: "2023-03-01", sourceName: "CAS statement", totalValue: 1200,
      }).returning();
      const [holding] = await tx.insert(equityHoldings).values({
        snapshotId: snapshot.id, companyName: scheme, entityId: owner.id, currency: "INR",
        isin: "INF000TEST01", accountId: "folio-123", quantity: 12,
        currentValue: 1200, purchaseValue: 1200, avgCost: 100,
      }).returning();
      await tx.insert(tradeTransactions).values([
        { tenantId: tenant.id, portfolioId: portfolio.id, entityId: owner.id,
          appliedHoldingId: holding.id, action: "BUY", assetType: "mutual_fund",
          name: scheme, isin: holding.isin, accountId: holding.accountId, currency: "INR",
          tradeDate: "2022-06-15", quantity: 5, price: 100, amount: 500, entryMode: "HISTORY_ONLY" },
        { tenantId: tenant.id, portfolioId: portfolio.id, entityId: owner.id,
          appliedHoldingId: holding.id, action: "SELL", assetType: "mutual_fund",
          name: scheme, isin: holding.isin, accountId: holding.accountId, currency: "INR",
          tradeDate: "2022-08-15", quantity: 1, price: 100, amount: 100, entryMode: "HISTORY_ONLY" },
      ]);
      const source = parseFundHistory(workbook([
        [scheme, "Purchase - Instalment 11/20", "20-JAN-2023", 100, 10, 1000],
        [scheme, "Redemption", "20-FEB-2023", 100, -2, -200],
      ]));
      const review = await fundHistoryReview(tx as any, tenant.id, source, holding.id);
      assert.equal(review.earlierTransactions, 2);
      assert.equal(review.balanced, true);
      assert.deepEqual(review.rows.map(row => row.status), ["NEW", "NEW"]);
      const saved = await confirmFundHistory(tx as any, tenant.id, source, user.id, holding.id,
        review.receipt, true);
      assert.equal(saved.saved, 2);
      assert.equal(saved.applied, 0);
      const after = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id));
      assert.deepEqual(after.map(row => row.tradeDate).sort(),
        ["2022-06-15", "2022-08-15", "2023-01-20", "2023-02-20"]);
      const repeated = await fundHistoryReview(tx as any, tenant.id, source, holding.id);
      assert.equal(repeated.balanced, true);
      assert.equal(repeated.rows.every(row => row.status === "MATCHED"), true);
      const repeat = await confirmFundHistory(tx as any, tenant.id, source, user.id, holding.id,
        repeated.receipt, true);
      assert.equal(repeat.saved, 0);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});

test("Kotak source-of-truth replacement ignores old trade economics, reverses active history, and never changes units", async () => {
  const rollback = new Error("fixture rollback");
  try {
    await db.transaction(async tx => {
      const tag = `kotak-replace-${randomUUID()}`;
      const [user] = await tx.insert(users).values({ username: tag, password: "unused" }).returning();
      const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(entities).values({ name: "Test owner", tenantId: tenant.id }).returning();
      const [portfolio] = await tx.insert(portfolios).values({
        name: "Test fund account", type: "MUTUAL_FUND", currency: "INR",
        tenantId: tenant.id, entityId: owner.id,
      }).returning();
      const [oldSnapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: "2022-12-31", sourceName: "Earlier fund statement", totalValue: 400,
      }).returning();
      const [oldHolding] = await tx.insert(equityHoldings).values({
        snapshotId: oldSnapshot.id, companyName: "Kotak Flexi Cap Fund(G)", entityId: owner.id,
        currency: "INR", isin: "INF000KOTAK01", accountId: "folio-kotak-1",
        quantity: 4, currentValue: 400, purchaseValue: 300, avgCost: 75,
      }).returning();
      const [snapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: "2026-09-04", sourceName: "CAS statement", totalValue: 500,
        createdAt: new Date(Date.now() + 60_000),
      }).returning();
      const [holding] = await tx.insert(equityHoldings).values({
        snapshotId: snapshot.id, companyName: "Kotak Flexi Cap Fund(G)", entityId: owner.id,
        currency: "INR", isin: "INF000KOTAK01", accountId: "folio-kotak-1",
        quantity: 5, currentValue: 500, purchaseValue: 400, avgCost: 80,
      }).returning();
      const [old] = await tx.insert(tradeTransactions).values({
        tenantId: tenant.id, portfolioId: portfolio.id, portfolioType: portfolio.type,
        entityId: owner.id, appliedHoldingId: oldHolding.id, action: "BUY",
        assetType: "mutual_fund", name: "Kotak Flexi Cap Fund(G)",
        isin: holding.isin, currency: "INR", tradeDate: "2022-03-01",
        quantity: 99, price: 1, amount: 99, entryMode: "HISTORY_ONLY",
      }).returning();
      const [otherFolio] = await tx.insert(tradeTransactions).values({
        tenantId: tenant.id, portfolioId: portfolio.id, portfolioType: portfolio.type,
        entityId: owner.id, action: "BUY", assetType: "mutual_fund",
        name: "Kotak Flexi Cap Fund(G)", isin: holding.isin, accountId: "different-folio",
        currency: "INR", tradeDate: "2022-03-02", quantity: 50, price: 1, amount: 50,
        entryMode: "HISTORY_ONLY",
      }).returning();
      const source = parseFundHistory(workbook([
        ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 01/55", 44644, 50, 2, 100],
        ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 54/55", "25-AUG-2026", 50, 3, 150],
        ["Kotak Flexi Cap Fund Regular Growth", "Systematic Purchase - Instalment 55/55", "25-SEP-2026", 50, 4, 200],
      ]));

      const preview = await reviewKotakFlexiHistoryReplacement(tx as any, tenant.id, user.id, source, holding.id);
      assert.equal(preview.expectedUnits, 5);
      assert.equal(preview.currentUnits, 5);
      assert.equal(preview.excludedAfterCutoff, 1);
      assert.equal(preview.oldCount, 1);
      assert.equal(preview.ready, true);
      assert.deepEqual(preview.oldTransactionIds, [old.id]);

      const [later] = await tx.insert(tradeTransactions).values({
        tenantId: tenant.id, portfolioId: portfolio.id, portfolioType: portfolio.type,
        entityId: owner.id, appliedHoldingId: holding.id, action: "BUY",
        assetType: "mutual_fund", name: holding.companyName, isin: holding.isin,
        accountId: holding.accountId, currency: "INR", tradeDate: "2026-09-25",
        quantity: 4, amount: 200, entryMode: "HISTORY_ONLY",
      }).returning();
      await assert.rejects(() => reviewKotakFlexiHistoryReplacement(
        tx as any, tenant.id, user.id, source, holding.id,
      ), /later active transactions/);
      await tx.delete(tradeTransactions).where(eq(tradeTransactions.id, later.id));

      const [otherBook] = await tx.insert(portfolios).values({
        name: "Earlier manual fund book", type: "MUTUAL_FUND", currency: "INR",
        tenantId: tenant.id, entityId: owner.id,
      }).returning();
      const [otherSnapshot] = await tx.insert(snapshots).values({
        portfolioId: otherBook.id, asOfDate: "2022-12-31", sourceName: "Manual fund book", totalValue: 100,
      }).returning();
      const [otherHolding] = await tx.insert(equityHoldings).values({
        snapshotId: otherSnapshot.id, companyName: holding.companyName, entityId: owner.id,
        currency: "INR", isin: holding.isin, accountId: "other-folio",
        quantity: 1, currentValue: 100,
      }).returning();
      const [otherBookRow] = await tx.insert(tradeTransactions).values({
        tenantId: tenant.id, portfolioId: otherBook.id, portfolioType: otherBook.type,
        entityId: owner.id, appliedHoldingId: otherHolding.id, action: "BUY",
        assetType: "mutual_fund", name: holding.companyName, isin: holding.isin,
        accountId: holding.accountId, currency: "INR", tradeDate: "2022-04-01", quantity: 1, amount: 100,
        entryMode: "HISTORY_ONLY",
      }).returning();
      await assert.rejects(() => reviewKotakFlexiHistoryReplacement(
        tx as any, tenant.id, user.id, source, holding.id,
      ), /another portfolio/);
      await tx.delete(tradeTransactions).where(eq(tradeTransactions.id, otherBookRow.id));
      const [link] = await tx.insert(fundHistoryLinks).values({
        tenantId: tenant.id, sourceHoldingId: otherHolding.id,
        targetHoldingId: holding.id, reviewedByUserId: user.id,
      }).returning();
      await assert.rejects(() => reviewKotakFlexiHistoryReplacement(
        tx as any, tenant.id, user.id, source, holding.id,
      ), /reviewed history links/);
      await tx.delete(fundHistoryLinks).where(eq(fundHistoryLinks.id, link.id));

      const result = await confirmKotakFlexiHistoryReplacement(
        tx as any, tenant.id, user.id, source, holding.id, preview.receipt!, true,
      );
      assert.equal(result.replaced, 1);
      assert.equal(result.saved, 2);
      assert.equal(result.excludedAfterCutoff, 1);

      const records = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id));
      assert.equal(records.length, 5);
      assert.ok(records.some(row => row.id === old.id && !row.reversalOfTransactionId));
      assert.ok(records.some(row => row.id === otherFolio.id && !row.reversalOfTransactionId));
      assert.ok(records.some(row => row.reversalOfTransactionId === old.id && row.entryMode === "HISTORY_ONLY"));
      const current = records.filter(row => row.sourceFileHash === source.fileHash &&
        !row.reversalOfTransactionId && !records.some(other => other.reversalOfTransactionId === row.id));
      assert.deepEqual(current.map(row => row.tradeDate).sort(), ["2022-03-24", "2026-08-25"]);
      assert.ok(current.every(row => row.entryMode === "HISTORY_ONLY"));
      const savedHolding = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, holding.id));
      assert.equal(savedHolding[0].quantity, 5);

      const repeated = await reviewKotakFlexiHistoryReplacement(tx as any, tenant.id, user.id, source, holding.id);
      assert.equal(repeated.ready, false);
      assert.match(repeated.reason || "", /already been imported/);
      await assert.rejects(() => confirmKotakFlexiHistoryReplacement(
        tx as any, tenant.id, user.id, source, holding.id, preview.receipt!, true,
      ), /changed|already been imported/);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
});

test("partial fund history requires dated opening evidence and never turns it into a purchase", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Purchase - Instalment 11/20", "20-APR-2026", 100, 10, 1000],
    [scheme, "Redemption", "20-MAY-2026", 100, -4, -400],
  ]));
  const rows = reconcileFundHistory(source.rows, []);
  const holding = { units: 106, snapshotDate: "2026-09-01", sourceName: "Statement" };
  assert.equal(planFundHistoryBalance(rows, [], holding).balanced, false);
  assert.equal(planFundHistoryBalance(rows, [], holding).gapUnits, 100);
  const opening = validateFundOpening({
    mode: "new", date: "2026-04-19", units: 100,
    reference: "Fund statement folio 123", ownerId: "owner",
  }, source.rows[0].date, "owner");
  assert.equal(opening?.mode, "new");
  const plan = planFundHistoryBalance(rows, [], holding, opening as { date: string; units: number });
  assert.equal(plan.balanced, true);
  assert.equal(plan.expectedUnits, 106);
  assert.equal(plan.gapUnits, 0);
  assert.deepEqual(plan.applyRows, []);
  assert.equal(planFundHistoryBalance(rows, [], { ...holding, units: 107 },
    opening as { date: string; units: number }).balanced, false);
  assert.equal(planFundHistoryBalance(rows, [], { ...holding, units: 100, snapshotDate: "2026-04-30" },
    opening as { date: string; units: number }).balanced, false);
});

test("opening must be attributable, dated before transactions and supported by a reference", () => {
  const input = { mode: "new" as const, date: "2026-04-19", units: 100,
    reference: "AMC folio statement 123", ownerId: "owner" };
  assert.throws(() => validateFundOpening({ ...input, ownerId: "other" }, "2026-04-20", "owner"), /owner/);
  assert.throws(() => validateFundOpening({ ...input, date: "2026-04-20" }, "2026-04-20", "owner"), /predate|before/);
  assert.throws(() => validateFundOpening({ ...input, date: "2026-02-30" }, "2026-04-20", "owner"), /before/);
  assert.throws(() => validateFundOpening({ ...input, units: 0 }, "2026-04-20", "owner"), /positive/);
  assert.throws(() => validateFundOpening({ ...input, reference: "unknown" }, "2026-04-20", "owner"), /reference/);
});

test("importing partial history persists a non-cash opening that reopens with correct running units", async () => {
  const rollback = new Error("fixture rollback");
  try {
    await db.transaction(async tx => {
      const tag = `fund-opening-${randomUUID()}`;
      const [user] = await tx.insert(users).values({ username: tag, password: "unused" }).returning();
      const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(entities).values({ name: "Test owner", tenantId: tenant.id }).returning();
      const [portfolio] = await tx.insert(portfolios).values({
        name: "Test fund account", type: "MUTUAL_FUND", currency: "INR",
        tenantId: tenant.id, entityId: owner.id,
      }).returning();
      const [snapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: "2026-09-01", sourceName: "Fund statement", totalValue: 10600,
      }).returning();
      const [holding] = await tx.insert(equityHoldings).values({
        snapshotId: snapshot.id, companyName: scheme, entityId: owner.id, currency: "INR",
        isin: "INF000TEST01", accountId: "folio-123", quantity: 106,
        currentValue: 10600, purchaseValue: 10000, avgCost: 100,
      }).returning();
      const source = parseFundHistory(workbook([
        [scheme, "Purchase - Instalment 11/20", "20-APR-2026", 100, 10, 1000],
        [scheme, "Redemption", "20-MAY-2026", 100, -4, -400],
      ]));
      const opening = { mode: "new" as const, ownerId: owner.id, date: "2026-04-19",
        units: 100, reference: "AMC statement folio-123" };
      const preview = await fundHistoryReview(tx as any, tenant.id, source, holding.id, opening);
      assert.equal(preview.balanced, true);
      const saved = await confirmFundHistory(tx as any, tenant.id, source, user.id, holding.id,
        preview.receipt, true, opening);
      assert.equal(saved.saved, 2);
      assert.equal(saved.applied, 0);
      const records = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id));
      assert.equal(records.length, 3);
      const evidence = records.find(t => t.action === "OPENING_UNITS")!;
      assert.equal(evidence.amount, null);
      assert.equal(evidence.price, null);
      assert.equal(evidence.entryMode, "HISTORY_ONLY");
      assert.equal(evidence.evidenceJson.reference, opening.reference);
      assert.deepEqual(records.filter(t => t.action !== "OPENING_UNITS").map(t => t.entryMode),
        ["HISTORY_ONLY", "HISTORY_ONLY"]);
      const reopened = projectFundHistoryBalances(records, holding.quantity);
      assert.equal(reopened.balanceIssue, null);
      assert.equal(reopened.balances.get(evidence.id), 100);
      assert.equal(reopened.balances.get(records.find(t => t.action === "SELL")!.id), 106);
      assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, tenant.id))).length, 0);
      const repeat = await fundHistoryReview(tx as any, tenant.id, source, holding.id,
        { mode: "saved", ownerId: owner.id, recordId: evidence.id });
      assert.equal(repeat.opening?.id, evidence.id);
      assert.equal(repeat.rows.every(r => r.status === "MATCHED"), true);
      const [successor] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: "2026-09-20", sourceName: "New fund statement",
        totalValue: 11600, createdAt: new Date(Date.now() + 60_000),
      }).returning();
      const [newHolding] = await tx.insert(equityHoldings).values({
        snapshotId: successor.id, companyName: scheme, entityId: owner.id, currency: "INR",
        isin: holding.isin, accountId: holding.accountId, quantity: 116,
        currentValue: 11600, purchaseValue: 11000, avgCost: 100,
      }).returning();
      const laterSource = parseFundHistory(workbook([
        [scheme, "Purchase - Instalment 11/20", "20-APR-2026", 100, 10, 1000],
        [scheme, "Redemption", "20-MAY-2026", 100, -4, -400],
        [scheme, "Purchase - Instalment 12/20", "15-SEP-2026", 100, 10, 1000],
      ]));
      const savedOpening = { mode: "saved" as const, ownerId: owner.id, recordId: evidence.id };
      const successorReview = await fundHistoryReview(tx as any, tenant.id, laterSource, newHolding.id, savedOpening);
      assert.equal(successorReview.balanced, true);
      assert.equal(successorReview.opening?.id, evidence.id);
      assert.equal(successorReview.rows.filter(r => r.status === "NEW").length, 1);
      await assert.rejects(() => fundHistoryReview(tx as any, tenant.id, laterSource, newHolding.id, {
        ...opening, reference: "Different statement reference",
      }), /opening record already exists/);
      const continued = await confirmFundHistory(tx as any, tenant.id, laterSource, user.id, newHolding.id,
        successorReview.receipt, true, savedOpening);
      assert.equal(continued.saved, 1);
      const allRecords = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id));
      assert.equal(allRecords.filter(t => t.action === "OPENING_UNITS").length, 1);
      assert.equal(projectFundHistoryBalances(allRecords, newHolding.quantity).balanceIssue, null);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
});