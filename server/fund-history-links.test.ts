import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { entities, equityHoldings, fundHistoryLinks, holdingCorrections, portfolios, snapshots, tenants,
  tradeTransactions, users } from "@shared/schema";
import { confirmFundLink, fundLinkIssue, loadFundLinkPositions, projectFundHistoryLinks,
  reviewFundLinks, suppressLinkedFundSources } from "./fund-history-links";
import { confirmFundHistory, fundHistoryReview, parseFundHistory } from "./fund-history-import";
import { resolveInvestmentPositionLinks } from "./investment-position-links";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";

const name = "HDFC Balanced Advantage Fund - Direct Plan - Growth Option";
const file = () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Scheme Name", "Transaction Description", "Date", "NAV", "Units", "Amount"],
    [name, "Purchase", "20-JAN-2023", 100, 10, 1000],
    [name, "Redemption", "20-FEB-2024", 100, -2, -200],
  ]), "History");
  return parseFundHistory(XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer);
};

test("a reviewed cross-book link retains evidence, deduplicates value and cash flows, and survives repeat imports", async () => {
  const rollback = new Error("rollback link fixture");
  try {
    await db.transaction(async tx => {
      const tag = `link-${randomUUID()}`;
      const [user] = await tx.insert(users).values({ username: tag, password: "unused" }).returning();
      const [tenant] = await tx.insert(tenants).values({ name: tag, slug: tag }).returning();
      const [owner] = await tx.insert(entities).values({ tenantId: tenant.id, name: tag }).returning();
      const [manualBook, casBook] = await tx.insert(portfolios).values([
        { tenantId: tenant.id, type: "MUTUAL_FUND", name: `${tag}-manual`, entityId: owner.id, currency: "INR" },
        { tenantId: tenant.id, type: "MUTUAL_FUND", name: `${tag}-cas`, entityId: owner.id, currency: "INR" },
      ]).returning();
      const [manualSnap, casSnap] = await tx.insert(snapshots).values([
        { portfolioId: manualBook.id, asOfDate: "2023-01-20", sourceName: "Manual entry", totalValue: 1000 },
        { portfolioId: casBook.id, asOfDate: "2024-02-28", sourceName: "CAS Import - Equity MF", totalValue: 960 },
      ]).returning();
      const [manual, cas] = await tx.insert(equityHoldings).values([
        { snapshotId: manualSnap.id, entityId: owner.id, companyName: name, quantity: 10,
          isin: null, accountId: "FOLIO-123", currency: "INR", currentValue: 1000 },
        { snapshotId: casSnap.id, entityId: owner.id, companyName: name, quantity: 8,
          isin: "INF000TEST01", accountId: "FOLIO-123", currency: "INR", currentValue: 960 },
      ]).returning();
      // A legacy manually entered ISIN corrected after the CAS import is
      // represented by the append-only overlay, not by disabling DB guards.
      await tx.insert(holdingCorrections).values({
        tenantId: tenant.id, holdingFamily: "equity_holding", holdingId: manual.id,
        correctionMode: "OVERLAY", version: 1, beforeValues: { isin: null },
        afterValues: { isin: cas.isin }, reason: "Verified legacy manual ISIN",
        actorUserId: user.id,
      });
      await tx.insert(tradeTransactions).values([
        { tenantId: tenant.id, portfolioId: manualBook.id, entityId: owner.id,
          appliedHoldingId: manual.id, name, action: "BUY", assetType: "mutual_fund",
          isin: cas.isin, accountId: manual.accountId, currency: "INR",
          tradeDate: "2023-01-20", quantity: 10, price: 100, amount: 1000,
          entryMode: "HISTORY_ONLY" },
        { tenantId: tenant.id, portfolioId: casBook.id, entityId: owner.id,
          appliedHoldingId: cas.id, name, action: "SELL", assetType: "mutual_fund",
          isin: cas.isin, accountId: cas.accountId, currency: "INR",
          tradeDate: "2024-02-20", quantity: 2, price: 100, amount: 200,
          entryMode: "HISTORY_ONLY" },
      ]);
      const positions = await loadFundLinkPositions(tx as any, tenant.id);
      const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id));
      const candidates = await reviewFundLinks(tx as any, tenant.id, cas.id, positions, ledger);
      assert.equal(candidates.length, 1);
      assert.equal(candidates[0].id, manual.id);
      await assert.rejects(() => confirmFundLink(tx as any, tenant.id, user.id, manual.id, cas.id, "stale"), /Review/);
      assert.deepEqual(await confirmFundLink(tx as any, tenant.id, user.id, manual.id, cas.id, candidates[0].receipt),
        { linked: true, alreadyLinked: false });
      assert.deepEqual(await confirmFundLink(tx as any, tenant.id, user.id, manual.id, cas.id, candidates[0].receipt),
        { linked: true, alreadyLinked: true });
      assert.equal((await tx.select().from(fundHistoryLinks).where(eq(fundHistoryLinks.tenantId, tenant.id))).length, 1);
      const projection = await projectFundHistoryLinks(tx as any, tenant.id, positions, ledger);
      assert.equal(projection.suppressedHoldingIds.has(manual.id), true);
      assert.equal(projection.trades.length, 2);
      assert.equal(projection.trades[0].portfolioId, casBook.id);
      assert.equal(ledger[0].portfolioId, manualBook.id, "the original audit evidence is unchanged");
      const entries = suppressLinkedFundSources([
        { portfolio: manualBook, holdings: [manual], latest: manualSnap },
        { portfolio: casBook, holdings: [cas], latest: casSnap },
      ], projection.suppressedHoldingIds);
      assert.deepEqual(entries.map(e => e.holdings[0].id), [cas.id]);
      assert.equal(entries.reduce((sum, entry) => sum +
        entry.holdings.reduce((n, h) => n + (h.currentValue || 0), 0), 0), 960);
      const linked = await resolveInvestmentPositionLinks(tx as any, tenant.id,
        [{ ...cas, portfolioId: casBook.id, entityId: owner.id }], ledger);
      const performance = calculateMfHoldingPerformance({
        holding: cas, portfolioId: casBook.id, transactions: linked,
        allowIdentityMatch: true, currentValue: 960,
        valuationDate: "2024-02-28", statementDate: "2024-02-28",
      });
      assert.ok(performance.calculatedXirr != null);
      assert.equal(performance.ledgerIds.length, 2);
      const aggregated = buildMfPortfolioPositions([
        { ...cas, portfolioId: casBook.id, entityName: owner.name, performance },
      ], linked, [casBook], [owner]);
      assert.equal(aggregated.length, 1);
      const source = file();
      const review = await fundHistoryReview(tx as any, tenant.id, source, cas.id);
      assert.equal(review.balanced, true);
      assert.ok(review.rows.every(row => row.status === "MATCHED"));
      const repeat = await confirmFundHistory(tx as any, tenant.id, source, user.id, cas.id,
        review.receipt!, true);
      assert.equal(repeat.saved, 0);
      assert.equal((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenant.id))).length, 2);
      const [nextSnap] = await tx.insert(snapshots).values({
        portfolioId: casBook.id, asOfDate: "2024-03-01",
        sourceName: "CAS Import - Equity MF", totalValue: 1000,
        createdAt: new Date(casSnap.createdAt.getTime() + 1000),
      }).returning();
      const [nextHolding] = await tx.insert(equityHoldings).values({
        snapshotId: nextSnap.id, entityId: owner.id, companyName: name,
        isin: cas.isin, accountId: cas.accountId, currency: "INR",
        quantity: 8, currentValue: 1000,
      }).returning();
      const newerPositions = await loadFundLinkPositions(tx as any, tenant.id);
      const successor = await projectFundHistoryLinks(tx as any, tenant.id, newerPositions, ledger);
      assert.equal(successor.suppressedHoldingIds.has(manual.id), true);
      assert.equal(successor.trades[0].appliedHoldingId, nextHolding.id);
      const laterReview = await fundHistoryReview(tx as any, tenant.id, source, nextHolding.id);
      assert.equal(laterReview.balanced, true);
      assert.ok(laterReview.rows.every(row => row.status === "MATCHED"));
      const [mismatchSnap] = await tx.insert(snapshots).values({
        portfolioId: casBook.id, asOfDate: "2024-03-02",
        sourceName: "CAS Import - Equity MF", totalValue: 875,
        createdAt: new Date(nextSnap.createdAt.getTime() + 1000),
      }).returning();
      await tx.insert(equityHoldings).values({
        snapshotId: mismatchSnap.id, entityId: owner.id, companyName: name,
        isin: cas.isin, accountId: cas.accountId, currency: "INR",
        quantity: 7, currentValue: 875,
      });
      const mismatched = await projectFundHistoryLinks(tx as any, tenant.id,
        await loadFundLinkPositions(tx as any, tenant.id), ledger);
      assert.equal(mismatched.suppressedHoldingIds.size, 0, "changed units cannot silently retain the link");
      assert.equal(mismatched.trades[0].portfolioId, manualBook.id, "mismatched history remains at its saved source");
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
});

