// Multi-fill contract-note import tests. Every source fill remains a ledger
// row, while sequential holding arithmetic must still produce exact totals.
//
// Run with: npx tsx --test server/contractNoteAggregation.test.ts

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { applyContractNoteImport } from "./contractNotes";
import { normalizeParsedTrades } from "./contract-note-parser";
import {
  users, tenants, tenantMembers, equityLineHoldings, tradeTransactions, contractNoteImports,
} from "@shared/schema";
import { eq } from "drizzle-orm";

const TAG = `cn-agg-test-${Date.now()}`;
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

const wipe = async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
};

const seed = (over: Partial<typeof equityLineHoldings.$inferInsert>) =>
  db.insert(equityLineHoldings).values({
    bucket: "IIFL", entityName: "Ravi", userId, tenantId,
    ...over,
  } as any).returning().then((r) => r[0]);

const runImport = (trades: any[]) =>
  withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "Kotak Securities", noteNumber: nextNote(),
      tradeDate: "2026-08-12", bucket: "IIFL", entityName: "Ravi", trades,
    }));

const holdingsByName = async () => {
  const rows = await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId));
  return new Map(rows.map((r) => [r.name, r]));
};

// Holdings columns are single-precision `real` (~7 significant digits), so
// large rupee values carry up to ~1e-7 relative rounding — compare with a
// relative tolerance, not an absolute paisa.
const near = (a: number | null, b: number, msg: string) =>
  assert.ok(a != null && Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 1e-6), `${msg}: got ${a}, expected ~${b}`);

