// Contract-note undo integration tests. Undo is APPEND-ONLY: the original
// import fingerprint and ledger rows are preserved; a reversal import record
// + inverse ledger rows are inserted. Every touched holding is restored to its
// exact pre-import row (including fields the import doesn't recompute —
// purchase date, source, notes, IRR); holdings the import created are removed.
// Undo must refuse when later trades exist on a stock in the note, and must
// serialize with concurrent imports so the blocker check can never run against
// stale data.
//
// Run with: npx tsx --test server/contractNoteUndo.test.ts

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { applyContractNoteImport, undoContractNoteImport } from "./contractNotes";
import {
  users, tenants, tenantMembers, entities, equityLineHoldings, tradeTransactions, contractNoteImports,
} from "@shared/schema";
import { and, eq } from "drizzle-orm";

const TAG = `cn-undo-test-${Date.now()}`;
let userId: string, tenantId: string, entityId: string;
let seq = 0;
const nextNote = () => `${TAG}-N${++seq}`;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [entity] = await db.insert(entities).values({ name: "Ravi", userId, tenantId }).returning();
  entityId = entity.id;
});

after(async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  await db.delete(entities).where(eq(entities.id, entityId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

const seedHolding = (over: Partial<typeof equityLineHoldings.$inferInsert> = {}) =>
  db.insert(equityLineHoldings).values({
    bucket: "IIFL",
    name: `${TAG} Alpha Ltd`,
    entityName: "Ravi",
    ticker: "ALPHA",
    isin: "INE001A01036",
    exchange: "NSE",
    series: "EQ",
    quantity: 100,
    avgCost: 50,
    purchaseValue: 5000,
    marketPrice: 60,
    currentValue: 6000,
    purchaseDate: "2024-03-15",
    irrPct: 12.5,
    notes: "original note",
    source: "Wealth Register Report",
    userId, tenantId,
    ...over,
  }).returning().then((r) => r[0]);

const runImport = (trades: any[], over: any = {}) =>
  withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: nextNote(),
      tradeDate: "2026-08-10", bucket: "IIFL", entityName: "Ravi",
      trades: trades.map((trade) =>
        trade.name === `${TAG} Alpha Ltd` &&
        !trade.isin &&
        !(trade.symbol && trade.exchange && trade.series)
          ? { ...trade, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ" }
          : trade),
      ...over,
    }));

const runUndo = (noteId: string) =>
  withTenantDbContext(userId, tenantId, (tx) =>
    undoContractNoteImport(tx as any, { tenantId, noteId }));

const holdings = () =>
  db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
const wipe = async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
};

test("bucket history keeps canonical owner identity and simultaneous undo creates one reversal", async () => {
  await wipe();
  await seedHolding();
  const beforeHoldings = await holdings();
  const { noteImportId } = await runImport([
    {
      name: `${TAG} Old Purchase Ltd`,
      symbol: "OLD",
      isin: "INE004A01030",
      exchange: "NSE",
      series: "EQ",
      action: "BUY",
      quantity: 15,
      price: 80,
      netAmount: 1204,
      charges: 4,
    },
  ], { entryMode: "HISTORY_ONLY" });

  assert.deepEqual(await holdings(), beforeHoldings, "bucket history must not mutate current holdings");
  const [forward] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.contractNoteImportId, noteImportId));
  assert.equal(forward.entryMode, "HISTORY_ONLY");
  assert.equal(forward.entityId, entityId);
  assert.equal(forward.entityName, "Ravi");

  const attempts = await Promise.allSettled([runUndo(noteImportId), runUndo(noteImportId)]);
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(attempts.filter((result) => result.status === "rejected").length, 1);
  assert.deepEqual(await holdings(), beforeHoldings, "history undo must remain balance-neutral");

  const reversals = await db.select().from(contractNoteImports).where(and(
    eq(contractNoteImports.tenantId, tenantId),
    eq(contractNoteImports.reversalOfImportId, noteImportId),
  ));
  assert.equal(reversals.length, 1, "only one reversal chain may be recorded");
  const allLedger = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(allLedger.length, 2, "one forward row and one inverse row");
  assert.ok(allLedger.every((row) => row.entryMode === "HISTORY_ONLY"));
});

