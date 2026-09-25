import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as XLSX from "xlsx";
import express from "express";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { db } from "./db";
import {
  users, tenants, tenantMembers, entities, debtFunds, holdingCorrections, tradeTransactions,
  portfolios, snapshots, equityHoldings, equityLineHoldings,
} from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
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
function sectioned(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Name : TEST OWNER"], ["Pan : AAAAA1234A"],
    ["", "", "", "", "Section A :Subscriptions", "", "", "", "", "Section B : Outflows"],
    ["Fund", "Fund Name", "Folio Number", "Scheme Name", "Trxn.Type", "Date", "Current Units",
      "Grandfathered NAV", "Grandfathered Cost", "Trxn.Type ", "Date ", "Units", "Amount", "Price"],
    ...rows,
  ]), "Sheet1");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
const equityRow = (units = 10, folio = "123456") => ["108", "Test AMC", folio,
  "Test Index Fund - Direct Plan - ISIN : INF789F1AUT5", "Purchase", "01-Sep-2026", 100, 0, 0,
  "Redemption", "15-Sep-2026", units, units * 20, 20];
const stfRow = (units = 10, folio = "STF123") => ["108", "Test AMC", folio,
  "Test Liquid Fund - Direct Plan Growth Plan - Growth Option ( INF789F1AUT6)", "Purchase", "01-Sep-2026", 100, 0, 0,
  "Redemption", "15-Sep-2026", units, units * 20, 20];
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
test("recognizes sectioned redemption workbooks rather than treating their rows as holdings", () => {
  const [row] = parseRedemptions(sectioned([equityRow()]))!;
  assert.equal(row.owner, "TEST OWNER");
  assert.equal(row.pan, "AAAAA1234A");
  assert.equal(row.isin, "INF789F1AUT5");
  assert.equal(row.amount, 200);
  assert.equal(row.evidence.redemptionType, "Redemption");
  const roundedNav = equityRow(); roundedNav[13] = 19.995;
  assert.equal(parseRedemptions(sectioned([roundedNav]))![0].amount, 200);
  const wrongNav = equityRow(); wrongNav[13] = 19;
  assert.throws(() => parseRedemptions(sectioned([wrongNav])), /differ materially/);
  assert.throws(() => parseRedemptions(sectioned([equityRow(), equityRow()])), /identical redemption rows.*rows 5 and 6/);
});