test("matching names never authorize a different folio, owner or ambiguous duplicate flows", () => {
  const source = { id: "manual", portfolioId: "manual-book", entityId: "owner",
    isin: "INF000TEST01", accountId: "FOLIO-123", currency: "INR", quantity: 10,
    sourceName: "Manual entry", name, owner: "Test owner", snapshotId: "old", snapshotDate: "2023-01-20" };
  const target = { ...source, id: "cas", portfolioId: "cas-book", sourceName: "CAS Import",
    snapshotId: "new", snapshotDate: "2024-02-28", quantity: 10 };
  const trade = { id: "buy", appliedHoldingId: source.id, portfolioId: source.portfolioId,
    entityId: source.entityId, isin: source.isin, accountId: source.accountId,
    currency: "INR", action: "BUY", tradeDate: "2023-01-20", quantity: 10, amount: 1000 };
  assert.equal(fundLinkIssue(source, target, [source, target], [trade] as any), null);
  for (const change of [{ accountId: "FOLIO-124" }, { entityId: "other" }, { isin: null }]) {
    assert.match(fundLinkIssue(source, { ...target, ...change }, [source, target], [trade] as any)!, /Owner|ISIN|folio/);
  }
  assert.match(fundLinkIssue(source, target, [source, target], [trade, {
    ...trade, id: "duplicate", appliedHoldingId: target.id, portfolioId: target.portfolioId,
  }] as any)!, /matching transaction/);
});