test("multi-security note preserves every fill and produces correct final holdings", async () => {
  await wipe();
  // Existing positions before the note.
  await seed({ name: `${TAG} Reliance Industries Ltd`, ticker: "RELIANCE", isin: "INE002A01018", exchange: "NSE", series: "EQ", quantity: 100, avgCost: 2500, purchaseValue: 250000, marketPrice: 2800, currentValue: 280000 });
  await seed({ name: `${TAG} HDFC Bank Ltd`, ticker: "HDFCBANK", isin: "INE040A01034", exchange: "NSE", series: "EQ", quantity: 500, avgCost: 1500, purchaseValue: 750000, marketPrice: 1600, currentValue: 800000 });
  await seed({ name: `${TAG} ITC Ltd`, ticker: "ITC", isin: "INE154A01025", exchange: "NSE", series: "EQ", quantity: 300, avgCost: 400, purchaseValue: 120000, marketPrice: 440, currentValue: 132000 });

  // End-to-end through deterministic normalization: all eight source fills
  // stay independent and are applied sequentially.
  const rawFills = [
    { name: `${TAG} Reliance Industries Ltd`, symbol: "RELIANCE", isin: "INE002A01018", exchange: "NSE", series: "EQ", action: "BUY", quantity: 100, price: 2850, netAmount: 286276.86 },
    { name: `${TAG} Reliance Industries Ltd`, symbol: "RELIANCE", isin: "INE002A01018", exchange: "NSE", series: "EQ", action: "BUY", quantity: 150, price: 2852, netAmount: 429716.17 },
    { name: `${TAG} Reliance Industries Ltd`, symbol: "RELIANCE", isin: "INE002A01018", exchange: "NSE", series: "EQ", action: "BUY", quantity: 50, price: 2855, netAmount: 142837.56 },
    { name: `${TAG} Tata Motors Ltd`, symbol: "TATAMOTORS", isin: "INE155A01022", exchange: "NSE", series: "EQ", action: "BUY", quantity: 200, price: 975.5, netAmount: 195848.11 },
    { name: `${TAG} HDFC Bank Ltd`, symbol: "HDFCBANK", isin: "INE040A01034", exchange: "NSE", series: "EQ", action: "SELL", quantity: 80, price: 1640, netAmount: 130791.14 },
    { name: `${TAG} HDFC Bank Ltd`, symbol: "HDFCBANK", isin: "INE040A01034", exchange: "NSE", series: "EQ", action: "SELL", quantity: 120, price: 1642.5, netAmount: 196250.00 },
    { name: `${TAG} Infosys Ltd`, symbol: "INFY", isin: "INE009A01021", exchange: "NSE", series: "EQ", action: "BUY", quantity: 60, price: 1520, netAmount: 91549.70 },
    { name: `${TAG} ITC Ltd`, symbol: "ITC", isin: "INE154A01025", exchange: "NSE", series: "EQ", action: "SELL", quantity: 300, price: 445.25, netAmount: 133062.81 },
  ];
  const { trades: normalized } = normalizeParsedTrades(rawFills);
  assert.equal(normalized.length, 8, "every source fill remains independent");
  const relTrades = normalized.filter((t) => t.name.includes("Reliance"));
  assert.equal(relTrades.reduce((sum, trade) => sum + trade.quantity, 0), 300);
  const relNet = 286276.86 + 429716.17 + 142837.56;
  assert.ok(Math.abs(relTrades.reduce((sum, trade) => sum + trade.netAmount, 0) - relNet) < 0.01);

  const { results } = await runImport(normalized);
  assert.equal(results.length, 8);

  const h = await holdingsByName();

  // BUY merge: qty 100→400, cost total 250000 + 858830.59 (once, not per fill).
  const rel = h.get(`${TAG} Reliance Industries Ltd`)!;
  assert.equal(rel.quantity, 400);
  near(rel.purchaseValue, 1108830.59, "Reliance purchaseValue");
  near(rel.avgCost, 1108830.59 / 400, "Reliance avgCost (WAP)");
  assert.equal(rel.marketPrice, 2800, "contract-note trade price must not replace live market price");
  near(rel.currentValue, 400 * 2800, "Reliance current value stays on existing live price");

  // New holding: avgCost = netAmount / qty.
  const tm = h.get(`${TAG} Tata Motors Ltd`)!;
  assert.equal(tm.quantity, 200);
  near(tm.purchaseValue, 195848.11, "TataMotors purchaseValue");
  near(tm.avgCost, 195848.11 / 200, "TataMotors avgCost");
  assert.equal(tm.marketPrice, null, "new holding must not use contract-note price as market price");
  assert.equal(tm.currentValue, null, "new holding waits for live market valuation");

  // Partial SELL: qty 500→300 at prior avg cost; avgCost unchanged.
  const hd = h.get(`${TAG} HDFC Bank Ltd`)!;
  assert.equal(hd.quantity, 300);
  near(hd.avgCost, 1500, "HDFC avgCost unchanged");
  near(hd.purchaseValue, 450000, "HDFC purchaseValue = avgCost × remaining qty");
  assert.equal(hd.marketPrice, 1600);
  near(hd.currentValue, 300 * 1600, "HDFC current value stays on existing live price");
  const hdfcGain = results.filter((r: any) => r.name.includes("HDFC"))
    .reduce((sum: number, result: any) => sum + (result.realizedGain || 0), 0);
  near(hdfcGain, 327041.14 - 1500 * 200, "HDFC realized gain");

  // Full-exit SELL removes the holding; realized gain vs prior avg cost.
  assert.equal(h.get(`${TAG} ITC Ltd`), undefined, "ITC fully exited");
  const itcResult = results.find((r: any) => r.name.includes("ITC"))!;
  near(itcResult.realizedGain, 133062.81 - 400 * 300, "ITC realized gain");

  const inf = h.get(`${TAG} Infosys Ltd`)!;
  assert.equal(inf.quantity, 60);

  // Ledger: exactly one row per source fill, all linked to the note.
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 8);
  assert.ok(ledger.every((r) => r.contractNoteImportId != null));
});

