import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as XLSX from "xlsx";
import express from "express";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, tenants, tenantMembers, entities, debtFunds, holdingCorrections, tradeTransactions } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { parseRedemptions, redemptionPreview, confirmRedemptions, folioReviewAlias } from "./fund-redemption-import";
import { registerFundRedemptionRoutes } from "./fund-redemption-routes";

const headers = ["MF_NAME", "INVESTOR_NAME", "PAN", "FOLIO_NUMBER", "SCHEME_NAME", "Type", "TRADE_DATE", "TRANSACTION_TYPE", "AMOUNT", "UNITS", "PRICE", "BROKER"];
function workbook(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...rows]), "Transactions");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
const source = (folio = "F1", units = 10) => ["Test AMC", "TEST OWNER", "AAAAA1234A", folio, `Test Debt ${folio}`, "Bond", "16-SEP-2026", "Redemption", -units * 10, -units, 10, "Broker"];
test("parses redemption evidence, signed amounts, dates and exact monetary proceeds", () => {
  const rows = parseRedemptions(workbook([source()]))!;
  assert.equal(rows[0].date, "2026-09-16");
  assert.equal(rows[0].amount, 100);
  assert.equal(rows[0].units, 10);
  assert.equal(rows[0].evidence.AMOUNT, -100);
  const actualShape = source(); actualShape[8] = -10188297.34; actualShape[9] = -200998.598; actualShape[10] = 50.6884;
  assert.equal(parseRedemptions(workbook([actualShape]))![0].amount, 10188297.34);
});
test("invalid dates, mixed transaction types, mismatched signs, bad values and duplicates fail closed", () => {
  for (const [index, value] of [[6, "31-FEB-2026"], [7, "Purchase"], [8, 100], [9, 0], [10, 2], [5, "Equity"]] as const) {
    const row = source(); row[index] = value;
    assert.throws(() => parseRedemptions(workbook([row])));
  }
  assert.throws(() => parseRedemptions(workbook([source(), source()])), /identical/);
  assert.equal(parseRedemptions(Buffer.from("Name,Current Value\nTest,100")), null);
});
test("folio suffix variations are narrowly recognized for explicit review, not fuzzy identity matching", () => {
  assert.equal(folioReviewAlias("123456/66", "123456"), true);
  assert.equal(folioReviewAlias("123456", "123456/66"), true);
  assert.equal(folioReviewAlias("123456/66", "123456/67"), false);
  assert.equal(folioReviewAlias("123456/66", "123457"), false);
});

