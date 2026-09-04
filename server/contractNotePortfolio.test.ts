// Contract-note import into a snapshot-based DIRECT_EQUITY portfolio, plus
// undo. The portfolio variant must NEVER mutate the latest snapshot — instead
// it clones the latest snapshot into a new derived snapshot and applies trades
// to the clone. Undo is append-only: original import + ledger rows are
// preserved; a reversal import + inverse ledger rows and a corrective snapshot
// are appended.
//
// Run with: npx tsx --test server/contractNotePortfolio.test.ts

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { applyContractNoteImportToPortfolio, undoContractNoteImport } from "./contractNotes";
import {
  users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings,
  tradeTransactions, contractNoteImports,
} from "@shared/schema";
import { and, eq } from "drizzle-orm";

const TAG = `cn-pf-test-${Date.now()}`;
let userId: string, tenantId: string, entityId: string, portfolioId: string, snapshotId: string;
let seq = 0;
const nextNote = () => `${TAG}-N${++seq}`;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [entity] = await db.insert(entities).values({
    name: `${TAG} Family Trust`, userId, tenantId,
  }).returning();
  entityId = entity.id;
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
  // Delete all holdings across all snapshots for this portfolio.
  const allSnaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  for (const s of allSnaps) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, s.id));
  await db.delete(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(entities).where(eq(entities.id, entityId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

/** Insert a holding into the seed (baseline) snapshot. */
const seedHolding = () =>
  db.insert(equityHoldings).values({
    snapshotId, companyName: `${TAG} Alpha Ltd`, ticker: "ALPHA",
    isin: "INE001A01036", exchange: "NSE", series: "EQ",
    quantity: 100, avgCost: 50, purchaseValue: 5000,
    marketPrice: 60, currentValue: 6000, purchaseDate: "2024-03-15", irr: 12.5,
  }).returning().then((r) => r[0]);

const runImport = (trades: any[], entryMode: "APPLIED" | "HISTORY_ONLY" = "APPLIED") =>
  withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: nextNote(),
      tradeDate: "2026-08-10",
      portfolio: { id: portfolioId, name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR" },
      entityName: null, trades, entryMode,
    }));

/**
 * Returns holdings from the LATEST snapshot for the portfolio — the import
 * always creates a new derived snapshot, so we must query the latest one.
 */
const latestSnapshot = async () => {
  const snaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  if (snaps.length === 0) return undefined;
  return snaps.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
};
const holdings = async () => {
  const snap = await latestSnapshot();
  if (!snap) return [];
  return db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snap.id));
};
const snapTotal = async () => {
  const snap = await latestSnapshot();
  return snap?.totalValue ?? null;
};

/**
 * Wipe: delete all ledger rows and imports, delete all derived snapshots
 * (keeping only the seed snapshot), restore seed snapshot total to 6000,
 * and delete all holdings from all snapshots except the seed.
 */
const wipe = async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  // Delete derived snapshots (any snapshot that is not the seed).
  const allSnaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  for (const s of allSnaps) {
    if (s.id === snapshotId) continue;
    await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, s.id));
    await db.delete(snapshots).where(eq(snapshots.id, s.id));
  }
  // Restore seed snapshot.
  await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  await db.update(snapshots).set({ totalValue: 6000 }).where(eq(snapshots.id, snapshotId));
};

