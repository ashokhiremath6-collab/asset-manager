// Contract-note import into a snapshot-based DIRECT_EQUITY portfolio, plus
// undo. The portfolio variant must mutate the latest snapshot's holdings
// (weighted-avg cost on buys, deletion on full-exit sells), keep the snapshot
// total in sync, and undo must restore the exact prior holdings + total.
//
// Run with: npx tsx --test server/contractNotePortfolio.test.ts

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { applyContractNoteImportToPortfolio, undoContractNoteImport } from "./contractNotes";
import {
  users, tenants, tenantMembers, portfolios, snapshots, equityHoldings,
  tradeTransactions, contractNoteImports,
} from "@shared/schema";
import { eq } from "drizzle-orm";

const TAG = `cn-pf-test-${Date.now()}`;
let userId: string, tenantId: string, portfolioId: string, snapshotId: string;
let seq = 0;
const nextNote = () => `${TAG}-N${++seq}`;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [p] = await db.insert(portfolios).values({
    name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR", userId, tenantId,
  }).returning();
  portfolioId = p.id;
  const [s] = await db.insert(snapshots).values({
    portfolioId, asOfDate: "01-Aug-2026", sourceName: "seed", totalValue: 6000,
  }).returning();
  snapshotId = s.id;
});

after(async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

const seedHolding = () =>
  db.insert(equityHoldings).values({
    snapshotId, companyName: `${TAG} Alpha Ltd`, ticker: "ALPHA",
    quantity: 100, avgCost: 50, purchaseValue: 5000,
    marketPrice: 60, currentValue: 6000, purchaseDate: "2024-03-15", irr: 12.5,
  }).returning().then((r) => r[0]);

const runImport = (trades: any[]) =>
  withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: nextNote(),
      tradeDate: "2026-08-10",
      portfolio: { id: portfolioId, name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR" },
      entityName: null, trades,
    }));

const holdings = () => db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
const snapTotal = async () => (await db.select().from(snapshots).where(eq(snapshots.id, snapshotId)))[0].totalValue;
const wipe = async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  await db.update(snapshots).set({ totalValue: 6000 }).where(eq(snapshots.id, snapshotId));
};

test("BUY updates existing holding with weighted-avg cost and syncs snapshot total", async () => {
  await wipe();
  await seedHolding();
  const { results } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", action: "BUY", quantity: 50, price: 70, netAmount: 3510 },
  ]);
  assert.equal(results[0].applied, "updated");
  const [h] = await holdings();
  assert.equal(h.quantity, 150);
  assert.ok(Math.abs((h.purchaseValue || 0) - 8510) < 0.01);
  assert.ok(Math.abs((h.avgCost || 0) - 8510 / 150) < 0.01);
  assert.equal(h.currentValue, 150 * 60); // existing market price kept
  assert.equal(await snapTotal(), 150 * 60);
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].portfolioId, portfolioId);
});

test("BUY of a new stock creates a holding; SELL full-exit removes it; undo restores everything", async () => {
  await wipe();
  const orig = await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Beta Ltd`, symbol: "BETA", action: "BUY", quantity: 10, price: 100, netAmount: 1005 },
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", action: "SELL", quantity: 100, price: 65, netAmount: 6480 },
  ]);
  let rows = await holdings();
  assert.equal(rows.length, 1, "Alpha fully exited, Beta created");
  assert.equal(rows[0].companyName, `${TAG} Beta Ltd`);
  assert.equal(await snapTotal(), 10 * 100);

  const { reversed } = await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId }));
  assert.equal(reversed, 2);
  rows = await holdings();
  assert.equal(rows.length, 1, "Beta removed, Alpha restored");
  const h = rows[0];
  assert.equal(h.id, orig.id, "restored with original id");
  assert.equal(h.quantity, 100);
  assert.equal(h.avgCost, 50);
  assert.equal(h.purchaseValue, 5000);
  assert.equal(h.irr, 12.5);
  assert.equal(await snapTotal(), 6000, "snapshot total restored");
  assert.equal((await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId))).length, 0);
  assert.equal((await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId))).length, 0);
});

test("a later trade in a DIFFERENT book does not block undo of a portfolio note", async () => {
  await wipe();
  await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", action: "BUY", quantity: 10, price: 60, netAmount: 600 },
  ]);
  // A later bucket-side ledger row for the same stock (no portfolioId).
  await db.insert(tradeTransactions).values({
    tenantId, portfolioId: null, portfolioName: "IIFL Stocks", portfolioType: "DIRECT_EQUITY",
    action: "BUY", name: `${TAG} Alpha Ltd`, ticker: "ALPHA", assetType: "equity",
    quantity: 5, price: 62, amount: 310, currency: "INR", tradeDate: "2026-08-12",
  });
  const { reversed } = await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId }));
  assert.equal(reversed, 1, "cross-book trade must not block");
});

test("undo deletes a snapshot the import itself created", async () => {
  await wipe();
  // Fresh portfolio with NO snapshot at all.
  const [p2] = await db.insert(portfolios).values({
    name: `${TAG} Fresh DE`, type: "DIRECT_EQUITY", currency: "INR", userId, tenantId,
  }).returning();
  try {
    const { noteImportId } = await withTenantDbContext(userId, tenantId, (tx) =>
      applyContractNoteImportToPortfolio(tx as any, {
        tenantId, userId, broker: "TestBroker", noteNumber: nextNote(), tradeDate: "2026-08-10",
        portfolio: { id: p2.id, name: p2.name, type: "DIRECT_EQUITY", currency: "INR" },
        entityName: null,
        trades: [{ name: `${TAG} Gamma Ltd`, symbol: "GAMMA", action: "BUY", quantity: 10, price: 100, netAmount: 1002 }],
      }));
    assert.equal((await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id))).length, 1);
    await withTenantDbContext(userId, tenantId, (tx) =>
      undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId }));
    assert.equal((await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id))).length, 0,
      "import-created snapshot removed by undo");
  } finally {
    const snaps2 = await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id));
    for (const s of snaps2) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, s.id));
    await db.delete(snapshots).where(eq(snapshots.portfolioId, p2.id));
    await db.delete(portfolios).where(eq(portfolios.id, p2.id));
  }
});

test("duplicate note number is rejected (409) for portfolio imports too", async () => {
  await wipe();
  await seedHolding();
  const note = nextNote();
  const run = () => withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: note, tradeDate: "2026-08-10",
      portfolio: { id: portfolioId, name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR" },
      entityName: null,
      trades: [{ name: `${TAG} Alpha Ltd`, symbol: "ALPHA", action: "BUY", quantity: 1, price: 60, netAmount: 60 }],
    }));
  await run();
  await assert.rejects(run, (e: any) => e.statusCode === 409);
});