test("full-exit SELL undo restores the exact original holding row (append-only)", async () => {
  await wipe();
  const orig = await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "SELL", quantity: 100, price: 65, netAmount: 6500 },
  ]);
  assert.equal((await holdings()).length, 0, "holding deleted by full-exit sell");

  const { reversed } = await runUndo(noteImportId);
  assert.equal(reversed, 1);
  const after_ = await holdings();
  assert.equal(after_.length, 1);
  const h = after_[0];
  // Identity and every field the import path doesn't recompute must survive.
  assert.equal(h.id, orig.id, "restored with original id");
  assert.equal(h.quantity, 100);
  assert.equal(h.avgCost, 50);
  assert.equal(h.purchaseValue, 5000);
  assert.equal(h.marketPrice, 60);
  assert.equal(h.currentValue, 6000);
  assert.equal(h.purchaseDate, "2024-03-15");
  assert.equal(h.irrPct, 12.5);
  assert.equal(h.notes, "original note");
  assert.equal(h.source, "Wealth Register Report");
  assert.equal(h.entityName, "Ravi");

  // Append-only: original import + ledger row preserved; reversal import + inverse row inserted.
  const allImports = await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  assert.equal(allImports.length, 2, "original + reversal import both present");
  assert.ok(allImports.find((r) => r.id === noteImportId), "original import preserved");
  assert.ok(allImports.find((r) => r.reversalOfImportId === noteImportId), "reversal import inserted");

  const allLedger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  // 1 forward SELL + 1 inverse BUY.
  assert.equal(allLedger.length, 2, "forward row + inverse reversal row both present");
  const inverseRows = allLedger.filter((r) => r.reversalOfTransactionId != null);
  assert.equal(inverseRows.length, 1, "one inverse reversal row");
  assert.equal(inverseRows[0].action, "BUY", "inverse of SELL is BUY");
});

test("mixed BUY/SELL note (update + create + full exit) undoes to the exact prior state", async () => {
  await wipe();
  const orig = await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY", quantity: 50, price: 60, netAmount: 3000 },
    { name: `${TAG} Beta Ltd`, symbol: null, action: "BUY", quantity: 10, price: 100, netAmount: 1000 },
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "SELL", quantity: 150, price: 65, netAmount: 9750 },
  ]);
  let cur = await holdings();
  assert.equal(cur.length, 1, "Alpha fully exited, Beta created");
  assert.equal(cur[0].name, `${TAG} Beta Ltd`);

  const { reversed } = await runUndo(noteImportId);
  assert.equal(reversed, 3);
  cur = await holdings();
  assert.equal(cur.length, 1, "Beta removed, Alpha restored");
  const h = cur[0];
  assert.equal(h.id, orig.id);
  assert.equal(h.quantity, 100);
  assert.equal(h.avgCost, 50);
  assert.equal(h.purchaseValue, 5000);
  assert.equal(h.purchaseDate, "2024-03-15");
  assert.equal(h.irrPct, 12.5);
  assert.equal(h.source, "Wealth Register Report");

  // 3 forward rows + 3 inverse rows + original import + reversal import.
  const allImports = await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  assert.equal(allImports.length, 2, "original + reversal import both present");
  const allLedger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(allLedger.length, 6, "3 forward + 3 inverse rows");
});

test("undo is rejected when a later trade exists on a stock in the note", async () => {
  await wipe();
  await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY", quantity: 10, price: 60, netAmount: 600 },
  ]);
  // A later manual trade on the same stock.
  await db.insert(tradeTransactions).values({
    tenantId, action: "BUY", name: `${TAG} Alpha Ltd`, quantity: 5, price: 62, amount: 310,
    currency: "INR", tradeDate: "2026-08-12", portfolioName: "IIFL Stocks", portfolioType: "DIRECT_EQUITY", assetType: "equity",
  });
  await assert.rejects(runUndo(noteImportId), (err: any) => {
    assert.equal(err.statusCode, 409);
    assert.match(err.message, /later trades exist/);
    return true;
  });
  // The original import must be untouched by the failed undo.
  assert.equal((await db.select().from(contractNoteImports).where(eq(contractNoteImports.id, noteImportId))).length, 1);
  // No reversal import should have been created.
  const allImports = await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  assert.ok(!allImports.find((r) => r.reversalOfImportId === noteImportId), "no reversal created on blocked undo");
});

test("undo is rejected when already reversed", async () => {
  await wipe();
  await seedHolding();
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY", quantity: 10, price: 60, netAmount: 600 },
  ]);
  await runUndo(noteImportId);
  await assert.rejects(runUndo(noteImportId), (err: any) => {
    assert.equal(err.statusCode, 409);
    assert.match(err.message, /already been reversed/);
    return true;
  });
});