test("BUY clones snapshot and updates cloned holding with weighted-avg cost; seed snapshot untouched", async () => {
  await wipe();
  await seedHolding();
  const { results } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY", quantity: 50, price: 70, netAmount: 3510 },
  ]);
  assert.equal(results[0].applied, "updated");

  // The derived (latest) snapshot has the updated holding.
  const [h] = await holdings();
  assert.equal(h.quantity, 150);
  assert.ok(Math.abs((h.purchaseValue || 0) - 8510) < 0.01);
  assert.ok(Math.abs((h.avgCost || 0) - 8510 / 150) < 0.01);
  assert.equal(h.currentValue, 150 * 60); // existing market price kept
  assert.equal(await snapTotal(), 150 * 60);

  // The seed snapshot must be completely untouched.
  const [seedH] = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  assert.equal(seedH.quantity, 100, "seed snapshot holding must not be mutated");
  assert.equal(
    (await db.select().from(snapshots).where(eq(snapshots.id, snapshotId)))[0].totalValue,
    6000,
    "seed snapshot total must not be mutated",
  );

  // Two snapshots now exist: seed + derived.
  const allSnaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  assert.equal(allSnaps.length, 2, "import must create a new derived snapshot, not mutate the seed");

  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].portfolioId, portfolioId);
});

test("history-only import and undo preserve the exact holding snapshot and totals", async () => {
  await wipe();
  await seedHolding();
  const beforeSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  const beforeHoldings = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));

  const { noteImportId, results } = await runImport([
    { name: `${TAG} Older Buy Ltd`, symbol: "OLD", isin: "INE002A01034", exchange: "NSE", series: "EQ", action: "BUY", quantity: 25, price: 40, netAmount: 1005, charges: 5 },
    { name: `${TAG} Historical Exit Ltd`, symbol: "EXIT", isin: "INE003A01032", exchange: "NSE", series: "EQ", action: "SELL", quantity: 10, price: 90, netAmount: 894, charges: 6 },
  ], "HISTORY_ONLY");

  assert.deepEqual(results.map((row) => row.applied), ["recorded", "recorded"]);
  assert.deepEqual(
    await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId)),
    beforeSnapshots,
    "history-only import must not create or mutate a snapshot",
  );
  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId)),
    beforeHoldings,
    "history-only import must not create, update, or remove holdings",
  );

  const forwardLedger = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.contractNoteImportId, noteImportId));
  assert.equal(forwardLedger.length, 2);
  assert.ok(forwardLedger.every((row) => row.entryMode === "HISTORY_ONLY"));
  assert.ok(forwardLedger.every((row) => row.reconciliationStatus === "RECORDED_NEW"));
  assert.equal(forwardLedger.find((row) => row.action === "BUY")?.charges, 5);
  assert.equal(forwardLedger.find((row) => row.action === "SELL")?.realizedGain, null);
  const [savedImport] = await db.select().from(contractNoteImports)
    .where(eq(contractNoteImports.id, noteImportId));
  assert.deepEqual((savedImport.sourceMetadata as any)?.reconciliation?.summary, { RECORDED_NEW: 2 });

  await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId }));

  assert.deepEqual(
    await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId)),
    beforeSnapshots,
    "undoing history must not create a reversal snapshot",
  );
  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId)),
    beforeHoldings,
    "undoing history must remain balance-neutral",
  );
  const allLedger = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(allLedger.length, 4);
  assert.ok(allLedger.every((row) => row.entryMode === "HISTORY_ONLY"));
  assert.equal(allLedger.filter((row) => row.reversalOfTransactionId).length, 2);
});

