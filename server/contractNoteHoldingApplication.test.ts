// Durable reviewed application of an already-imported HISTORY_ONLY contract
// note. Run with: npx tsx --test server/contractNoteHoldingApplication.test.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import {
  applyContractNoteImport, applyContractNoteImportToPortfolio, applyReviewedContractNoteHoldingApplication,
  previewReviewedContractNoteHoldingApplication, undoContractNoteImport,
} from "./contractNotes";
import {
  contractNoteHoldingReviews, contractNoteImports, equityLineHoldings, entities,
  tenantMembers, tenants, tradeTransactions, users, portfolios, snapshots, equityHoldings,
  holdingCorrections, stockCategories, stockCategoryAssignments,
} from "@shared/schema";
import type { HoldingSourceSelection } from "@shared/contract-note-review-request";
import { applicationPortfolioRows, writeApplicationSnapshot } from "./contract-note-application-sources";
import { isLiquidBeesResidual } from "@shared/liquid-bees-residual";
import { loadTenantImportOwnerAliases } from "./import-owner-associations";
import { loadImportOwnerDiagnostics } from "./import-owner-diagnostics";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { findStockAssignments } from "./stock-categories";
import { storage } from "./storage";
import { resolveInvestmentPositionLinks } from "./investment-position-links";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
import { calculateMfPortfolioXirr } from "@shared/mf-portfolio-xirr";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { calculateStockHoldingPerformance } from "./stock-holding-performance";
import { buildManualNoteReview, readManualNoteSource } from "./contract-note-manual-review";

const TAG = `cn-reviewed-apply-${Date.now()}`;
let userId = "", tenantId = "", entityId = "", otherTenantId = "";
let seq = 0;
const note = () => `${TAG}-${++seq}`;
const trade = (action: "BUY" | "SELL", quantity: number, amount: number) => ({
  rowId: `${TAG}-fill-${++seq}`,
  name: `${TAG} HCC Ltd`, isin: "INE075B01012", symbol: "HCC", exchange: "NSE", series: "EQ",
  action, quantity, price: amount / quantity, netAmount: amount,
});

test("user-entered recovery saves source and ledger atomically without changing holdings", async () => {
  const rollback = `${TAG}-manual-source-rollback`;
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const original = Buffer.from("synthetic original broker note");
    const parsed = buildManualNoteReview({
      noteNumber: note(), tradeDate: "2026-01-02", broker: "Test Broker", clientName: `${TAG} Owner`, accepted: true,
      trades: [{ name: `${TAG} HCC Ltd`, isin: "INE075B01012", exchange: "NSE", action: "BUY",
        quantity: 10, price: 100, netAmount: 1002, tradeId: "manual-123" }],
    }, { buffer: original, originalname: "synthetic.pdf", mimetype: "application/pdf" });
    const result = await applyContractNoteImport(tx, {
      tenantId, userId, bucket: "IIFL", entityName: `${TAG} Owner`,
      noteNumber: parsed.noteNumber!, tradeDate: parsed.tradeDate!, broker: parsed.broker,
      trades: parsed.trades, entryMode: "HISTORY_ONLY",
      sourceMeta: { sourceFileHash: parsed.fileHash, parserVersion: parsed.parserVersion,
        documentType: parsed.documentType, sourceMetadata: parsed.sourceMetadata },
    });
    const [saved] = await tx.select().from(contractNoteImports).where(eq(contractNoteImports.id, result.noteImportId));
    assert.equal(saved.documentType, "USER_ENTERED");
    assert.deepEqual(readManualNoteSource(saved.sourceMetadata)?.buffer, original);
    const fills = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, saved.id));
    assert.equal(fills.length, 1);
    assert.equal(fills[0].amount, 1002);
    assert.equal(fills[0].entryMode, "HISTORY_ONLY");
    assert.equal(fills[0].needsReview, true);
    const changed = await tx.select().from(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.name, `${TAG} HCC Ltd`)));
    assert.equal(changed.length, 0);
    throw new Error(rollback);
  }), error => error instanceof Error && error.message === rollback);
});