test("a high-volume note commits all fills without leaving the import pending", async () => {
  await wipe();
  const trades = Array.from({ length: 90 }, (_, index) => ({
    name: `${TAG} Volume Stock ${index}`,
    symbol: `VOL${index}`,
    isin: `INE${String(index).padStart(9, "0")}`,
    exchange: "NSE",
    series: "EQ",
    action: "BUY" as const,
    quantity: index + 1,
    price: 100 + index,
    netAmount: (index + 1) * (100 + index),
  }));

  const { results } = await runImport(trades);
  assert.equal(results.length, 90);
  assert.equal((await holdingsByName()).size, 90);
  assert.equal(
    (await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId))).length,
    90,
  );
});

test("re-importing the same note is blocked — no double counting possible", async () => {
  await wipe();
  await seed({ name: `${TAG} Alpha Ltd`, ticker: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", quantity: 100, avgCost: 50, purchaseValue: 5000 });
  const noteNumber = `${TAG}-dup`;
  const trades = [{ name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036", exchange: "NSE", series: "EQ", action: "BUY" as const, quantity: 30, price: 60, netAmount: 1810 }];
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
  const h = await holdingsByName();
  const a = h.get(`${TAG} Alpha Ltd`)!;
  assert.equal(a.quantity, 130, "second import must not apply");
  near(a.purchaseValue, 6810, "purchase value counted once");
});

test("duplicate fills in one payload and across notes are skipped while valid new fills append", async () => {
  await wipe();
  await seed({
    name: `${TAG} Alpha Ltd`,
    ticker: "ALPHA",
    isin: "INE001A01036",
    exchange: "NSE",
    series: "EQ",
    quantity: 100,
    avgCost: 50,
    purchaseValue: 5000,
  });
  const firstFill = {
    name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036",
    exchange: "NSE", series: "EQ", action: "BUY" as const,
    quantity: 10, price: 60, netAmount: 600, tradeId: "T-001", orderId: "O-001",
  };
  const first = await withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "Broker A", noteNumber: nextNote(),
      tradeDate: "2026-08-12", bucket: "IIFL", entityName: "Ravi",
      trades: [firstFill, { ...firstFill }],
      sourceMeta: {
        sourceFileHash: "a".repeat(64),
        parserVersion: "universal-contract-note-v2",
        sourceFormat: "xlsx",
        documentType: "CONTRACT_NOTE",
        documentConfidence: 0.99,
        sourceMetadata: { sheetNames: ["Trades"] },
      },
    }));
  assert.equal(first.results.length, 1);
  assert.equal(first.duplicatesSkipped, 1, "duplicate in the submitted payload skipped");

  const second = await withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, broker: "Broker A", noteNumber: nextNote(),
      tradeDate: "2026-08-12", bucket: "IIFL", entityName: "Ravi",
      trades: [
        firstFill,
        { ...firstFill, tradeId: "T-002", orderId: "O-002" },
      ],
      sourceMeta: { sourceFileHash: "b".repeat(64), parserVersion: "universal-contract-note-v2" },
    }));
  assert.equal(second.results.length, 1);
  assert.equal(second.duplicatesSkipped, 1, "already-recorded fill skipped");

  const h = await holdingsByName();
  assert.equal(h.get(`${TAG} Alpha Ltd`)!.quantity, 120, "only two unique fills applied");
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.deepEqual(ledger.map((row) => row.brokerTradeId).sort(), ["T-001", "T-002"]);
  const imports = await db.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  const firstImport = imports.find((row) => row.sourceFileHash === "a".repeat(64));
  assert.equal(firstImport?.sourceFormat, "xlsx");
  assert.deepEqual(firstImport?.sourceMetadata, { sheetNames: ["Trades"] });
});