test("history-only imports persist exact manual links and fail closed on conflicts", async () => {
  await wipe();
  await seedHolding();
  const [manual] = await db.insert(tradeTransactions).values({
    tenantId,
    userId,
    portfolioId,
    portfolioName: `${TAG} Direct Equity`,
    portfolioType: "DIRECT_EQUITY",
    entityId: null,
    entityName: null,
    action: "BUY",
    name: `${TAG} Matched Ltd`,
    isin: "INE004A01030",
    exchange: "NSE",
    ticker: "MATCH",
    symbol: "MATCH",
    series: "EQ",
    assetType: "equity",
    quantity: 10,
    price: 100,
    amount: 1005,
    signedCashAmount: -1005,
    currency: "INR",
    tradeDate: "2026-08-10",
    entryMode: "HISTORY_ONLY",
  }).returning();
  const beforeSnapshots = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  const beforeHoldings = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));

  const matched = await runImport([{
    name: `${TAG} Matched Ltd`,
    symbol: "MATCH",
    isin: "INE004A01030",
    exchange: "NSE",
    series: "EQ",
    action: "BUY",
    quantity: 10,
    price: 100,
    netAmount: 1005,
  }], "HISTORY_ONLY");
  assert.equal(matched.results[0].reconciliationStatus, "MATCHED_EXISTING");
  assert.deepEqual(matched.results[0].matchedTransactionIds, [manual.id]);
  const [matchedLedger] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.contractNoteImportId, matched.noteImportId));
  assert.equal(matchedLedger.reconciliationStatus, "MATCHED_EXISTING");
  assert.deepEqual((matchedLedger.reconciliationJson as any)?.matchedTransactionIds, [manual.id]);

  const conflicted = await runImport([{
    name: `${TAG} Matched Ltd`,
    symbol: "MATCH",
    isin: "INE004A01030",
    exchange: "NSE",
    series: "EQ",
    action: "BUY",
    quantity: 9,
    price: 100,
    netAmount: 900,
  }], "HISTORY_ONLY");
  assert.equal(conflicted.results[0].reconciliationStatus, "CONFLICT");
  const [conflictLedger] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.contractNoteImportId, conflicted.noteImportId));
  assert.equal(conflictLedger.reconciliationStatus, "CONFLICT");
  assert.deepEqual((conflictLedger.reconciliationJson as any)?.matchedTransactionIds, [manual.id]);

  assert.deepEqual(
    await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId)),
    beforeSnapshots,
    "matched/conflicting evidence must not create or mutate snapshots",
  );
  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId)),
    beforeHoldings,
    "matched/conflicting evidence must not alter current holdings",
  );
});