test("an unassigned saved note recovers through reviewed owner and exact ISIN despite renamed company", async () => {
  const rollback = `${TAG}-owner-recovery-rollback`;
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} shared owner recovery`, type: "DIRECT_EQUITY", currency: "INR",
    }).returning();
    const [otherOwner] = await tx.insert(entities).values({ tenantId, name: `${TAG} different investor` }).returning();
    const [baseline] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-09-01", totalValue: 2100,
    }).returning();
    await tx.insert(equityHoldings).values([
      { snapshotId: baseline.id, entityId, companyName: "New corporate name Ltd", isin: "INE818A01017",
        quantity: 100, avgCost: 10, purchaseValue: 1000, currentValue: 1200 },
      { snapshotId: baseline.id, entityId: otherOwner.id, companyName: "New corporate name Ltd", isin: "INE818A01017",
        quantity: 90, avgCost: 10, purchaseValue: 900, currentValue: 1080 },
    ]);
    const imported = await applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, noteNumber: note(), tradeDate: "2026-09-15", entryMode: "HISTORY_ONLY",
      trades: [{ ...trade("SELL", 20, 255), name: "OLD CORPORATE NAM", isin: "INE818A01017",
        originalEntityName: "MR SYNTHETIC EXPANDED OWNER", originalName: "OLD CORPORATE NAM" }],
    });
    const args = { tenantId, userId, noteId: imported.noteImportId };
    const missing = await previewReviewedContractNoteHoldingApplication(tx as any, args);
    assert.equal(missing.status, "blocked");
    assert.equal(missing.ownerReview?.required, true);
    assert.ok(missing.ownerReview?.sourceNames.includes("MR SYNTHETIC EXPANDED OWNER"));
    assert.ok(missing.issues.some(issue => /Select the investor/.test(issue)));
    const [before] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId));
    assert.equal(before.entityId, null);
    const reviewedAt = new Date().toISOString();
    const reversible = await applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, noteNumber: note(), tradeDate: "2026-09-14",
      entityName: `${TAG} Owner`, entryMode: "HISTORY_ONLY", trades: [trade("BUY", 1, 10)],
      sourceMeta: { sourceMetadata: {
        ownerAssociation: { entityId, sourceName: "APPROVED SECONDARY NAME", actorId: userId,
          confirmedAt: reviewedAt, verification: "explicit_owner_selection" },
        reportReview: { actorId: userId, confirmedAt: reviewedAt },
      } },
    });
    assert.equal((await loadTenantImportOwnerAliases(tenantId, tx))
      .find(alias => alias.alias === "APPROVED SECONDARY NAME")?.entityId, entityId);
    await undoContractNoteImport(tx as any, { tenantId, noteId: reversible.noteImportId });
    assert.ok(!(await loadTenantImportOwnerAliases(tenantId, tx))
      .some(alias => alias.alias === "APPROVED SECONDARY NAME"), "reversed evidence must not teach future imports");
    const checked = await previewReviewedContractNoteHoldingApplication(tx as any, { ...args, ownerEntityId: entityId });
    assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
    assert.equal(checked.changes[0].beforeQuantity, 100);
    assert.equal(checked.changes[0].afterQuantity, 80);
    assert.equal(checked.sourceReviews?.length, 0, "exact ISIN must not require another company-name link");
    const [stillUnassigned] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, before.id));
    assert.equal(stillUnassigned.entityId, null, "preview must never assign an owner or apply trades");
    assert.ok(!(await loadTenantImportOwnerAliases(tenantId, tx))
      .some(alias => alias.alias === "MR SYNTHETIC EXPANDED OWNER"), "preview must not teach an unconfirmed association");
    await assert.rejects(() => applyReviewedContractNoteHoldingApplication(tx as any, {
      ...args, ownerEntityId: otherOwner.id, reviewToken: checked.reviewToken!,
    }), /changed|review/i);
    await assert.rejects(() => previewReviewedContractNoteHoldingApplication(tx as any, {
      ...args, ownerEntityId: "00000000-0000-4000-8000-000000000000",
    }), /existing investor in this workspace/);
    await applyReviewedContractNoteHoldingApplication(tx as any, {
      ...args, ownerEntityId: entityId, reviewToken: checked.reviewToken!,
    });
    const [after] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, before.id));
    assert.equal(after.entityId, entityId);
    assert.equal(after.originalEntityName, before.originalEntityName);
    assert.equal(after.originalName, before.originalName);
    assert.equal(after.quantity, before.quantity);
    assert.equal(after.amount, before.amount);
    const [saved] = await tx.select().from(contractNoteImports).where(eq(contractNoteImports.id, imported.noteImportId));
    assert.equal((saved.holdingApplicationJson as any).ownerReview.entityId, entityId);
    assert.equal((saved.holdingApplicationJson as any).ownerReview.previousEntityName, null);
    const learned = await loadTenantImportOwnerAliases(tenantId, tx);
    assert.equal(learned.find(alias => alias.alias === "MR SYNTHETIC EXPANDED OWNER")?.entityId, entityId);
    assert.ok(!(await loadTenantImportOwnerAliases(otherTenantId, tx))
      .some(alias => alias.alias === "MR SYNTHETIC EXPANDED OWNER"), "reviewed names must not leak across workspaces");
    const diagnostics = await loadImportOwnerDiagnostics(tenantId, tx);
    assert.equal(diagnostics.readOnly, true);
    assert.match(diagnostics.coverage, /historical snapshots/);
    assert.ok(!JSON.stringify(diagnostics).includes("panNumber"));
    const current = await applicationPortfolioRows(tx, portfolio.id);
    assert.equal(current.find(row => row.entityId === entityId).quantity, 80);
    assert.equal(current.find(row => row.entityId === otherOwner.id).quantity, 90);
    assert.equal((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId))).length, 1);
    throw new Error(rollback);
  }), new RegExp(rollback));
});

test("STF notes save history, apply once to the exact owner and retain full-exit evidence", async () => {
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [fund] = await tx.insert(equityLineHoldings).values({
      tenantId, userId, bucket: "STF", name: "Synthetic Liquid ETF", entityName: `${TAG} Owner`,
      isin: "INF174KA1LV5", ticker: "SYNTHETICLIQ", exchange: "NSE", series: "EQ",
      quantity: 100, avgCost: 10, purchaseValue: 1000, marketPrice: 12, currentValue: 1200,
      rawRowJson: { asOfDate: "2026-08-01" },
    }).returning();
    await tx.insert(equityLineHoldings).values({
      tenantId: otherTenantId, userId, bucket: "STF", name: "Synthetic Liquid ETF",
      entityName: `${TAG} Owner`, isin: fund.isin, quantity: 999, purchaseValue: 9990,
    });
    const save = (action: "BUY" | "SELL", quantity: number, amount: number, date = "2026-10-12") =>
      applyContractNoteImport(tx as any, { tenantId, userId, bucket: "STF",
        entityName: `${TAG} Owner`, noteNumber: note(), tradeDate: date, entryMode: "HISTORY_ONLY",
        trades: [{ ...trade(action, quantity, amount), name: fund.name, isin: fund.isin,
          symbol: fund.ticker, exchange: "NSE", series: "EQ" }] });
    const imported = await save("SELL", 100, 1199.99);
    const [untouched] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, fund.id));
    assert.equal(untouched.quantity, 100, "history import must not change units");
    const checked = await previewReviewedContractNoteHoldingApplication(tx as any, {
      tenantId, userId, noteId: imported.noteImportId,
    });
    assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
    await applyReviewedContractNoteHoldingApplication(tx as any, {
      tenantId, userId, noteId: imported.noteImportId, reviewToken: checked.reviewToken!,
    });
    const [remaining] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, fund.id));
    assert.equal(remaining.quantity, 0); assert.equal(remaining.purchaseValue, 0);
    const [flow] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId));
    assert.equal(flow.portfolioType, "SHORT_TERM_FUNDS");
    assert.equal(flow.assetType, "short_term_fund");
    assert.equal(flow.appliedHoldingId, fund.id);
    assert.equal(flow.signedCashAmount, flow.amount);
    const [audit] = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, fund.id));
    assert.equal((audit.beforeValues as any).quantity, 100);
    await assert.rejects(() => applyReviewedContractNoteHoldingApplication(tx as any, {
      tenantId, userId, noteId: imported.noteImportId, reviewToken: checked.reviewToken!,
    }), /already.*applied|already used/);
    const backdated = await save("BUY", 1, 10, "2026-08-01");
    const blocked = await previewReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId: backdated.noteImportId });
    assert.equal(blocked.status, "blocked");
    assert.ok(blocked.issues.some(i => /statement or applied activity/.test(i)));
    const purchase = await save("BUY", 20, 201.25, "2026-10-13");
    const purchasePreview = await previewReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId: purchase.noteImportId });
    assert.equal(purchasePreview.status, "ready", JSON.stringify(purchasePreview.issues));
    await applyReviewedContractNoteHoldingApplication(tx as any, {
      tenantId, userId, noteId: purchase.noteImportId, reviewToken: purchasePreview.reviewToken!,
    });
    const [reopened] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, fund.id));
    assert.equal(reopened.quantity, 20); assert.equal(reopened.purchaseValue, 201.25);
    const partial = await save("SELL", 5, 55, "2026-10-14");
    const partialPreview = await previewReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId: partial.noteImportId });
    assert.equal(partialPreview.status, "ready", JSON.stringify(partialPreview.issues));
    await applyReviewedContractNoteHoldingApplication(tx as any, {
      tenantId, userId, noteId: partial.noteImportId, reviewToken: partialPreview.reviewToken!,
    });
    const [left] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, fund.id));
    assert.equal(left.quantity, 15); assert.equal(left.purchaseValue, 150.9375);
    throw new Error("rollback STF fixture");
  }), /rollback STF fixture/);
});

before(async () => {
  const [user] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = tenant.id;
  const [other] = await db.insert(tenants).values({ name: `${TAG}-other`, slug: `${TAG}-other` }).returning();
  otherTenantId = other.id;
  await db.insert(tenantMembers).values([
    { tenantId, userId, role: "owner", status: "active" },
    { tenantId: otherTenantId, userId, role: "owner", status: "active" },
  ]);
  const [owner] = await db.insert(entities).values({ tenantId, userId, name: `${TAG} Owner` }).returning();
  entityId = owner.id;
});

after(async () => {
  for (const tid of [tenantId, otherTenantId]) {
    await db.delete(contractNoteHoldingReviews).where(eq(contractNoteHoldingReviews.tenantId, tid));
    await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tid));
    await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tid));
    await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tid));
  }
  await db.delete(entities).where(eq(entities.id, entityId));
  await db.delete(tenantMembers).where(eq(tenantMembers.userId, userId));
  await db.delete(tenants).where(and(eq(tenants.id, tenantId), eq(tenants.id, tenantId)));
  await db.delete(tenants).where(eq(tenants.id, otherTenantId));
  await db.delete(users).where(eq(users.id, userId));
});

async function wipe() {
  await db.delete(contractNoteHoldingReviews).where(eq(contractNoteHoldingReviews.tenantId, tenantId));
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
}

test("a broker ETF sale can explicitly link the fund-backed holding and close it exactly once", async () => {
  const rollback = `${TAG}-etf-sale-rollback`;
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [book] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} broker ETF book`, type: "DIRECT_EQUITY", currency: "INR",
      entityId,
    }).returning();
    const [fundBook] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} ETF fund register`, type: "MUTUAL_FUND", currency: "INR",
    }).returning();
    const [peer] = await tx.insert(entities).values({ tenantId, name: `${TAG} ETF peer` }).returning();
    const [base] = await tx.insert(snapshots).values({
      portfolioId: fundBook.id, asOfDate: "2026-09-04", totalValue: 19000,
    }).returning();
    const [etf, otherOwner, liquid, conflict, foreign] = await tx.insert(equityHoldings).values([
      { snapshotId: base.id, entityId, companyName: "Nippon India ETF Nifty BEES",
        currency: "INR", quantity: 17500, purchaseValue: 1750000, currentValue: 4500000 },
      { snapshotId: base.id, entityId: peer.id, companyName: "Nippon India ETF Nifty BEES",
        currency: "INR", quantity: 17500, currentValue: 4500000 },
      { snapshotId: base.id, entityId, companyName: "Nippon India ETF Liquid BEES",
        currency: "INR", quantity: 10, currentValue: 10000 },
      { snapshotId: base.id, entityId, companyName: "Nippon India ETF Nifty BEES",
        isin: "INF000000001", currency: "INR", quantity: 10, currentValue: 2000 },
      { snapshotId: base.id, entityId, companyName: "Nippon India ETF Nifty BEES",
        currency: "USD", quantity: 10, currentValue: 2000 },
    ]).returning();
    const imported = await applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio: book, noteNumber: note(), tradeDate: "2026-11-12",
      entityName: `${TAG} Owner`, entryMode: "HISTORY_ONLY",
      trades: [{ ...trade("SELL", 17500, 4700000), name: "NIP IND ETF NIFTY BE",
        isin: "INF204KB14I2", symbol: "NIFTYBEES", exchange: "NSE", series: "EQ" }],
    });
    const args = { tenantId, userId, noteId: imported.noteImportId };
    const initial = await previewReviewedContractNoteHoldingApplication(tx as any, args);
    assert.equal(initial.status, "blocked", "legacy identifier-less holding requires explicit review");
    const candidates = initial.sourceReviews![0].candidates;
    assert.deepEqual(candidates.map(c => c.holdingId), [etf.id]);
    assert.match(candidates[0].location, /Equity ETFs/);
    const selections: HoldingSourceSelection[] = [
      { key: "isin:INF204KB14I2", family: "equity_holding", holdingId: etf.id },
    ];
    for (const holding of [otherOwner, liquid, conflict, foreign]) {
      const invalid = await previewReviewedContractNoteHoldingApplication(tx as any, {
        ...args, selections: [{ ...selections[0], holdingId: holding.id }],
      });
      assert.equal(invalid.status, "blocked");
    }
    const reviewed = await previewReviewedContractNoteHoldingApplication(tx as any, { ...args, selections });
    assert.equal(reviewed.status, "ready", JSON.stringify(reviewed.issues));
    assert.equal(reviewed.changes[0].beforeQuantity, 17500);
    assert.equal(reviewed.changes[0].afterQuantity, 0);
    await applyReviewedContractNoteHoldingApplication(tx as any, { ...args, selections, reviewToken: reviewed.reviewToken! });
    const current = await applicationPortfolioRows(tx, fundBook.id);
    assert.equal(current.some(h => h.positionId === etf.id && h.quantity > 0), false);
    assert.equal(current.find(h => h.positionId === otherOwner.id)?.quantity, 17500, "other investor untouched");
    assert.equal(current.find(h => h.positionId === liquid.id)?.quantity, 10, "non-equity fund retained");
    const ledger = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId));
    assert.equal(ledger.length, 1, "applying must not create a second sale");
    assert.equal(ledger[0].amount, 4700000);
    const [original] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, etf.id));
    assert.equal(original.quantity, 17500, "source statement preserved");
    await assert.rejects(() => applyReviewedContractNoteHoldingApplication(tx as any, {
      ...args, selections, reviewToken: reviewed.reviewToken!,
    }), /already used|already.*applied/i);
    throw new Error(rollback);
  }), error => error instanceof Error && error.message === rollback);
});

test("MF import, identity correction and repeated snapshots retain one stable position and reconciled history", async () => {
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} MF lineage`, type: "MUTUAL_FUND", currency: "INR",
    }).returning();
    const [first] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-08-01", createdAt: new Date("2026-08-01T00:00:00Z"),
    }).returning();
    const [old] = await tx.insert(equityHoldings).values({
      snapshotId: first.id, entityId, companyName: "Example fund", quantity: 17224.47,
      purchaseValue: 287708.94, purchaseDate: "2015-11-10", currentValue: 753000, currency: "INR",
    }).returning();
    await tx.insert(holdingCorrections).values({
      tenantId, holdingFamily: "equity_holding", holdingId: old.id, correctionMode: "OVERLAY",
      version: 1, beforeValues: {}, afterValues: { isin: "INF209K01603" },
      reason: "Reviewed exact identity", actorUserId: userId,
    });
    const evidence = [{ id: "original-purchase", appliedHoldingId: old.id, portfolioId: portfolio.id,
      entityId, currency: "INR", name: old.companyName, action: "BUY", tradeDate: "2015-11-10",
      quantity: 17224.47, amount: 287708.94 }];
    for (const day of ["02", "03", "04"]) {
      const [snapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: `2026-08-${day}`,
        createdAt: new Date(`2026-08-${day}T00:00:00Z`),
      }).returning();
      const [latest] = await storage.createHoldings([{
        snapshotId: snapshot.id, entityId, companyName: "Example fund renamed", isin: "INF209K01603",
        quantity: 17224.47, purchaseValue: 287708.94, purchaseDate: "2015-11-10",
        currentValue: 753000, currency: "INR",
      }], tx);
      assert.equal(latest.positionId, old.id, "root persists across every replacement");
      const holding = { ...latest, portfolioId: portfolio.id };
      const linked = await resolveInvestmentPositionLinks(tx, tenantId, [holding], evidence);
      assert.equal(linked[0].appliedHoldingId, latest.id);
      const performance = calculateMfHoldingPerformance({ holding, portfolioId: portfolio.id, transactions: linked,
        allowIdentityMatch: true, currentValue: 753000, valuationDate: "2026-09-16", statementDate: "2026-09-05" });
      const positions = buildMfPortfolioPositions([{ ...holding, performance }], linked, [portfolio], [{ id: entityId, name: "Owner" }]);
      const aggregate = calculateMfPortfolioXirr(positions, new Date("2026-09-17T12:00:00Z"));
      assert.equal(aggregate.status, "calculated");
      assert.equal(aggregate.value, performance.calculatedXirr);
      assert.equal(positions.length, 1);
      const foreign = await resolveInvestmentPositionLinks(tx, otherTenantId, [holding], evidence);
      assert.equal(foreign[0].appliedHoldingId, old.id);
    }
    assert.equal(evidence[0].appliedHoldingId, old.id);
    const [retained] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, old.id));
    assert.equal(retained.positionId, null, "legacy evidence is not backfilled or overwritten");
    throw new Error("rollback MF lineage fixture");
  }), /rollback MF lineage fixture/);
});