const tag = `redemption-${Date.now()}`;
let userId = "", tenantId = "", entityId = "", otherUserId = "", otherTenantId = "", foreignId = "";
let server: Server, base = "";
const fundIds: Record<string, string> = {};
let equityPortfolioId = "", equitySnapshotId = "", equityHoldingId = "", stfHoldingId = "";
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
  await withTenantDbContext(userId, tenantId, async tx => {
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId, userId, entityId, name: "Test index fund", type: "MUTUAL_FUND",
    }).returning();
    equityPortfolioId = portfolio.id;
    const [snapshot] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-09-01", totalValue: 2000, sourceName: "Test statement",
    }).returning();
    equitySnapshotId = snapshot.id;
    const [holding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, entityId, companyName: "Test index fund", isin: "INF789F1AUT5",
      accountId: "123456", quantity: 100, purchaseValue: 1000, currentValue: 2000, avgCost: 10,
    }).returning();
    equityHoldingId = holding.id;
    const [shortTerm] = await tx.insert(equityLineHoldings).values({
      tenantId, userId, bucket: "STF", name: "Test Liquid Fund(G)-Direct", entityName: "TEST OWNER",
      quantity: 100, purchaseValue: 1000, currentValue: 2000, avgCost: 10, marketPrice: 20,
      rawRowJson: { entityId, asOfDate: "2026-09-01" },
    }).returning();
    stfHoldingId = shortTerm.id;
  });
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
      await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, t));
      await tx.delete(equityHoldings).where(eq(equityHoldings.snapshotId, equitySnapshotId));
      await tx.delete(snapshots).where(eq(snapshots.id, equitySnapshotId));
      await tx.delete(portfolios).where(eq(portfolios.id, equityPortfolioId));
      await tx.delete(debtFunds).where(eq(debtFunds.tenantId, t));
      await tx.delete(entities).where(eq(entities.tenantId, t));
    });
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, t));
    await db.delete(tenants).where(eq(tenants.id, t));
    await db.delete(users).where(eq(users.id, u));
  }
});
test("equity redemption requires exact PAN, ISIN and folio, and updates value once", async () => {
  const bytes = sectioned([equityRow(10), equityRow(20)]);
  const rows = parseRedemptions(bytes)!;
  // Two distinct economic transactions; same-day rows are each reviewed and applied.
  const selections = await review(rows);
  assert.equal(selections.length, 2);
  assert.equal(selections[0].fundId, equityHoldingId);
  await withTenantDbContext(userId, tenantId, async tx => {
    const mismatched = parseRedemptions(sectioned([equityRow(10, "654321")]))!;
    assert.equal((await redemptionPreview(tx, tenantId, mismatched))[0].candidates.some(c => c.kind === "EQUITY_MF"), false);
    await confirmRedemptions(tx, tenantId, userId, rows, selections, "equity-fixture");
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, equityHoldingId));
    const [effective] = await overlayHoldingRows(tx, tenantId, "equity_holding", [source]);
    assert.equal(effective.quantity, 70);
    assert.equal(effective.currentValue, 1400);
    const [snapshot] = await tx.select().from(snapshots).where(eq(snapshots.id, equitySnapshotId));
    assert.equal(snapshot.totalValue, 2000, "imported source total remains intact; readers apply the correction once");
    const trades = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.appliedHoldingId, equityHoldingId));
    assert.equal(trades.length, 2);
    assert.deepEqual(trades.map(t => t.amount).sort((a, b) => a - b), [200, 400]);
    assert.ok(trades.every(t => t.portfolioType === "MUTUAL_FUND" && t.action === "SELL"));
    assert.deepEqual(await confirmRedemptions(tx, tenantId, userId, rows, selections, "equity-fixture"), { saved: 0, duplicates: 2 });
  });
});
test("Short Term Fund sale opens explicit review when folio is absent and records only verified proceeds", async () => {
  const rows = parseRedemptions(sectioned([stfRow(10), stfRow(20)]))!;
  await withTenantDbContext(userId, tenantId, async tx => {
    const [initial] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, stfHoldingId));
    await tx.insert(holdingCorrections).values({
      tenantId, actorUserId: userId, holdingFamily: "equity_line", holdingId: stfHoldingId,
      correctionMode: "DIRECT", version: 1, beforeValues: initial,
      afterValues: { updatedAt: initial.updatedAt.toISOString() },
      reason: "A saved correction serializes dates as JSON text.",
    });
    const preview = await redemptionPreview(tx, tenantId, rows);
    assert.equal(preview[0].suggestedId, "", "a missing register folio must not auto-link");
    const candidate = preview[0].candidates.find(c => c.kind === "STF");
    assert.equal(candidate?.id, stfHoldingId);
    assert.equal(candidate?.folio, null);
    const choices = preview.map(r => ({
      fingerprint: r.fingerprint, fundId: stfHoldingId, version: candidate!.version, verified: true,
    }));
    assert.deepEqual(await confirmRedemptions(tx, tenantId, userId, rows, choices, "stf-fixture"),
      { saved: 2, duplicates: 0 });
    const [stored] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, stfHoldingId));
    const [effective] = await overlayHoldingRows(tx, tenantId, "equity_line", [stored]);
    assert.equal(effective.quantity, 70);
    assert.equal(effective.purchaseValue, 700);
    assert.equal(effective.currentValue, 1400);
    const trades = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.appliedHoldingId, stfHoldingId));
    assert.deepEqual(trades.map(t => t.amount), [200, 400]);
    assert.ok(trades.every(t => t.portfolioType === "SHORT_TERM_FUNDS" && t.action === "SELL" && t.signedCashAmount === t.amount));
    assert.deepEqual(await confirmRedemptions(tx, tenantId, userId, rows, choices, "stf-fixture"),
      { saved: 0, duplicates: 2 });
    const exitedRows = parseRedemptions(sectioned([stfRow(70)]))!;
    const [exitReview] = await redemptionPreview(tx, tenantId, exitedRows);
    const exitCandidate = exitReview.candidates.find(c => c.id === stfHoldingId)!;
    assert.deepEqual(await confirmRedemptions(tx, tenantId, userId, exitedRows, [{
      fingerprint: exitReview.fingerprint, fundId: stfHoldingId, version: exitCandidate.version, verified: true,
    }], "stf-exit"), { saved: 1, duplicates: 0 });
    const [exitedSource] = await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, stfHoldingId));
    assert.equal(exitedSource.quantity, 0);
    assert.equal(exitedSource.currentValue, 0);
    assert.equal(exitedSource.purchaseValue, 0);
    assert.equal((await tx.select().from(tradeTransactions).where(eq(tradeTransactions.appliedHoldingId, stfHoldingId))).length, 3,
      "the source row and permanent sale history survive a full exit");
  });
});
test("corrected Short Term Fund goes through HTTP review, confirmation and safe retry", async () => {
  const [holding] = await withTenantDbContext(userId, tenantId, async tx => {
    const [created] = await tx.insert(equityLineHoldings).values({
      tenantId, userId, bucket: "STF", name: "Example Liquid Fund(G)-Direct", entityName: "TEST OWNER",
      quantity: 100, purchaseValue: 1000, currentValue: 2000, avgCost: 10, marketPrice: 20,
      rawRowJson: { entityId, asOfDate: "2026-09-01" },
    }).returning();
    await tx.insert(holdingCorrections).values({
      tenantId, actorUserId: userId, holdingFamily: "equity_line", holdingId: created.id,
      correctionMode: "DIRECT", version: 1, beforeValues: created,
      afterValues: { updatedAt: created.updatedAt.toISOString() },
      reason: "A stored correction contains a JSON date string.",
    });
    return [created];
  });
  const row = stfRow(10);
  row[3] = "Example Liquid Fund - Direct Plan Growth Plan - Growth Option ( INF789F1AUT6)";
  row[10] = "17-Sep-2026";
  const bytes = sectioned([row]);
  const form = (file: Buffer, selections?: unknown) => {
    const data = new FormData();
    data.append("file", new Blob([new Uint8Array(file)]), "example-redemptions.xlsx");
    if (selections) data.append("selections", JSON.stringify(selections));
    return data;
  };
  const reviewed = await fetch(`${base}/api/fund-redemptions/preview`,
    { method: "POST", body: form(bytes) });
  assert.equal(reviewed.status, 200, JSON.stringify(await reviewed.clone().json()));
  const { rows } = await reviewed.json();
  assert.equal(rows.length, 1);
  const candidate = rows[0].candidates.find((c: any) => c.id === holding.id);
  assert.equal(candidate?.kind, "STF");
  assert.equal(rows[0].suggestedId, "", "a missing folio needs a human selection");
  assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, holding.id)))[0].quantity, 100);
  const selections = [{ fingerprint: rows[0].fingerprint, fundId: holding.id, version: candidate.version, verified: true }];
  const changedRow = [...row]; changedRow[12] = 201;
  const changed = await fetch(`${base}/api/fund-redemptions/confirm`,
    { method: "POST", body: form(sectioned([changedRow]), selections) });
  assert.equal(changed.status, 400, "changed evidence must not reuse an old review");
  assert.equal((await db.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, holding.id)))[0].quantity, 100);
  for (const expected of [1, 0]) {
    const confirmed = await fetch(`${base}/api/fund-redemptions/confirm`,
      { method: "POST", body: form(bytes, selections) });
    assert.equal(confirmed.status, 200, JSON.stringify(await confirmed.clone().json()));
    assert.equal((await confirmed.json()).saved, expected);
  }
  const [effective] = await withTenantDbContext(userId, tenantId, async tx => overlayHoldingRows(tx, tenantId,
    "equity_line", await tx.select().from(equityLineHoldings).where(eq(equityLineHoldings.id, holding.id))));
  assert.equal(effective.quantity, 90);
  assert.equal(effective.currentValue, 1800);
  assert.equal((await withTenantDbContext(userId, tenantId, tx =>
    tx.select().from(tradeTransactions).where(eq(tradeTransactions.appliedHoldingId, holding.id)))).length, 1);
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
  const trades = await withTenantDbContext(userId, tenantId, tx => tx.select().from(tradeTransactions).where(eq(tradeTransactions.portfolioType, "DEBT_FUND")));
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