test("undo serializes with a concurrent import — no stale blocker check", async () => {
  await wipe();
  await seedHolding({ quantity: 1000, purchaseValue: 50000, currentValue: 60000 });
  const { noteImportId } = await runImport([
    { name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY", quantity: 10, price: 60, netAmount: 600 },
  ]);

  // Start an import that grabs the bucket lock and holds it while the undo
  // starts; the undo must wait for it and then see its later trade.
  let releaseImport!: () => void;
  const importGate = new Promise<void>((r) => { releaseImport = r; });
  const slowImport = withTenantDbContext(userId, tenantId, async (tx) => {
    const out = await applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "TestBroker", noteNumber: nextNote(),
      tradeDate: "2026-08-11", bucket: "IIFL", entityName: "Ravi",
      trades: [{ name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY", quantity: 5, price: 61, netAmount: 305 }],
    });
    await importGate; // keep the lock held while undo is queued behind it
    return out;
  });
  await new Promise((r) => setTimeout(r, 300)); // let slowImport take the lock
  const undoAttempt = runUndo(noteImportId);
  await new Promise((r) => setTimeout(r, 300)); // undo now queued on the advisory lock
  releaseImport();
  await slowImport;
  await assert.rejects(undoAttempt, (err: any) => {
    assert.equal(err.statusCode, 409);
    assert.match(err.message, /later trades exist/);
    return true;
  });
});

test("duplicate note content blocked — row fingerprints prevent double counting", async () => {
  await wipe();
  await seedHolding({ name: `${TAG} Alpha Ltd`, quantity: 100, avgCost: 50, purchaseValue: 5000 });
  const noteNumber = `${TAG}-dup`;
  const trades = [{
    name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036",
    exchange: "NSE", series: "EQ", action: "BUY" as const,
    quantity: 30, price: 60, netAmount: 1810,
  }];
  const doImport = () => withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "Kotak", noteNumber, tradeDate: "2026-08-12",
      bucket: "IIFL", entityName: "Ravi", trades,
    }));
  await doImport();
  await assert.rejects(doImport(), (err: any) => {
    assert.equal(err.statusCode, 409);
    return true;
  });
  const h = await holdings();
  const alpha = h.find((r) => r.name === `${TAG} Alpha Ltd`)!;
  assert.equal(alpha.quantity, 130, "second import must not apply");
});

test("ambiguous ticker across conflicting ISINs throws 409 review error", async () => {
  await wipe();
  // Two holdings for 'Alpha' with different ISINs — simulates a data integrity issue.
  await db.insert(equityLineHoldings).values({
    bucket: "IIFL", name: `${TAG} Alpha Ltd`, entityName: "Ravi",
    ticker: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ",
    quantity: 50, avgCost: 50, purchaseValue: 2500, userId, tenantId,
  });
  await db.insert(equityLineHoldings).values({
    bucket: "IIFL", name: `${TAG} Alpha Ltd`, entityName: "Ravi",
    ticker: "ALPHA", isin: "INE001A01999", exchange: "NSE", series: "EQ",
    quantity: 50, avgCost: 55, purchaseValue: 2750, userId, tenantId,
  });
  await assert.rejects(
    runImport([{ name: `${TAG} Alpha Ltd`, symbol: "ALPHA", exchange: "NSE", series: "EQ", action: "BUY", quantity: 10, price: 60, netAmount: 600 }]),
    (err: any) => {
      assert.equal(err.statusCode, 409);
      assert.match(err.message, /multiple holdings/);
      return true;
    },
  );
});

test("identifier-less reviewed BUY never mutates an existing same-name holding", async () => {
  await wipe();
  await seedHolding();
  const result = await runImport([{
    name: `${TAG} Alpha Limited`,
    action: "BUY",
    quantity: 10,
    price: 60,
    netAmount: 600,
  }]);
  assert.equal(result.results[0].applied, "created");
  const rows = await holdings();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.isin === "INE001A01036")?.quantity, 100);
});

test("selected entity never falls back to an unassigned holding", async () => {
  await wipe();
  await db.insert(equityLineHoldings).values({
    bucket: "IIFL", name: `${TAG} Alpha Ltd`, entityName: null,
    ticker: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ",
    quantity: 50, avgCost: 50, purchaseValue: 2500, userId, tenantId,
  });
  await runImport([{
    name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036",
    exchange: "NSE", series: "EQ", action: "BUY", quantity: 10, price: 60, netAmount: 600,
  }]);
  const rows = await holdings();
  assert.equal(rows.length, 2, "a new exact-entity holding was created");
  assert.equal(rows.find((row) => row.entityName == null)?.quantity, 50, "unassigned row untouched");
  assert.equal(rows.find((row) => row.entityName === "Ravi")?.quantity, 10, "selected entity owns the import");
});