test("source-bound row identity cannot be bypassed by changing display note metadata", async () => {
  await wipe();
  await seed({
    name: `${TAG} Alpha Ltd`, ticker: "ALPHA", isin: "INE001A01036",
    exchange: "NSE", series: "EQ", quantity: 100, avgCost: 50, purchaseValue: 5000,
  });
  const fill = {
    name: `${TAG} Alpha Ltd`, symbol: "ALPHA", isin: "INE001A01036",
    exchange: "NSE", series: "EQ", action: "BUY" as const,
    quantity: 10, price: 60, netAmount: 600,
    rawSourceText: "[Trades!ROW_7] Alpha BUY 10 60 600",
    sourceRowOrdinal: 7,
  };
  const sourceMeta = {
    sourceFileHash: "c".repeat(64),
    identityDate: `source:${"c".repeat(64)}`,
  };
  await withTenantDbContext(userId, tenantId, (tx) =>
    applyContractNoteImport(tx as any, {
      tenantId, userId, noteNumber: "USER-NOTE-A", tradeDate: "2026-08-11",
      bucket: "IIFL", entityName: "Ravi", trades: [fill], sourceMeta,
    }));
  await assert.rejects(
    withTenantDbContext(userId, tenantId, (tx) =>
      applyContractNoteImport(tx as any, {
        tenantId, userId, noteNumber: "USER-NOTE-B", tradeDate: "2026-08-12",
        bucket: "IIFL", entityName: "Ravi", trades: [fill], sourceMeta,
      })),
    (error: any) => error.statusCode === 409,
  );
  const h = await holdingsByName();
  assert.equal(h.get(`${TAG} Alpha Ltd`)!.quantity, 110);
});

test("identical note and fill fingerprints are isolated by tenant", async () => {
  await wipe();
  const secondTag = `${TAG}-tenant-2`;
  const [secondUser] = await db.insert(users).values({ username: secondTag, password: "x" }).returning();
  const [secondTenant] = await db.insert(tenants).values({ name: secondTag, slug: secondTag }).returning();
  await db.insert(tenantMembers).values({
    tenantId: secondTenant.id, userId: secondUser.id, role: "owner", status: "active",
  });
  try {
    const holding = {
      bucket: "IIFL", entityName: "Ravi", name: `${TAG} Shared Ltd`,
      ticker: "SHARED", isin: "INE003A01024", exchange: "NSE", series: "EQ",
      quantity: 100, avgCost: 50, purchaseValue: 5000,
    };
    await seed(holding);
    await db.insert(equityLineHoldings).values({
      ...holding, userId: secondUser.id, tenantId: secondTenant.id,
    });
    const fill = [{
      name: `${TAG} Shared Ltd`, symbol: "SHARED", isin: "INE003A01024",
      exchange: "NSE", series: "EQ", action: "BUY" as const,
      quantity: 10, price: 60, netAmount: 600, tradeId: "SHARED-T-1",
    }];
    const sourceMeta = { sourceFileHash: "d".repeat(64), identityDate: "2026-08-12" };
    await withTenantDbContext(userId, tenantId, (tx) =>
      applyContractNoteImport(tx as any, {
        tenantId, userId, noteNumber: "SAME-NOTE", tradeDate: "2026-08-12",
        bucket: "IIFL", entityName: "Ravi", trades: fill, sourceMeta,
      }));
    await withTenantDbContext(secondUser.id, secondTenant.id, (tx) =>
      applyContractNoteImport(tx as any, {
        tenantId: secondTenant.id, userId: secondUser.id,
        noteNumber: "SAME-NOTE", tradeDate: "2026-08-12",
        bucket: "IIFL", entityName: "Ravi", trades: fill, sourceMeta,
      }));

    const firstRows = await db.select().from(equityLineHoldings)
      .where(eq(equityLineHoldings.tenantId, tenantId));
    const secondRows = await db.select().from(equityLineHoldings)
      .where(eq(equityLineHoldings.tenantId, secondTenant.id));
    assert.equal(firstRows.find((row) => row.name === `${TAG} Shared Ltd`)?.quantity, 110);
    assert.equal(secondRows.find((row) => row.name === `${TAG} Shared Ltd`)?.quantity, 110);
  } finally {
    await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, secondTenant.id));
    await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, secondTenant.id));
    await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, secondTenant.id));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, secondTenant.id));
    await db.delete(tenants).where(eq(tenants.id, secondTenant.id));
    await db.delete(users).where(eq(users.id, secondUser.id));
  }
});
