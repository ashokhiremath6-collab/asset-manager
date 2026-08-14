// Multi-trade contract-note import totalling tests. A note with several
// securities (one of them aggregated from multiple partial fills by the
// parser) must update each holding exactly once: BUY merges use weighted-avg
// cost off netAmount (no double counting), SELLs reduce at the prior avg cost,
// and new securities are created with avgCost = netAmount / quantity.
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

test("multi-security note (parser-aggregated partial fills) updates each holding exactly once", async () => {
  await wipe();
  // Existing positions before the note.
  await seed({ name: `${TAG} Reliance Industries Ltd`, quantity: 100, avgCost: 2500, purchaseValue: 250000, marketPrice: 2800, currentValue: 280000 });
  await seed({ name: `${TAG} HDFC Bank Ltd`, quantity: 500, avgCost: 1500, purchaseValue: 750000, marketPrice: 1600, currentValue: 800000 });
  await seed({ name: `${TAG} ITC Ltd`, quantity: 300, avgCost: 400, purchaseValue: 120000, marketPrice: 440, currentValue: 132000 });

  // End-to-end through the parser's deterministic normalization: raw
  // un-aggregated fill rows (as the LLM might return them) are normalized —
  // RELIANCE 3 BUY fills → 300 @ WAP, HDFC 2 SELL fills → 200 @ WAP — and the
  // normalized trades are the exact payload the importer receives.
  const rawFills = [
    { name: `${TAG} Reliance Industries Ltd`, symbol: null, action: "BUY", quantity: 100, price: 2850, netAmount: 286276.86 },
    { name: `${TAG} Reliance Industries Ltd`, symbol: null, action: "BUY", quantity: 150, price: 2852, netAmount: 429716.17 },
    { name: `${TAG} Reliance Industries Ltd`, symbol: null, action: "BUY", quantity: 50, price: 2855, netAmount: 142837.56 },
    { name: `${TAG} Tata Motors Ltd`, symbol: null, action: "BUY", quantity: 200, price: 975.5, netAmount: 195848.11 },
    { name: `${TAG} HDFC Bank Ltd`, symbol: null, action: "SELL", quantity: 80, price: 1640, netAmount: 130791.14 },
    { name: `${TAG} HDFC Bank Ltd`, symbol: null, action: "SELL", quantity: 120, price: 1642.5, netAmount: 196250.00 },
    { name: `${TAG} Infosys Ltd`, symbol: null, action: "BUY", quantity: 60, price: 1520, netAmount: 91549.70 },
    { name: `${TAG} ITC Ltd`, symbol: null, action: "SELL", quantity: 300, price: 445.25, netAmount: 133062.81 },
  ];
  const { trades: normalized } = normalizeParsedTrades(rawFills);
  assert.equal(normalized.length, 5, "8 raw fills normalize to 5 trades");
  const relTrade = normalized.find((t) => t.name.includes("Reliance"))!;
  assert.equal(relTrade.quantity, 300);
  const relNet = 286276.86 + 429716.17 + 142837.56;
  assert.ok(Math.abs(relTrade.netAmount - relNet) < 0.01, "Reliance netAmount summed");

  const { results } = await runImport(normalized);
  assert.equal(results.length, 5);

  const h = await holdingsByName();

  // BUY merge: qty 100→400, cost total 250000 + 858830.59 (once, not per fill).
  const rel = h.get(`${TAG} Reliance Industries Ltd`)!;
  assert.equal(rel.quantity, 400);
  near(rel.purchaseValue, 1108830.59, "Reliance purchaseValue");
  near(rel.avgCost, 1108830.59 / 400, "Reliance avgCost (WAP)");

  // New holding: avgCost = netAmount / qty.
  const tm = h.get(`${TAG} Tata Motors Ltd`)!;
  assert.equal(tm.quantity, 200);
  near(tm.purchaseValue, 195848.11, "TataMotors purchaseValue");
  near(tm.avgCost, 195848.11 / 200, "TataMotors avgCost");

  // Partial SELL: qty 500→300 at prior avg cost; avgCost unchanged.
  const hd = h.get(`${TAG} HDFC Bank Ltd`)!;
  assert.equal(hd.quantity, 300);
  near(hd.avgCost, 1500, "HDFC avgCost unchanged");
  near(hd.purchaseValue, 450000, "HDFC purchaseValue = avgCost × remaining qty");
  const sellResult = results.find((r: any) => r.name.includes("HDFC"))!;
  near(sellResult.realizedGain, 327041.14 - 1500 * 200, "HDFC realized gain");

  // Full-exit SELL removes the holding; realized gain vs prior avg cost.
  assert.equal(h.get(`${TAG} ITC Ltd`), undefined, "ITC fully exited");
  const itcResult = results.find((r: any) => r.name.includes("ITC"))!;
  near(itcResult.realizedGain, 133062.81 - 400 * 300, "ITC realized gain");

  const inf = h.get(`${TAG} Infosys Ltd`)!;
  assert.equal(inf.quantity, 60);

  // Ledger: exactly one row per aggregated trade, all linked to the note.
  const ledger = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.equal(ledger.length, 5);
  assert.ok(ledger.every((r) => r.contractNoteImportId != null));
});

test("re-importing the same note is blocked — no double counting possible", async () => {
  await wipe();
  await seed({ name: `${TAG} Alpha Ltd`, quantity: 100, avgCost: 50, purchaseValue: 5000 });
  const noteNumber = `${TAG}-dup`;
  const trades = [{ name: `${TAG} Alpha Ltd`, symbol: null, action: "BUY" as const, quantity: 30, price: 60, netAmount: 1810 }];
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