const tag = `redemption-${Date.now()}`;
let userId = "", tenantId = "", entityId = "", otherUserId = "", otherTenantId = "", foreignId = "";
let server: Server, base = "";
const fundIds: Record<string, string> = {};
before(async () => {
  for (const other of [false, true]) {
    const suffix = other ? "-other" : "";
    const [u] = await db.insert(users).values({ username: tag + suffix, password: "test" }).returning();
    const [t] = await db.insert(tenants).values({ name: tag + suffix, slug: tag + suffix }).returning();
    await db.insert(tenantMembers).values({ tenantId: t.id, userId: u.id, role: "owner", status: "active" });
    if (other) { otherUserId = u.id; otherTenantId = t.id; } else { userId = u.id; tenantId = t.id; }
    await withTenantDbContext(u.id, t.id, async tx => {
      const [e] = await tx.insert(entities).values({ tenantId: t.id, userId: u.id, name: "TEST OWNER", panNumber: "AAAAA1234A" }).returning();
      if (!other) entityId = e.id;
      for (const folio of other ? ["F1"] : ["F1", "F2", "F3", "F4", "F5", "F6"]) {
        const [fund] = await tx.insert(debtFunds).values({
          tenantId: t.id, userId: u.id, entityId: e.id, fundName: `Test Debt ${folio}`,
          sourceFolio: folio, sourceAsOfDate: folio === "F3" ? "2026-09-17" : "2026-09-01",
          units: 100, nav: 12, investedAmount: 800, currentValue: 1200, purchaseDate: "2020-01-15",
        }).returning();
        if (other) foreignId = fund.id; else fundIds[folio] = fund.id;
      }
    });
  }
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: req.headers["x-test-user"] || userId } as any;
    req.isAuthenticated = (() => !req.headers["x-anonymous"]) as any;
    req.session = {} as any; next();
  });
  registerFundRedemptionRoutes(app);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [u, t] of [[userId, tenantId], [otherUserId, otherTenantId]]) if (u && t) {
    await withTenantDbContext(u, t, async tx => {
      await tx.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, t));
      await tx.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, t));
      await tx.delete(debtFunds).where(eq(debtFunds.tenantId, t));
      await tx.delete(entities).where(eq(entities.tenantId, t));
    });
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, t));
    await db.delete(tenants).where(eq(tenants.id, t));
    await db.delete(users).where(eq(users.id, u));
  }
});
async function review(rows: NonNullable<ReturnType<typeof parseRedemptions>>) {
  return withTenantDbContext(userId, tenantId, async tx => (await redemptionPreview(tx, tenantId, rows)).map(r => ({
    fingerprint: r.fingerprint, fundId: r.suggestedId, verified: true,
    version: r.candidates.find(c => c.id === r.suggestedId)?.version || "",
  })));
}
test("preview is read-only, exact matching excludes other workspaces and conflicting folios", async () => {
  const rows = parseRedemptions(workbook([source()]))!;
  const preview = await withTenantDbContext(userId, tenantId, tx => redemptionPreview(tx, tenantId, rows));
  assert.equal(preview[0].candidates.length, 1);
  assert.equal(preview[0].suggestedId, fundIds.F1);
  assert.notEqual(preview[0].suggestedId, foreignId);
  const [fund] = await db.select().from(debtFunds).where(eq(debtFunds.id, fundIds.F1));
  assert.equal(fund.units, 100);
});
test("atomic batch saves stated proceeds, reduces proportional cost/value, and concurrent retries skip duplicates", async () => {
  const rows = parseRedemptions(workbook([source(), source("F2")]))!;
  const choices = await review(rows);
  const results = await Promise.all([1, 2].map(() => withTenantDbContext(userId, tenantId,
    tx => confirmRedemptions(tx, tenantId, userId, rows, choices, "synthetic-file"))));
  assert.deepEqual(results.map(r => r.saved).sort(), [0, 2]);
  for (const folio of ["F1", "F2"]) {
    const [fund] = await db.select().from(debtFunds).where(eq(debtFunds.id, fundIds[folio]));
    assert.equal(fund.units, 90); assert.equal(fund.investedAmount, 720); assert.equal(fund.currentValue, 1080);
  }
  const trades = await withTenantDbContext(userId, tenantId, tx => tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId)));
  assert.equal(trades.length, 2); assert.equal(trades[0].amount, 100); assert.equal(trades[0].realizedGain, 20);
  assert.equal(trades[0].evidenceJson.AMOUNT, -100);
});
test("oversell in a later row rolls back the complete batch", async () => {
  const rows = parseRedemptions(workbook([source("F4"), source("F5", 101)]))!;
  const choices = await review(rows);
  await assert.rejects(withTenantDbContext(userId, tenantId,
    tx => confirmRedemptions(tx, tenantId, userId, rows, choices, "rollback")), /exceeds/);
  const [fund] = await db.select().from(debtFunds).where(eq(debtFunds.id, fundIds.F4));
  assert.equal(fund.units, 100);
});
test("newer snapshots, foreign IDs, missing verification, changed reviews, and nonmembers are rejected", async () => {
  const rows = parseRedemptions(workbook([source("F3")]))!;
  const choices = await review(rows);
  await assert.rejects(withTenantDbContext(userId, tenantId,
    tx => confirmRedemptions(tx, tenantId, userId, rows, choices, "newer")), /on or after/);
  const pending = parseRedemptions(workbook([source("F4")]))!, selection = await review(pending);
  for (const alteration of [{ fundId: foreignId }, { verified: false }, { version: "old" }, { fingerprint: "forged" }]) {
    await assert.rejects(withTenantDbContext(userId, tenantId,
      tx => confirmRedemptions(tx, tenantId, userId, pending, [{ ...selection[0], ...alteration }], "forged")));
  }
  await assert.rejects(withTenantDbContext(otherUserId, tenantId, tx => redemptionPreview(tx, tenantId, pending)), /not an active member/);
});
test("HTTP file preview and confirmation use authoritative bytes and allow a full redemption exactly once", async () => {
  const bytes = workbook([source("F6", 100)]);
  const body = (selections?: unknown) => {
    const form = new FormData(); form.append("file", new Blob([new Uint8Array(bytes)]), "redemptions.xlsx");
    if (selections) form.append("selections", JSON.stringify(selections)); return form;
  };
  assert.equal((await fetch(base + "/api/fund-redemptions/preview", { method: "POST", body: body(), headers: { "x-anonymous": "1" } })).status, 401);
  const response = await fetch(base + "/api/fund-redemptions/preview", { method: "POST", body: body() });
  assert.equal(response.status, 200);
  const preview = await response.json();
  const r = preview.rows[0];
  const selections = [{ fingerprint: r.fingerprint, fundId: r.suggestedId, version: r.candidates[0].version, verified: true }];
  for (const expected of [1, 0]) {
    const saved = await fetch(base + "/api/fund-redemptions/confirm", { method: "POST", body: body(selections) });
    assert.equal(saved.status, 200); assert.equal((await saved.json()).saved, expected);
  }
  const [fund] = await db.select().from(debtFunds).where(eq(debtFunds.id, fundIds.F6));
  assert.equal(fund.units, 0); assert.equal(fund.currentValue, 0); assert.equal(fund.investedAmount, 0);
  const archives = await withTenantDbContext(userId, tenantId, tx => tx.select().from(holdingCorrections)
    .where(eq(holdingCorrections.holdingId, fundIds.F6)));
  assert.equal(archives.length, 1);
  assert.equal(archives[0].correctionMode, "REDEMPTION_ARCHIVE");
  assert.equal((archives[0].beforeValues as any).units, 100);
  assert.equal((archives[0].beforeValues as any).investedAmount, 800);
  assert.equal((archives[0].beforeValues as any).purchaseDate, "2020-01-15");
});