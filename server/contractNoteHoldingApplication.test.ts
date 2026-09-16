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
} from "@shared/schema";

const TAG = `cn-reviewed-apply-${Date.now()}`;
let userId = "", tenantId = "", entityId = "", otherTenantId = "";
let seq = 0;
const note = () => `${TAG}-${++seq}`;
const trade = (action: "BUY" | "SELL", quantity: number, amount: number) => ({
  rowId: `${TAG}-fill-${++seq}`,
  name: `${TAG} HCC Ltd`, isin: "INE075B01012", symbol: "HCC", exchange: "NSE", series: "EQ",
  action, quantity, price: amount / quantity, netAmount: amount,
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

async function historyOnly(rows: any[]) {
  return withTenantDbContext(userId, tenantId, (tx) => applyContractNoteImport(tx as any, {
    tenantId, userId, noteNumber: note(), tradeDate: "2026-09-15", bucket: "IIFL",
    entityName: `${TAG} Owner`, trades: rows, entryMode: "HISTORY_ONLY",
  }));
}
async function preview(noteId: string) {
  return withTenantDbContext(userId, tenantId, (tx) =>
    previewReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId }));
}
async function apply(noteId: string, reviewToken: string) {
  return withTenantDbContext(userId, tenantId, (tx) =>
    applyReviewedContractNoteHoldingApplication(tx as any, { tenantId, userId, noteId, reviewToken }));
}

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