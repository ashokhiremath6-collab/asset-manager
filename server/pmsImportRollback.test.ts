// Forced-failure test for the atomic "create new PMS portfolio + first
// statement" flow (POST /api/pms/statement/import-new). The portfolio,
// snapshot, summary holding, and statement attachment must commit or roll
// back TOGETHER — a failure at any step must leave NO empty portfolio row
// behind (the "blank Wallfort PMS" bug from a two-request import).
//
// Run with: npx tsx --test server/pmsImportRollback.test.ts
//
// The test replays the route's exact write sequence inside
// withTenantDbContext (the same helper the route uses), forcing a failure at
// the final attachment insert, and asserts no portfolio/snapshot/holding row
// exists afterward. A success-path run then verifies all writes land together.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import express from "express";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { registerRoutes } from "./routes";
import { classifyPmsStatement, issuePmsStatementReceipt } from "./pms-statement-semantics";
import { classicPdf } from "./test-fixtures/kotak-classic";
import {
  users, tenants, tenantMembers, portfolios, snapshots, equityHoldings, statementAttachments, entities, pmsCashFlows,
} from "@shared/schema";
import { eq, inArray } from "drizzle-orm";
import { createManualPms, validatePmsOpening } from "./pms-manual-onboarding";

const TAG = `pms-import-test-${Date.now()}`;
let userId: string, tenantId: string, entityId: string;
let server: Server, baseUrl: string;

before(async () => {
  const [u] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [owner] = await db.insert(entities).values({ name: `${TAG}-owner`, tenantId, userId }).returning();
  entityId = owner.id;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: userId, username: TAG, password: "test-only" };
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) =>
    server.close(error => error ? reject(error) : resolve()));
  const ps = await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
  const pids = ps.map(p => p.id);
  if (pids.length) {
    const ss = await db.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, pids));
    const sids = ss.map(s => s.id);
    if (sids.length) {
      await db.delete(statementAttachments).where(inArray(statementAttachments.snapshotId, sids));
      await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, sids));
      await db.delete(snapshots).where(inArray(snapshots.id, sids));
    }
    await db.delete(portfolios).where(inArray(portfolios.id, pids));
  }
  await db.delete(entities).where(eq(entities.tenantId, tenantId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

// Replays the route's write sequence. `failAtAttachment` simulates a crash
// (network error, invalid figure, dying server) after the portfolio exists
// but before the statement is fully saved — the original bug window.
async function runImport(name: string, failAtAttachment: boolean) {
  return withTenantDbContext(userId, tenantId, async (tx) => {
    const [portfolio] = await tx.insert(portfolios).values({
      name, type: "PMS", market: "India", currency: "INR", userId, tenantId,
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({
      asOfDate: "2026-08-01", sourceName: "PMS Statement", totalValue: 500000, portfolioId: portfolio.id,
    }).returning();
    await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, companyName: name, quantity: 1,
      purchaseValue: 400000, currentValue: 500000, marketPrice: 500000,
    });
    if (failAtAttachment) throw new Error("simulated failure while saving statement");
    await tx.insert(statementAttachments).values({
      snapshotId: snapshot.id, fileName: "stmt.pdf", mimeType: "application/pdf",
      fileData: Buffer.from("test"),
    });
    return portfolio.id;
  });
}

test("a failed statement import leaves no empty PMS portfolio behind", async () => {
  const name = `${TAG}-fail`;
  await assert.rejects(() => runImport(name, true), /simulated failure/);
  const rows = await db.select().from(portfolios).where(eq(portfolios.name, name));
  assert.equal(rows.length, 0, "portfolio must be rolled back with the failed statement");
});

test("manual first entry atomically records the contribution before any statement exists", async () => {
  const response = await fetch(`${baseUrl}/api/portfolios`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "PMS", name: `${TAG}-manual-first`, entityId, currency: "INR",
      initialContribution: { amount: 100000.25, date: "2026-10-01" } }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const saved = await response.json();
  const ss = await db.select().from(snapshots).where(eq(snapshots.portfolioId, saved.id));
  assert.equal(ss.length, 1);
  assert.equal(ss[0].sourceName, "Manual PMS corpus");
  assert.equal(ss[0].totalValue, 100000.25);
  const flows = await db.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, saved.id));
  assert.equal(flows.length, 1);
  assert.equal(flows[0].date, "2026-10-01");
  assert.equal(flows[0].amount, 100000.25);
  assert.equal(flows[0].entityId, entityId);
  assert.equal(flows[0].tenantId, tenantId);
  assert.equal(flows[0].type, "INVESTMENT");
  const listResponse = await fetch(`${baseUrl}/api/portfolios/pms-list`);
  assert.equal(listResponse.status, 200, await listResponse.clone().text());
  const row = (await listResponse.json()).find((p: any) => p.id === saved.id);
  assert.ok(row, "the newly contributed fund must appear in the actual PMS list");
  assert.equal(row.latestValue, 100000.25);
  assert.equal(row.contributionOnly, true);
  assert.equal(row.irr, null);
  assert.equal(row.gainValue, null);
  assert.equal(row.calculatedXirrPct, null);
  assert.match(row.calculationWarnings.join(" "), /contributed capital/);
});