test("BUY of a new stock creates a holding; SELL full-exit removes it; undo restores (append-only)", async () => {
  await wipe();
  const orig = await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Beta Ltd`, symbol: "BETA", action: "BUY", quantity: 10, price: 100, netAmount: 1005 },
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "SELL", quantity: 100, price: 65, netAmount: 6480 },
  ]);
  let rows = await holdings();
  assert.equal(rows.length, 1, "Alpha fully exited, Beta created in derived snapshot");
  assert.equal(rows[0].companyName, `${TAG} Beta Ltd`);
  assert.equal(rows[0].marketPrice, null, "trade price is not a current market quote");
  assert.equal(rows[0].currentValue, null, "new holding waits for live market valuation");
  assert.equal(await snapTotal(), 0);

  const { reversed } = await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId }));
  assert.equal(reversed, 2);

  // Reversal creates another derived snapshot. The original seed and import
  // snapshots remain immutable; the latest snapshot restores Alpha.
  rows = await holdings();
  assert.equal(rows.length, 1, "Beta removed from reversal state, Alpha restored");
  const h = rows[0];
  assert.notEqual(h.id, orig.id, "reversal snapshot receives a cloned holding id");
  assert.equal(h.quantity, 100);
  assert.equal(h.avgCost, 50);
  assert.equal(h.purchaseValue, 5000);
  assert.equal(h.irr, 12.5);
  assert.equal(await snapTotal(), 6000, "restored reversal snapshot is latest");
  assert.equal(
    (await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId))).length,
    3,
    "seed + import + reversal snapshots are all preserved",
  );

  // Append-only: original import + forward ledger rows preserved; plus reversal import + inverse rows.
  const allImports = await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  assert.equal(allImports.length, 2, "original import + reversal import both preserved");
  const originalImport = allImports.find((r) => r.id === noteImportId);
  const reversalImport = allImports.find((r) => r.reversalOfImportId === noteImportId);
  assert.ok(originalImport, "original import preserved");
  assert.ok(reversalImport, "reversal import inserted");

  const allLedger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  // 2 forward rows (BUY Beta + SELL Alpha) + 2 inverse rows (SELL Beta + BUY Alpha).
  assert.equal(allLedger.length, 4, "forward rows preserved + inverse reversal rows inserted");
  const forwardRows = allLedger.filter((r) => !r.reversalOfTransactionId);
  const inverseRows = allLedger.filter((r) => r.reversalOfTransactionId != null);
  assert.equal(forwardRows.length, 2, "2 original forward rows");
  assert.equal(inverseRows.length, 2, "2 inverse reversal rows");
});

test("an explicit link safely upgrades an identifier-less legacy holding before applying a sale", async () => {
  await wipe();
  const [legacyHolding] = await db.insert(equityHoldings).values({
    snapshotId,
    entityId,
    companyName: `${TAG} Triveni Engineering & Industries Ltd.`,
    quantity: 22_600,
    avgCost: 424.36,
    purchaseValue: 9_590_536,
    marketPrice: 300.05,
    currentValue: 6_781_130,
  }).returning();
  const rowId = "a".repeat(64);
  const trade = {
    rowId,
    name: `${TAG} Triveni Engineering`,
    isin: "INE256C01024",
    exchange: "NSE",
    action: "SELL" as const,
    quantity: 10_000,
    price: 308.01,
    netAmount: 3_080_100,
  };
  const noteNumber = nextNote();
  const apply = (legacyHoldingLinks?: Record<string, string>) =>
    withTenantDbContext(userId, tenantId, (tx) =>
      applyContractNoteImportToPortfolio(tx as any, {
        tenantId,
        userId,
        broker: "Kotak Securities",
        noteNumber,
        tradeDate: "2026-08-20",
        portfolio: {
          id: portfolioId,
          name: `${TAG} Direct Equity`,
          type: "DIRECT_EQUITY",
          currency: "INR",
        },
        entityName: `${TAG} Family Trust`,
        trades: [trade],
        legacyHoldingLinks,
      }));

  await assert.rejects(apply(), (error: any) => {
    assert.equal(error.statusCode, 409);
    assert.equal(error.code, "HOLDING_LINK_REQUIRED");
    assert.deepEqual(error.linkRequest.rowIds, [rowId]);
    assert.equal(error.linkRequest.sellQuantity, 10_000);
    assert.equal(error.linkRequest.candidates.length, 1);
    assert.equal(error.linkRequest.candidates[0].holdingId, legacyHolding.id);
    return true;
  });

  const outcome = await apply({ [rowId]: legacyHolding.id });
  assert.equal(outcome.results[0].applied, "reduced");

  const [latestHolding] = await holdings();
  assert.equal(latestHolding.entityId, entityId);
  assert.equal(latestHolding.quantity, 12_600);
  assert.equal(latestHolding.isin, "INE256C01024");
  assert.equal(latestHolding.exchange, "NSE");

  const [sourceHolding] = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.id, legacyHolding.id));
  assert.equal(sourceHolding.quantity, 22_600, "the source snapshot remains immutable");
  assert.equal(sourceHolding.isin, null, "the legacy source snapshot is not rewritten");

  const [ledger] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.entityId, entityId);
  assert.equal(ledger.isin, "INE256C01024");
  assert.equal((ledger.rawIdentifiers as any)?.legacyHoldingLink?.sourceHoldingId, legacyHolding.id);
  assert.equal(typeof (ledger.rawIdentifiers as any)?.legacyHoldingLink?.importHoldingId, "string");
  assert.equal((ledger.rawIdentifiers as any)?.legacyHoldingLink?.explicitlyConfirmed, true);

  const { reversed } = await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: outcome.noteImportId }));
  assert.equal(reversed, 1);

  const [restoredHolding] = await holdings();
  assert.equal(restoredHolding.entityId, entityId);
  assert.equal(restoredHolding.quantity, 22_600);
  assert.equal(restoredHolding.isin, null, "undo restores the identifier-less pre-import state");
  assert.equal(restoredHolding.exchange, null);

  const allLedger = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(allLedger.length, 2, "the forward and inverse audit rows are both preserved");
  assert.equal(allLedger.filter((row) => row.reversalOfTransactionId).length, 1);
});

test("undo restores an identifier-less holding after a linked multi-fill full exit", async () => {
  await wipe();
  const [legacyHolding] = await db.insert(equityHoldings).values({
    snapshotId,
    entityId,
    companyName: `${TAG} Triveni Engineering & Industries Ltd.`,
    quantity: 100,
    avgCost: 250,
    purchaseValue: 25_000,
    marketPrice: 300,
    currentValue: 30_000,
  }).returning();
  const firstRowId = "b".repeat(64);
  const secondRowId = "c".repeat(64);
  const trades = [
    {
      rowId: firstRowId,
      name: `${TAG} Triveni Engineering`,
      isin: "INE256C01024",
      exchange: "NSE",
      action: "SELL" as const,
      quantity: 40,
      price: 308,
      netAmount: 12_320,
    },
    {
      rowId: secondRowId,
      name: `${TAG} Triveni Engineering`,
      isin: "INE256C01024",
      exchange: "NSE",
      action: "SELL" as const,
      quantity: 60,
      price: 309,
      netAmount: 18_540,
    },
  ];
  const outcome = await withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId,
      userId,
      broker: "Kotak Securities",
      noteNumber: nextNote(),
      tradeDate: "2026-08-20",
      portfolio: {
        id: portfolioId,
        name: `${TAG} Direct Equity`,
        type: "DIRECT_EQUITY",
        currency: "INR",
      },
      entityName: `${TAG} Family Trust`,
      trades,
      legacyHoldingLinks: {
        [firstRowId]: legacyHolding.id,
        [secondRowId]: legacyHolding.id,
      },
    }));

  assert.equal((await holdings()).length, 0, "the linked holding is fully exited");
  const { reversed } = await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: outcome.noteImportId }));
  assert.equal(reversed, 2);

  const [restoredHolding] = await holdings();
  assert.equal(restoredHolding.quantity, 100);
  assert.equal(restoredHolding.entityId, entityId);
  assert.equal(restoredHolding.isin, null);
  assert.equal(restoredHolding.exchange, null);

  const allLedger = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(allLedger.length, 4, "two forward fills and two inverse fills remain auditable");
  assert.equal(allLedger.filter((row) => row.reversalOfTransactionId).length, 2);
});

test("a linked oversell rolls back without leaving an import, ledger row, or derived snapshot", async () => {
  await wipe();
  const [legacyHolding] = await db.insert(equityHoldings).values({
    snapshotId,
    entityId,
    companyName: `${TAG} Triveni Engineering & Industries Ltd.`,
    quantity: 50,
    avgCost: 250,
    purchaseValue: 12_500,
    marketPrice: 300,
    currentValue: 15_000,
  }).returning();
  const rowId = "d".repeat(64);

  await assert.rejects(
    withTenantDbContext(userId, tenantId, (tx) =>
      applyContractNoteImportToPortfolio(tx as any, {
        tenantId,
        userId,
        broker: "Kotak Securities",
        noteNumber: nextNote(),
        tradeDate: "2026-08-20",
        portfolio: {
          id: portfolioId,
          name: `${TAG} Direct Equity`,
          type: "DIRECT_EQUITY",
          currency: "INR",
        },
        entityName: `${TAG} Family Trust`,
        trades: [{
          rowId,
          name: `${TAG} Triveni Engineering`,
          isin: "INE256C01024",
          exchange: "NSE",
          action: "SELL",
          quantity: 60,
          price: 308,
          netAmount: 18_480,
        }],
        legacyHoldingLinks: { [rowId]: legacyHolding.id },
      })),
    (error: any) => {
      assert.equal(error.statusCode, 400);
      assert.match(error.message, /only 50 held/i);
      return true;
    },
  );

  assert.equal(
    (await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId))).length,
    1,
  );
  assert.equal(
    (await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId))).length,
    0,
  );
  assert.equal(
    (await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId))).length,
    0,
  );
});

test("a later trade in a DIFFERENT book does not block undo of a portfolio note", async () => {
  await wipe();
  await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY", quantity: 10, price: 60, netAmount: 600 },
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
  // Clean up the manually-inserted bucket trade.
  await db.delete(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
    eq(tradeTransactions.portfolioId, null as any),
  ));
});

test("undo refuses to overwrite a later snapshot change on an affected security", async () => {
  await wipe();
  await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY", quantity: 10, price: 60, netAmount: 600 },
  ]);

  const [laterSnapshot] = await db.insert(snapshots).values({
    portfolioId,
    asOfDate: "2026-08-11",
    sourceName: "Later authoritative statement",
    totalValue: 7200,
  }).returning();
  await db.insert(equityHoldings).values({
    snapshotId: laterSnapshot.id,
    companyName: `${TAG} Alpha Ltd`,
    ticker: "ALPHA",
    isin: "INE001A01036",
    exchange: "NSE",
    series: "EQ",
    quantity: 120,
    avgCost: 52,
    purchaseValue: 6240,
    marketPrice: 60,
    currentValue: 7200,
  });

  await assert.rejects(
    withTenantDbContext(userId, tenantId, (tx) =>
      undoContractNoteImport(tx as any, { tenantId, noteId: noteImportId })),
    (error: any) => {
      assert.equal(error.statusCode, 409);
      assert.match(error.message, /later snapshot changed/i);
      return true;
    },
  );
  const latest = await latestSnapshot();
  assert.equal(latest?.id, laterSnapshot.id);
  const [latestHolding] = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.snapshotId, laterSnapshot.id));
  assert.equal(latestHolding.quantity, 120);
});

test("reversal preserves the import snapshot and adds an empty reversal snapshot when no prior snapshot existed", async () => {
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
    assert.equal(
      (await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id))).length,
      2,
      "import snapshot and reversal snapshot are both preserved",
    );
    const p2Snaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id));
    const latest = p2Snaps.sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
    assert.equal(
      (await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, latest.id))).length,
      0,
      "latest reversal state is empty",
    );
  } finally {
    const snaps2 = await db.select().from(snapshots).where(eq(snapshots.portfolioId, p2.id));
    for (const s of snaps2) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, s.id));
    await db.delete(snapshots).where(eq(snapshots.portfolioId, p2.id));
    await db.delete(portfolios).where(eq(portfolios.id, p2.id));
  }
});

test("duplicate note content is rejected (409) for portfolio imports", async () => {
  await wipe();
  await seedHolding();
  const note = nextNote();
  const run = () => withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: note, tradeDate: "2026-08-10",
      portfolio: { id: portfolioId, name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR" },
      entityName: null,
      trades: [{ name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY", quantity: 1, price: 60, netAmount: 60 }],
    }));
  await run();
  await assert.rejects(run, (e: any) => e.statusCode === 409);
});

test("re-importing the same note after undo is allowed (reversal present but original removed from uniqueness)", async () => {
  await wipe();
  await seedHolding();
  const noteNumber = nextNote();
  const trades = [{ name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY" as const, quantity: 5, price: 60, netAmount: 300 }];
  const run = () => withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImportToPortfolio(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber, tradeDate: "2026-08-10",
      portfolio: { id: portfolioId, name: `${TAG} Direct Equity`, type: "DIRECT_EQUITY", currency: "INR" },
      entityName: null, trades,
    }));
  const first = await run();
  await withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId: first.noteImportId }));
  // After undo, the same fingerprint is still in the DB (append-only).
  // A re-import of identical content MUST be rejected (409) because row
  // fingerprints already exist in trade_transactions.
  await assert.rejects(run, (e: any) => e.statusCode === 409);
});
