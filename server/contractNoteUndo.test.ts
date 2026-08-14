// Contract-note undo integration tests. Undo must be a TRUE reversal: every
// touched holding restored to its exact pre-import row (including fields the
// import doesn't recompute — purchase date, source, notes, IRR), holdings the
// import created removed, ledger rows + fingerprint deleted. It must refuse
// when later trades exist on a stock in the note, and it must serialize with
// concurrent imports so the blocker check can never run against stale data.
//
// Run with: npx tsx --test server/contractNoteUndo.test.ts

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { applyContractNoteImport, undoContractNoteImport } from "./contractNotes";
import {
  users, tenants, tenantMembers, equityLineHoldings, tradeTransactions, contractNoteImports,
} from "@shared/schema";
import { and, eq } from "drizzle-orm";

const TAG = `cn-undo-test-${Date.now()}`;
let userId: string, tenantId: string;
let seq = 0;
const nextNote = () => `${TAG}-N${++seq}`;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
});

after(async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

const seedHolding = (over: Partial<typeof equityLineHoldings.$inferInsert> = {}) =>
  db.insert(equityLineHoldings).values({
    bucket: "IIFL",
    name: `${TAG} Alpha Ltd`,
    entityName: "Ravi",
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
      tradeDate: "2026-08-10", bucket: "IIFL", entityName: "Ravi", trades, ...over,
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

test("full-exit SELL undo restores the exact original holding row", async () => {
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
  assert.equal((await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId))).length, 0, "ledger rows removed");
  assert.equal((await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId))).length, 0, "fingerprint removed");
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
  // Fingerprint and ledger rows must be untouched by the failed undo.
  assert.equal((await db.select().from(contractNoteImports).where(eq(contractNoteImports.id, noteImportId))).length, 1);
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

test("undo then re-import is allowed (fingerprint removed)", async () => {
  await wipe();
  await seedHolding();
  const noteNumber = nextNote();
  const trades = [{ name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY" as const, quantity: 10, price: 60, netAmount: 600 }];
  const first = await runImport(trades, { noteNumber });
  await runUndo(first.noteImportId);
  const again = await runImport(trades, { noteNumber });
  assert.ok(again.noteImportId);
});