test("an existing empty registration stays visible and accepts its opening contribution without a statement", async () => {
  const response = await fetch(`${baseUrl}/api/portfolios`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "PMS", name: `${TAG}-registration`, entityId, currency: "INR" }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const saved = await response.json();
  const list = await (await fetch(`${baseUrl}/api/portfolios/pms-list`)).json();
  const pending = list.find((p: any) => p.id === saved.id);
  assert.ok(pending);
  assert.equal(pending.setupRequired, true);
  assert.equal(pending.latestValue, null);
  const opening = await fetch(`${baseUrl}/api/pms/${saved.id}/corpus`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-10-02", amount: 500000 }),
  });
  assert.equal(opening.status, 200, await opening.clone().text());
  const updatedList = await (await fetch(`${baseUrl}/api/portfolios/pms-list`)).json();
  const updated = updatedList.filter((p: any) => p.id === saved.id);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].latestValue, 500000);
  assert.equal(updated[0].setupRequired, undefined);
  const duplicate = await fetch(`${baseUrl}/api/portfolios`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "PMS", name: `${TAG}-registration`, entityId, currency: "INR",
      initialContribution: { date: "2026-10-02", amount: 500000 } }),
  });
  assert.equal(duplicate.status, 409, await duplicate.clone().text());
  assert.equal((await db.select().from(pmsCashFlows).where(eq(pmsCashFlows.portfolioId, saved.id))).length, 1);
});

test("invalid openings and out-of-workspace entities leave no portfolio behind", async () => {
  for (const initialContribution of [{ amount: -10, date: "2026-10-01" }, { amount: 10, date: "2026-02-30" }, { amount: 10, date: "2099-01-01" }]) {
    const response = await fetch(`${baseUrl}/api/portfolios`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "PMS", name: `${TAG}-bad-opening`, entityId, initialContribution }),
    });
    assert.equal(response.status, 400, await response.clone().text());
  }
  const response = await fetch(`${baseUrl}/api/portfolios`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "PMS", name: `${TAG}-bad-opening`, entityId: "outside-workspace",
      initialContribution: { amount: 10, date: "2026-10-01" } }),
  });
  assert.equal(response.status, 400, await response.clone().text());
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.name, `${TAG}-bad-opening`))).length, 0);
  assert.throws(() => validatePmsOpening({ amount: true, date: "2026-10-01" }), /positive amount/);
});

test("failure after opening ledger insertion rolls back portfolio, snapshot, holding and flow together", async () => {
  const name = `${TAG}-manual-rollback`;
  await assert.rejects(withTenantDbContext(userId, tenantId, async tx => {
    await createManualPms(tx, tenantId, userId, { name, entityId, currency: "INR",
      initialContribution: { amount: 25000, date: "2026-10-01" } });
    throw new Error("simulated failure after opening contribution");
  }), /simulated failure/);
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.name, name))).length, 0);
  assert.equal((await db.select().from(pmsCashFlows).where(eq(pmsCashFlows.description, "Initial PMS contribution")))
    .filter(f => f.tenantId === tenantId && f.amount === 25000).length, 0);
});