test("snapshot replacement retains stored subcategories and resolves corrected historical links without writes", async () => {
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} source-link-test`, type: "DIRECT_EQUITY", currency: "INR",
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-08-20" }).returning();
    const [old] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, entityId, companyName: "Example source stock", quantity: 150,
      purchaseValue: 199770.33, currentValue: 199770.33, currency: "INR",
    }).returning();
    await tx.insert(holdingCorrections).values({
      tenantId, holdingFamily: "equity_holding", holdingId: old.id, correctionMode: "OVERLAY",
      version: 1, beforeValues: {}, afterValues: { isin: "INE860A01027" },
      reason: "Exact reviewed identity", actorUserId: userId,
    });
    const [category] = await tx.insert(stockCategories).values({
      tenantId, portfolioId: portfolio.id, name: "Saved strategy", normalizedName: "saved strategy",
    }).returning();
    const [assignment] = await tx.insert(stockCategoryAssignments).values({
      tenantId, portfolioId: portfolio.id, categoryId: category.id, ownerKey: `id:${entityId}`,
      normalizedIsin: "INE860A01027", allocatedQuantity: 150,
    }).returning();
    const newId = await writeApplicationSnapshot(tx, {
      portfolioId: portfolio.id, date: "2026-09-15", sourceName: "Reviewed contract note application",
      rows: [{ ...old, isin: "INE860A01027" }],
    });
    const [latest] = await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, newId));
    const current = [{ ...latest, portfolioId: portfolio.id }];
    const transaction = { id: "retained-history", portfolioId: portfolio.id, entityId, currency: "INR",
      appliedHoldingId: old.id, quantity: 150, amount: 199770.33 };
    const linked = await resolveStockLedgerSnapshotLinks(tx, tenantId, current, [transaction]);
    assert.equal(linked[0].appliedHoldingId, latest.id, "historical source identity includes its saved correction");
    assert.equal(transaction.appliedHoldingId, old.id);
    const assignments = await tx.select().from(stockCategoryAssignments).where(eq(stockCategoryAssignments.portfolioId, portfolio.id));
    assert.deepEqual(assignments, [assignment], "the subcategory is retained unchanged by the snapshot");
    assert.equal(findStockAssignments(latest, assignments)[0].categoryId, category.id);
    const foreign = await resolveStockLedgerSnapshotLinks(tx, otherTenantId, current, [transaction]);
    assert.equal(foreign[0].appliedHoldingId, old.id, "foreign-tenant sources cannot reconnect");
    throw new Error("rollback source-link fixture");
  }), /rollback source-link fixture/);
});

test("persisted purchase, reviewed full exit, re-entry and replacement statement retain all cash flows without rewriting evidence", async () => {
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, entityId, name: `${TAG} complete lifecycle`, type: "DIRECT_EQUITY", currency: "INR",
    }).returning();
    const [first] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-08-01", createdAt: new Date("2026-08-01T00:00:00Z"),
    }).returning();
    const [old] = await tx.insert(equityHoldings).values({
      snapshotId: first.id, entityId, companyName: `${TAG} HCC Ltd`, currency: "INR",
      quantity: 100, purchaseValue: 1000, purchaseDate: "2025-01-01", currentValue: 1200,
    }).returning();
    await tx.insert(holdingCorrections).values({
      tenantId, holdingFamily: "equity_holding", holdingId: old.id, correctionMode: "OVERLAY",
      version: 1, beforeValues: {}, afterValues: { isin: "INE075B01012" },
      reason: "Exact reviewed identity", actorUserId: userId,
    });
    const originalPurchase = await storage.createTradeTransaction({
      tenantId, portfolioId: portfolio.id, portfolioType: "DIRECT_EQUITY", portfolioName: portfolio.name,
      entityId, entityName: `${TAG} Owner`, assetType: "equity", action: "BUY", name: old.companyName,
      quantity: 100, price: 10, amount: 1000, currency: "INR", tradeDate: "2025-01-01",
      entryMode: "HISTORY_ONLY", appliedHoldingId: old.id, appliedSnapshotId: first.id,
    }, tx);
    const reviewedNote = async (date: string, trades: any[]) => {
      const imported = await applyContractNoteImportToPortfolio(tx as any, {
        tenantId, userId, portfolio, noteNumber: note(), tradeDate: date, entityName: `${TAG} Owner`,
        entryMode: "HISTORY_ONLY", trades,
      });
      const checked = await previewReviewedContractNoteHoldingApplication(tx as any, {
        tenantId, userId, noteId: imported.noteImportId,
      });
      assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
      await applyReviewedContractNoteHoldingApplication(tx as any, {
        tenantId, userId, noteId: imported.noteImportId, reviewToken: checked.reviewToken!,
      });
      const [saved] = await tx.select().from(contractNoteImports).where(eq(contractNoteImports.id, imported.noteImportId));
      const snapshotId = saved.holdingApplicationJson!.sourceSnapshots[0].snapshotId;
      // Each application normally has its own transaction/time. This fixture
      // deliberately rolls everything back in one transaction; order it explicitly.
      await tx.update(snapshots).set({ createdAt: new Date(`${date}T12:00:00Z`) }).where(eq(snapshots.id, snapshotId));
      return snapshotId;
    };
    await reviewedNote("2026-09-15", [trade("SELL", 40, 480), trade("SELL", 60, 720)]);
    const ledger = () => tx.select().from(tradeTransactions).where(eq(tradeTransactions.portfolioId, portfolio.id));
    const closedEvidence = await ledger();
    const closedRows = await resolveStockLedgerSnapshotLinks(tx, tenantId, [], closedEvidence);
    const closed = buildDirectEquityCompleteHistory({
      holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], closedRows), terminalDate: "2026-09-18",
    });
    assert.equal(closed.currencies[0].securities.length, 1);
    assert.equal(closed.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
    assert.notEqual(closed.currencies[0].consolidated.xirrPct, null);
    assert.deepEqual(await ledger(), closedEvidence, "reading the full exit must not rewrite the imported fills");

    const reopenedSnapshot = await reviewedNote("2026-09-17", [trade("BUY", 10, 200)]);
    const reopened = (await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, reopenedSnapshot)))
      .filter(h => !isRemovedStockHolding(h));
    assert.equal(reopened.length, 1, "re-entry must be a visible current holding");
    assert.equal(reopened[0].quantity, 10);
    const [replacement] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-09-18", createdAt: new Date("2026-09-18T12:00:00Z"),
    }).returning();
    const [latest] = await storage.createHoldings(reopened.map(({ id, snapshotId, ...h }) => ({
      // A one-day 10% jump tests the solver's upper bound, not linkage.
      ...h, snapshotId: replacement.id, currentValue: 201,
    })), tx);
    const current = [{ ...latest, portfolioId: portfolio.id, currency: "INR",
      terminalDate: "2026-09-18", workingHistoryKey: latest.id }];
    const evidence = await ledger();
    const resolved = await resolveStockLedgerSnapshotLinks(tx, tenantId, current, evidence);
    const report = buildDirectEquityCompleteHistory({
      holdings: current, ledgerRows: prepareDirectStockWorkingHistory(current, resolved), terminalDate: "2026-09-18",
    });
    assert.ok(report.currencies[0].securities.every(s => s.quantityReconciliation.status === "MATCHED"),
      JSON.stringify({ current: current.map(h => ({ id: h.id, positionId: h.positionId, isin: h.isin })),
        rows: resolved.map(t => ({ id: t.id, holding: t.appliedHoldingId, action: t.action,
          quantity: t.quantity, isin: t.isin, blocked: t.positionLinkBlocked, historical: t.positionLinkHistorical,
          historyKey: t.positionHistoryKey, reason: t.positionLinkReason })),
        securities: report.currencies[0].securities.map(s => ({ key: s.securityKey, quantity: s.quantityReconciliation, warnings: s.reconciliation.warnings })) }));
    assert.notEqual(report.currencies[0].consolidated.xirrPct, null, JSON.stringify(report.currencies[0]));
    const open = report.currencies[0].securities.find(s => s.quantityReconciliation.currentQuantity === 10)!;
    const detail = calculateStockHoldingPerformance({
      holding: current[0], portfolioId: portfolio.id, currency: "INR", transactions: resolved,
      snapshotDate: "2026-09-18", allowIdentityMatch: true,
      acceptedValuation: { asOfDate: "2026-09-18", value: 201 },
    });
    assert.equal(detail.calculatedXirr, open.xirrPct);
    assert.deepEqual(await ledger(), evidence, "neither report nor detail may rewrite saved evidence");
    assert.deepEqual(evidence.find(t => t.id === originalPurchase.id), originalPurchase);
    const foreign = await resolveStockLedgerSnapshotLinks(tx, otherTenantId, current, evidence);
    assert.ok(foreign.filter(row => row.appliedHoldingId === old.id).every(row => row.positionLinkBlocked));
    throw new Error("rollback complete lifecycle fixture");
  }), /rollback complete lifecycle fixture/);
});

async function historyOnly(rows: any[]) {
  return withTenantDbContext(userId, tenantId, (tx) => applyContractNoteImport(tx as any, {
    tenantId, userId, noteNumber: note(), tradeDate: "2026-09-15", bucket: "IIFL",
    entityName: `${TAG} Owner`, trades: rows, entryMode: "HISTORY_ONLY",
  }));
}
async function preview(noteId: string, selections?: HoldingSourceSelection[]) {
  return withTenantDbContext(userId, tenantId, (tx) =>
    previewReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId, selections }));
}
async function apply(noteId: string, reviewToken: string, selections?: HoldingSourceSelection[]) {
  return withTenantDbContext(userId, tenantId, (tx) =>
    applyReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId, reviewToken, selections }));
}

test("a recorded ten-unit Liquid BeES sale can resume after expiry and leave 0.52 units exactly once", async () => {
  await wipe();
  const [portfolio] = await db.insert(portfolios).values({
    tenantId, userId, name: `${TAG} liquid sale`, type: "DIRECT_EQUITY", currency: "INR",
  }).returning();
  try {
    const [holding] = await db.insert(equityLineHoldings).values({
      tenantId, userId, bucket: "STF", entityName: `${TAG} Owner`,
      name: "Nippon India ETF Liquid BeES", quantity: 10.52, purchaseValue: 10520,
      currentValue: 10520, marketPrice: 1000,
    }).returning();
    const imported = await withTenantDbContext(userId, tenantId, tx => applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, entityName: `${TAG} Owner`,
      noteNumber: note(), tradeDate: "2026-09-17", entryMode: "HISTORY_ONLY",
      trades: [{ ...trade("SELL", 10, 9999), name: "NIPPON INDIA ETF LIQ", isin: "INF732E01037", symbol: "LIQUIDBEES" }],
    }));
    const readHolding = async () => (await db.select().from(equityLineHoldings)
      .where(eq(equityLineHoldings.id, holding.id)))[0];
    assert.ok(Math.abs((await readHolding()).quantity! - 10.52) < 0.00001);
    const unlinked = await preview(imported.noteImportId);
    assert.equal(unlinked.status, "blocked", "recording does not authorize matching a legacy name");
    const selections: HoldingSourceSelection[] = [{
      key: "isin:INF732E01037", family: "equity_line", holdingId: holding.id,
    }];
    const first = await preview(imported.noteImportId, selections);
    assert.equal(first.status, "ready");
    assert.ok(Math.abs(first.changes[0].afterQuantity - 0.52) < 0.00001);
    await withTenantDbContext(userId, tenantId, tx => tx.update(contractNoteHoldingReviews)
      .set({ expiresAt: new Date(0) }).where(and(
        eq(contractNoteHoldingReviews.tenantId, tenantId),
        eq(contractNoteHoldingReviews.noteImportId, imported.noteImportId),
      )));
    await assert.rejects(() => apply(imported.noteImportId, first.reviewToken!, selections), /expired/);
    assert.ok(Math.abs((await readHolding()).quantity! - 10.52) < 0.00001);
    const resumed = await preview(imported.noteImportId, selections);
    assert.equal(resumed.status, "ready");
    await apply(imported.noteImportId, resumed.reviewToken!, selections);
    const remaining = await readHolding();
    assert.ok(Math.abs(remaining.quantity! - 0.52) < 0.00001);
    assert.ok(Math.abs(remaining.currentValue! - 520) < 0.01);
    assert.ok(isLiquidBeesResidual(remaining));
    assert.equal((await db.select().from(tradeTransactions)
      .where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId))).length, 1);
    await assert.rejects(() => apply(imported.noteImportId, resumed.reviewToken!, selections), /already used|already.*applied/);
    assert.ok(Math.abs((await readHolding()).quantity! - 0.52) < 0.00001);
  } finally {
    await wipe();
    const history = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    for (const snapshot of history) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
    await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    await db.delete(portfolios).where(eq(portfolios.id, portfolio.id));
  }
});

test("reviewed historical full exit deletes current bucket row but preserves source evidence", async () => {
  await wipe();
  await db.insert(equityLineHoldings).values({
    tenantId, userId, bucket: "IIFL", name: `${TAG} HCC Ltd`, entityName: `${TAG} Owner`,
    isin: "INE075B01012", ticker: "HCC", exchange: "NSE", series: "EQ",
    quantity: 100, avgCost: 20, purchaseValue: 2000, marketPrice: 25, currentValue: 2500,
  });
  const imported = await historyOnly([trade("SELL", 100, 2400)]);
  const checked = await preview(imported.noteImportId);
  assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
  assert.equal(checked.changes[0].afterQuantity, 0);
  await apply(imported.noteImportId, checked.reviewToken!);
  assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId))).length, 0);
  const evidence = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId));
  assert.equal(evidence.length, 1, "history/evidence must remain after full exit");
  const applied = await preview(imported.noteImportId);
  assert.equal(applied.status, "applied");
});

test("additional purchase with multiple matching lots alerts and applies once without changing the other lots", async () => {
  const rollback = `${TAG}-purchase-lots-rollback`;
  await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, name: `${TAG} purchase lots`, type: "DIRECT_EQUITY", currency: "INR",
    }).returning();
    const [baseline] = await tx.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-01" }).returning();
    const [large, small, peer] = await tx.insert(equityHoldings).values([
      { snapshotId: baseline.id, entityId, companyName: "Triveni Power", isin: "INE075B01012",
        quantity: 11000, purchaseValue: 8889070, marketPrice: 900, currentValue: 9900000 },
      { snapshotId: baseline.id, entityId, companyName: "Triveni Power Ltd", isin: "INE075B01012",
        quantity: 100, purchaseValue: 80000, marketPrice: 900, currentValue: 90000 },
      { snapshotId: baseline.id, entityId: null, companyName: "Triveni Power", isin: "INE075B01012",
        quantity: 20000, purchaseValue: 16000000, marketPrice: 900, currentValue: 18000000 },
    ]).returning();
    const imported = await applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, entityName: `${TAG} Owner`, noteNumber: note(),
      tradeDate: "2026-09-15", entryMode: "HISTORY_ONLY", trades: [trade("BUY", 210, 95321)],
    });
    const args = { tenantId, userId, noteId: imported.noteImportId };
    const checked = await previewReviewedContractNoteHoldingApplication(tx as any, args);
    assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
    assert.match(checked.changes[0].matchingNotice!, /additional purchase/);
    assert.equal(checked.changes[0].beforeQuantity, 11000);
    assert.equal(checked.changes[0].afterQuantity, 11210);
    assert.equal(checked.changes[0].afterCost, 8984391);
    assert.equal(checked.sourceReviews![0].selectedHoldingId, large.id);
    assert.equal(checked.sourceReviews![0].candidates.length, 2, "another owner's shares are never offered");
    await applyReviewedContractNoteHoldingApplication(tx as any, { ...args, reviewToken: checked.reviewToken! });
    const current = await applicationPortfolioRows(tx as any, portfolio.id);
    assert.equal(current.find(row => row.positionId === large.id).quantity, 11210);
    assert.equal(current.find(row => row.positionId === small.id).quantity, 100);
    assert.equal(current.find(row => row.positionId === peer.id).quantity, 20000);
    assert.equal((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId))).length, 1);
    const [saved] = await tx.select().from(contractNoteImports).where(eq(contractNoteImports.id, imported.noteImportId));
    assert.match((saved.holdingApplicationJson as any).changes[0].matchingNotice, /additional purchase/);
    await assert.rejects(() => applyReviewedContractNoteHoldingApplication(tx as any, {
      ...args, reviewToken: checked.reviewToken!,
    }), /already used|already.*applied/);
    throw new Error(rollback);
  }), error => error instanceof Error && error.message === rollback);
});

test("additional purchase destination changes require a fresh bound review and preserve other entries", async () => {
  await wipe();
  const holdings = await db.insert(equityLineHoldings).values([100, 50].map(quantity => ({
    tenantId, userId, bucket: "IIFL", entityName: `${TAG} Owner`, name: "HCC Ltd",
    isin: "INE075B01012", quantity, purchaseValue: quantity * 10, marketPrice: 12, currentValue: quantity * 12,
  }))).returning();
  const imported = await historyOnly([trade("BUY", 20, 300)]);
  const args = { tenantId, userId, noteId: imported.noteImportId };
  const first = await preview(imported.noteImportId);
  assert.equal(first.status, "ready", JSON.stringify(first.issues));
  const selections: HoldingSourceSelection[] = [{
    key: first.changes[0].key, family: "equity_line", holdingId: holdings[1].id,
  }];
  await assert.rejects(() => apply(imported.noteImportId, first.reviewToken!, selections), /changed since review/);
  const checked = await preview(imported.noteImportId, selections);
  assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
  assert.equal(checked.changes[0].beforeQuantity, 50);
  assert.equal(checked.changes[0].afterQuantity, 70);
  const invalid = await preview(imported.noteImportId, [{ ...selections[0], holdingId: entityId }]);
  assert.equal(invalid.status, "blocked", "non-candidate IDs cannot be forced through confirmation");
  await apply(imported.noteImportId, checked.reviewToken!, selections);
  const current = await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  assert.equal(current.find(row => row.id === holdings[0].id)!.quantity, 100);
  assert.equal(current.find(row => row.id === holdings[1].id)!.quantity, 70);
  assert.equal(current.find(row => row.id === holdings[1].id)!.purchaseValue, 800);
});

test("partial sell and buy use exact identity, proportional cost, and one durable application", async () => {
  await wipe();
  await db.insert(equityLineHoldings).values({
    tenantId, userId, bucket: "IIFL", name: `${TAG} HCC Ltd`, entityName: `${TAG} Owner`,
    isin: "INE075B01012", ticker: "HCC", exchange: "NSE", series: "EQ",
    quantity: 100, avgCost: 10, purchaseValue: 1000, marketPrice: 12, currentValue: 1200,
  });
  const sold = await historyOnly([trade("SELL", 40, 500)]);
  const sellReview = await preview(sold.noteImportId);
  assert.equal(sellReview.status, "ready", JSON.stringify(sellReview.issues));
  await apply(sold.noteImportId, sellReview.reviewToken!);
  let [holding] = await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  assert.equal(holding.quantity, 60);
  assert.equal(holding.purchaseValue, 600);
  const bought = await historyOnly([trade("BUY", 20, 300)]);
  const buyReview = await preview(bought.noteImportId);
  await apply(bought.noteImportId, buyReview.reviewToken!);
  [holding] = await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  assert.equal(holding.quantity, 80);
  assert.equal(holding.purchaseValue, 900);
  await assert.rejects(() => apply(bought.noteImportId, buyReview.reviewToken!), /already used|already been applied/i);
});

test("stale/concurrent/cross-tenant/reversed/oversell attempts fail closed without partial state", async () => {
  await wipe();
  await db.insert(equityLineHoldings).values({
    tenantId, userId, bucket: "IIFL", name: `${TAG} HCC Ltd`, entityName: `${TAG} Owner`,
    isin: "INE075B01012", ticker: "HCC", exchange: "NSE", series: "EQ",
    quantity: 50, avgCost: 10, purchaseValue: 500, currentValue: 500,
  });
  const imported = await historyOnly([trade("SELL", 10, 110)]);
  const stale = await preview(imported.noteImportId);
  assert.equal(stale.status, "ready", JSON.stringify(stale.issues));
  await db.insert(equityLineHoldings).values({ tenantId, userId, bucket: "IIFL", name: `${TAG} Other`,
    entityName: `${TAG} Owner`, isin: "INE000A01010", quantity: 1, purchaseValue: 1 });
  await assert.rejects(() => apply(imported.noteImportId, stale.reviewToken!), /changed since review/i);

  const fresh = await preview(imported.noteImportId);
  const concurrent = await Promise.allSettled([
    apply(imported.noteImportId, fresh.reviewToken!), apply(imported.noteImportId, fresh.reviewToken!),
  ]);
  assert.equal(concurrent.filter((result) => result.status === "fulfilled").length, 1);
  await assert.rejects(() => withTenantDbContext(userId, otherTenantId, (tx) =>
    previewReviewedContractNoteHoldingApplication(tx as any, { tenantId: otherTenantId, userId, noteId: imported.noteImportId })), /not found/i);

  const reversed = await historyOnly([trade("BUY", 1, 10)]);
  await withTenantDbContext(userId, tenantId, (tx) => undoContractNoteImport(tx as any, { tenantId, noteId: reversed.noteImportId }));
  await assert.rejects(() => preview(reversed.noteImportId), /reversed/i);

  const oversell = await historyOnly([trade("SELL", 1000, 10000)]);
  const blocked = await preview(oversell.noteImportId);
  assert.equal(blocked.status, "blocked");
  const [current] = await db.select().from(equityLineHoldings).where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.isin, "INE075B01012")));
  assert.equal(current.quantity, 40, "failed plan must not write a partial sell");
});

test("existing portfolio note applies every sell fill, preserves snapshot and ledger, and buys a new position", async () => {
  await wipe();
  const [portfolio] = await db.insert(portfolios).values({ tenantId, userId, name: TAG, type: "DIRECT_EQUITY", currency: "INR" }).returning();
  try {
    const [baseline] = await db.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-09-01", totalValue: 1250 }).returning();
    await db.insert(equityHoldings).values({ snapshotId: baseline.id, entityId, companyName: `${TAG} HCC Ltd`, isin: "INE075B01012", quantity: 100, purchaseValue: 1000, avgCost: 10, marketPrice: 12.5, currentValue: 1250 });
    const imported = await withTenantDbContext(userId, tenantId, tx => applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, noteNumber: note(), tradeDate: "2026-09-15",
      entityName: `${TAG} Owner`, entryMode: "HISTORY_ONLY",
      trades: [trade("SELL", 40, 480), trade("SELL", 60, 720), { ...trade("BUY", 20, 300), name: "New security", isin: "INE001A01036", symbol: "NEW" }],
    }));
    const checked = await preview(imported.noteImportId);
    assert.equal(checked.status, "ready", JSON.stringify(checked.issues));
    assert.equal(checked.changes.find(row => row.isin === "INE075B01012")?.afterQuantity, 0);
    await apply(imported.noteImportId, checked.reviewToken!);
    const allSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    assert.equal(allSnapshots.length, 2);
    const derived = allSnapshots.find(row => row.id !== baseline.id)!;
    const current = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, derived.id));
    assert.equal(current.length, 1);
    assert.equal(current[0].quantity, 20);
    assert.equal(current[0].purchaseValue, 300);
    assert.equal((await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, baseline.id)))[0].quantity, 100);
    assert.equal((await db.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId))).length, 3);
    await assert.rejects(() => withTenantDbContext(userId, tenantId, tx => undoContractNoteImport(tx as any, { tenantId, noteId: imported.noteImportId })), /already changed current holdings/i);
  } finally {
    await wipe();
    const allSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    for (const snapshot of allSnapshots) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
    await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    await db.delete(portfolios).where(eq(portfolios.id, portfolio.id));
  }
});

test("mixed-register sales use the owner's corrected snapshot, retain fractional residuals and apply atomically", async () => {
  await wipe();
  const [peer] = await db.insert(entities).values({ tenantId, userId, name: `${TAG} Peer` }).returning();
  const [portfolio] = await db.insert(portfolios).values({ tenantId, userId, name: `${TAG} shared stocks`, type: "DIRECT_EQUITY", currency: "INR" }).returning();
  const [alternative] = await db.insert(portfolios).values({ tenantId, userId, entityId, name: `${TAG} Example InvIT Fund`, type: "ALTERNATIVES", currency: "INR" }).returning();
  const portfolioIds = [portfolio.id, alternative.id];
  try {
    const [baseline] = await db.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-08-20", createdAt: new Date("2026-08-20T12:00:00Z"), totalValue: 12000000 }).returning();
    const [chola, jyoti] = await db.insert(equityHoldings).values([
      { snapshotId: baseline.id, entityId, companyName: "Example Financial Holdings", quantity: 6755, purchaseValue: 6100000, currentValue: 10132500 },
      { snapshotId: baseline.id, entityId, companyName: "Example Structures", quantity: 46000, purchaseValue: 680000, currentValue: 491740 },
    ]).returning();
    await db.insert(holdingCorrections).values([
      { tenantId, holdingFamily: "equity_holding", holdingId: chola.id, correctionMode: "OVERLAY", version: 1, beforeValues: {}, afterValues: { isin: "INE149A01033" }, reason: "Synthetic reviewed identity", actorUserId: userId },
      { tenantId, holdingFamily: "equity_holding", holdingId: jyoti.id, correctionMode: "OVERLAY", version: 1, beforeValues: {}, afterValues: { isin: "INE197A01024" }, reason: "Synthetic reviewed identity", actorUserId: userId },
    ]);
    const [laterPeer] = await db.insert(snapshots).values({ portfolioId: portfolio.id, asOfDate: "2026-08-25", createdAt: new Date("2026-08-25T12:00:00Z"), totalValue: 999 }).returning();
    await db.insert(equityHoldings).values({ snapshotId: laterPeer.id, entityId: peer.id, companyName: "Example Financial Holdings", isin: "INE149A01033", quantity: 116, currentValue: 999 });
    const [altSnapshot] = await db.insert(snapshots).values({ portfolioId: alternative.id, asOfDate: "2026-08-04", totalValue: 10441200 }).returning();
    const [invit] = await db.insert(equityHoldings).values({
      snapshotId: altSnapshot.id, entityId, companyName: "Example InvIT Fund", quantity: 1,
      purchaseValue: 9900000, avgCost: 9900000, currentValue: 10441200, marketPrice: 10441200,
    }).returning();
    const [liquid, peerLiquid] = await db.insert(equityLineHoldings).values([
      { tenantId, userId, bucket: "STF", entityName: `${TAG} Owner`, name: "Nippon India ETF Liquid BeES", quantity: 10.64, purchaseValue: 10640, marketPrice: 1000, currentValue: 10640 },
      { tenantId, userId, bucket: "STF", entityName: `${TAG} Peer`, name: "Nippon India ETF Liquid BeES", quantity: 8.44, currentValue: 8440 },
    ]).returning();
    const make = (name: string, isin: string, quantity: number, brokerId: string) => ({
      ...trade("SELL", quantity, quantity * 100), name, isin, symbol: null, exchange: "NSE", series: null, brokerTradeId: brokerId,
    });
    const fills = [
      ...Array.from({ length: 374 }, (_, i) => make("Example Financial Holdings", "INE149A01033", i === 373 ? 41 : 18, `financial-${i}`)),
      ...Array.from({ length: 1059 }, (_, i) => make("Example InvIT Fund", "INE183W23014", i === 1058 ? 998 : 134, `invit-${i}`)),
      make("Example Structures", "INE197A01024", 46000, "structures"),
      make("NIPPON INDIA ETF LIQ", "INF732E01037", 10, "liquid"),
    ];
    const imported = await withTenantDbContext(userId, tenantId, tx => applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, portfolio, noteNumber: note(), tradeDate: "2026-09-15",
      entityName: `${TAG} Owner`, entryMode: "HISTORY_ONLY", trades: fills,
    }));
    const first = await preview(imported.noteImportId);
    assert.equal(first.status, "blocked");
    assert.equal(first.changes.find(row => row.isin === "INE149A01033")?.afterQuantity, 0);
    assert.equal(first.changes.find(row => row.isin === "INE197A01024")?.afterQuantity, 0);
    const reviews = "sourceReviews" in first ? first.sourceReviews || [] : [];
    assert.equal(reviews.length, 2);
    assert.equal(reviews.flatMap(r => r.candidates).some(c => c.holdingId === peerLiquid.id), false);
    const selections: HoldingSourceSelection[] = [
      { key: "isin:INE183W23014", holdingId: invit.id, family: "equity_holding", remainingQuantity: 22230 },
      { key: "isin:INF732E01037", holdingId: liquid.id, family: "equity_line" },
    ];
    const invalid = await preview(imported.noteImportId, [selections[0], { ...selections[1], holdingId: peerLiquid.id }]);
    assert.equal(invalid.status, "blocked");
    const overridden = await preview(imported.noteImportId, [selections[0], { ...selections[1], remainingQuantity: 0 }]);
    assert.equal(overridden.status, "blocked", "a real unit balance cannot be overridden");
    const ready = await preview(imported.noteImportId, selections);
    assert.equal(ready.status, "ready", JSON.stringify(ready.issues));
    const altChange = ready.changes.find(c => c.isin === "INE183W23014")!;
    assert.equal(altChange.beforeQuantity, 165000);
    assert.equal(altChange.afterQuantity, 22230);
    const residual = ready.changes.find(c => c.isin === "INF732E01037")!;
    assert.ok(Math.abs(residual.afterQuantity - 0.64) < 0.00001);
    assert.equal(isLiquidBeesResidual({ ...residual, quantity: residual.afterQuantity }), true);
    await assert.rejects(() => apply(imported.noteImportId, ready.reviewToken!, [
      { ...selections[0], remainingQuantity: 0 }, selections[1],
    ]), /changed since review/i, "a remaining-balance change invalidates the signed review");
    assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, liquid.id)))[0].quantity, 10.64);
    // A failure in another register must roll back the stocks and keep token unused.
    await assert.rejects(() => withTenantDbContext(userId, tenantId, async tx => {
      await applyReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId: imported.noteImportId, reviewToken: ready.reviewToken!, selections });
      throw new Error("simulate post-write failure");
    }), /simulate post-write failure/);
    assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, liquid.id)))[0].quantity, 10.64);
    await apply(imported.noteImportId, ready.reviewToken!, selections);
    const current = await applicationPortfolioRows(db, portfolio.id);
    const ownerRows = current.filter(row => row.entityId === entityId);
    assert.equal(ownerRows.length, 1, "retain one zero owner marker to prevent old holdings resurfacing");
    assert.equal(ownerRows[0].quantity, 0);
    assert.equal(ownerRows[0].rawRowJson.__removedDirectStock, true);
    assert.equal(current.find(row => row.entityId === peer.id)?.quantity, 116);
    const altCurrent = await applicationPortfolioRows(db, alternative.id);
    assert.equal(altCurrent[0].quantity, 22230);
    assert.ok(Math.abs(altCurrent[0].currentValue - 10441200 * 22230 / 165000) < 0.01);
    assert.equal((await db.select().from(equityHoldings).where(eq(equityHoldings.id, invit.id)))[0].quantity, 1, "original summary evidence is unchanged");
    const remainingLiquid = (await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, liquid.id)))[0];
    assert.ok(Math.abs(remainingLiquid.quantity! - 0.64) < 0.00001);
    assert.ok(Math.abs(remainingLiquid.currentValue! - 640) < 0.01);
    assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, peerLiquid.id)))[0].quantity, 8.44);
    assert.equal((await db.select().from(tradeTransactions).where(eq(tradeTransactions.contractNoteImportId, imported.noteImportId))).length, 1435, "no fills lost or new cash flows created");
    await assert.rejects(() => apply(imported.noteImportId, ready.reviewToken!, selections), /already used/i);
  } finally {
    await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
    await wipe();
    for (const portfolioId of portfolioIds) {
      const allSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
      for (const snapshot of allSnapshots) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
      await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolioId));
      await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
    }
    await db.delete(entities).where(eq(entities.id, peer.id));
  }
});