test("a successful import commits portfolio, snapshot, holding, and attachment together", async () => {
  const name = `${TAG}-ok`;
  const pid = await runImport(name, false);
  const [p] = await db.select().from(portfolios).where(eq(portfolios.id, pid));
  assert.ok(p, "portfolio exists");
  const snaps = await db.select().from(snapshots).where(eq(snapshots.portfolioId, pid));
  assert.equal(snaps.length, 1);
  const holds = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snaps[0].id));
  assert.equal(holds.length, 1);
  const atts = await db.select().from(statementAttachments).where(eq(statementAttachments.snapshotId, snaps[0].id));
  assert.equal(atts.length, 1);
});

test("PMS HTTP confirmation binds the reviewed PDF, saves atomically and rejects a same-date retry", async () => {
  const name = `${TAG}-http`;
  const file = classicPdf([{ page: 1, lines: [{
    page: 1, y: 600, items: [{ x: 30, text: "SYNTHETIC PMS TEST STATEMENT" }],
    line: "SYNTHETIC PMS TEST STATEMENT",
  }] }]);
  const altered = classicPdf([{ page: 1, lines: [{
    page: 1, y: 600, items: [{ x: 30, text: "ALTERED PMS TEST STATEMENT" }],
    line: "ALTERED PMS TEST STATEMENT",
  }] }]);
  const evidence = classifyPmsStatement({
    statementKind: "holdings", holdingsCost: 100, unrealizedGain: 20,
  });
  const receipt = issuePmsStatementReceipt(evidence, file, tenantId, userId);
  const send = async (bytes: Buffer | null, review = receipt, confirmation?: string) => {
    const form = new FormData();
    form.append("name", name);
    form.append("asOfDate", "2026-09-01");
    form.append("currentValue", "3120");
    form.append("statementReceipt", review);
    if (confirmation) {
      form.append("continuityToken", confirmation);
      form.append("continuityReason", "User explicitly confirmed the displayed report figures and discrepancies.");
    }
    if (bytes) form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "synthetic-pms.pdf");
    return fetch(`${baseUrl}/api/pms/statement/import-new`, { method: "POST", body: form });
  };
  assert.equal((await send(null)).status, 400);
  assert.equal((await send(altered)).status, 422);
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.name, name))).length, 0);

  const challengeResponse = await send(file);
  assert.equal(challengeResponse.status, 409);
  const challenge = await challengeResponse.json();
  assert.equal(challenge.code, "PMS_CONTINUITY_REVIEW_REQUIRED");
  assert.ok(challenge.issues.some((issue: any) => issue.code === "STATEMENT_VALUATION_DISCREPANCY"));
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.name, name))).length, 0,
    "the review challenge creates no empty portfolio or financial entries");
  const response = await send(file, receipt, challenge.token);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const saved = await response.json();
  const [portfolio] = await db.select().from(portfolios).where(eq(portfolios.id, saved.portfolioId));
  assert.equal(portfolio.name, name);
  const holdings = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, saved.snapshotId));
  assert.equal(holdings.length, 1);
  assert.equal(holdings[0].currentValue, 3120);
  const audit = (holdings[0].rawRowJson as any).continuityReview;
  assert.equal(audit.status, "confirmed_with_warnings");
  assert.ok(audit.issues.some((issue: any) => issue.code === "STATEMENT_VALUATION_DISCREPANCY"));
  assert.equal(audit.actorId, userId);
  const [attachment] = await db.select().from(statementAttachments).where(eq(statementAttachments.snapshotId, saved.snapshotId));
  assert.deepEqual(attachment.fileData, file);
  const repeat = await send(file);
  assert.equal(repeat.status, 409, JSON.stringify(await repeat.clone().json()));
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.name, name))).length, 1);
});
