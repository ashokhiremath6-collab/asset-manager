// Requires the normal development test database schema.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  entities,
  equityHoldings,
  holdingCorrections,
  portfolios,
  snapshots,
  tenantMembers,
  tenants,
  tradeTransactions,
  users,
} from "@shared/schema";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { antelopusPurchases, antelopusClosingCost } from "../client/src/lib/reviewed-antelopus-history";

const TAG = `stock-history-confirm-${process.pid}-${Date.now()}`;
let server: Server | undefined;
let baseUrl = "";
let userA = "";
let viewerA = "";
let userB = "";
let tenantA = "";
let tenantB = "";
let entityA = "";
let portfolioId = "";
let snapshotId = "";
let holdingId = "";

type TestUser = "analyst" | "viewer" | "other";

async function api(
  path: string,
  options: { user?: TestUser; method?: string; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers: {
      "x-test-user": options.user || "analyst",
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const confirmationPath = () =>
  `/api/portfolios/${portfolioId}/snapshots/${snapshotId}/holdings/${holdingId}/history-reconstruction/confirm`;

function reconstruction(quantity: number, expectedActiveTransactionIds: string[], sourceId?: string) {
  return {
    inputCurrency: "USD",
    expectedActiveTransactionIds,
    transactions: [{
      ...(sourceId ? { sourceId } : {}),
      action: "BUY",
      quantity,
      price: 10,
      amount: quantity * 10,
      tradeDate: "2024-01-02",
      notes: `${TAG} reconstructed`,
    }],
  };
}

async function addQuantityCorrection(version: number, before: number, quantity: number) {
  await db.insert(holdingCorrections).values({
    tenantId: tenantA,
    holdingFamily: "equity_holding",
    holdingId,
    correctionMode: "OVERLAY",
    version,
    beforeValues: { quantity: before },
    afterValues: { quantity },
    reason: `${TAG} quantity correction ${version}`,
    actorUserId: userA,
  });
}

before(async () => {
  const createdUsers = await db.insert(users).values([
    { username: `${TAG}-analyst`, password: "test-only" },
    { username: `${TAG}-viewer`, password: "test-only" },
    { username: `${TAG}-other`, password: "test-only" },
  ]).returning();
  [userA, viewerA, userB] = createdUsers.map(row => row.id);

  const createdTenants = await db.insert(tenants).values([
    { name: `${TAG}-a`, slug: `${TAG}-a` },
    { name: `${TAG}-b`, slug: `${TAG}-b` },
  ]).returning();
  [tenantA, tenantB] = createdTenants.map(row => row.id);
  await db.insert(tenantMembers).values([
    { tenantId: tenantA, userId: userA, role: "analyst", status: "active" },
    { tenantId: tenantA, userId: viewerA, role: "viewer", status: "active" },
    { tenantId: tenantB, userId: userB, role: "owner", status: "active" },
  ]);

  const [entity] = await db.insert(entities).values({
    tenantId: tenantA,
    userId: userA,
    name: `${TAG}-owner`,
  }).returning();
  entityA = entity.id;
  const [portfolio] = await db.insert(portfolios).values({
    tenantId: tenantA,
    userId: userA,
    entityId: entityA,
    name: `${TAG}-foreign-stock`,
    type: "FOREIGN_STOCKS",
    currency: "USD",
  }).returning();
  portfolioId = portfolio.id;
  const [snapshot] = await db.insert(snapshots).values({
    portfolioId,
    asOfDate: "2025-01-31",
    totalValue: 2960,
  }).returning();
  snapshotId = snapshot.id;
  const [holding] = await db.insert(equityHoldings).values({
    snapshotId,
    entityId: entityA,
    companyName: "Raw Meta evidence",
    ticker: "RAW",
    isin: "US30303M1027",
    currency: "USD",
    quantity: 296,
    marketPrice: 10,
    currentValue: 2960,
    rawRowJson: { quantity: 296, currency: "USD" },
  }).returning();
  holdingId = holding.id;
  await db.insert(holdingCorrections).values({
    tenantId: tenantA,
    holdingFamily: "equity_holding",
    holdingId,
    correctionMode: "OVERLAY",
    version: 1,
    beforeValues: { quantity: 296, companyName: "Raw Meta evidence", ticker: "RAW" },
    afterValues: { quantity: 331, companyName: "Meta Platforms Inc", ticker: "META" },
    reason: `${TAG} reviewed statement correction`,
    actorUserId: userA,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const selected = req.header("x-test-user");
    const fixture = selected === "viewer"
      ? { id: viewerA, username: `${TAG}-viewer`, password: "test-only" }
      : selected === "other"
        ? { id: userB, username: `${TAG}-other`, password: "test-only" }
        : { id: userA, username: `${TAG}-analyst`, password: "test-only" };
    req.user = fixture;
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) =>
      server!.close(error => error ? reject(error) : resolve()));
  }
  await db.delete(tradeTransactions).where(inArray(tradeTransactions.tenantId, [tenantA, tenantB]));
  await db.delete(holdingCorrections).where(inArray(holdingCorrections.tenantId, [tenantA, tenantB]));
  if (snapshotId) await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
  if (snapshotId) await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
  if (portfolioId) await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(entities).where(inArray(entities.tenantId, [tenantA, tenantB]));
  await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, [tenantA, tenantB]));
  await db.delete(tenants).where(inArray(tenants.id, [tenantA, tenantB]));
  await db.delete(users).where(inArray(users.id, [userA, viewerA, userB]));
});

test("confirmation reconciles against the effective corrected stock position without mutating evidence", async () => {
  const holdingsResponse = await api(`/api/snapshots/${snapshotId}/holdings`);
  assert.equal(holdingsResponse.status, 200);
  const displayed = holdingsResponse.body.find((row: any) => row.id === holdingId);
  assert.equal(displayed.quantity, 331, "GET must expose the corrected quantity used by the UI");
  assert.equal(displayed.companyName, "Meta Platforms Inc");

  const confirmed331 = await api(confirmationPath(), {
    method: "POST",
    body: reconstruction(331, []),
  });
  assert.equal(confirmed331.status, 200, JSON.stringify(confirmed331.body));
  assert.equal(confirmed331.body.transactions.length, 1);
  const firstId = confirmed331.body.transactions[0].id as string;
  assert.equal(confirmed331.body.transactions[0].quantity, 331);
  assert.equal(confirmed331.body.transactions[0].name, "Meta Platforms Inc");
  assert.equal(confirmed331.body.transactions[0].ticker, "META");
  assert.equal(confirmed331.body.transactions[0].currency, "USD");
  assert.equal(confirmed331.body.transactions[0].entryMode, "HISTORY_ONLY");
  const performanceAfterConfirmation = await api(`/api/holdings/${holdingId}/performance`);
  assert.equal(performanceAfterConfirmation.status, 200);
  assert.equal(performanceAfterConfirmation.body.calculationStatus, "ok");
  assert.equal(typeof performanceAfterConfirmation.body.calculatedXirr, "number",
    "confirmed history must calculate XIRR against the effective corrected holding");

  const ledgerBeforeRawAttempt = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA));
  const correctionsBeforeRawAttempt = await db.select().from(holdingCorrections)
    .where(and(
      eq(holdingCorrections.tenantId, tenantA),
      eq(holdingCorrections.holdingId, holdingId),
    ));
  const rejectedRaw296 = await api(confirmationPath(), {
    method: "POST",
    body: reconstruction(296, [firstId], firstId),
  });
  assert.equal(rejectedRaw296.status, 409);
  assert.match(rejectedRaw296.body.message, /net transactions are 296.*current position is 331/i);
  assert.equal((await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA))).length, ledgerBeforeRawAttempt.length);
  assert.equal((await db.select().from(holdingCorrections)
    .where(eq(holdingCorrections.tenantId, tenantA))).length, correctionsBeforeRawAttempt.length);

  await addQuantityCorrection(2, 331, 332);
  const rejectedAfterLatestCorrection = await api(confirmationPath(), {
    method: "POST",
    body: reconstruction(331, [firstId], firstId),
  });
  assert.equal(rejectedAfterLatestCorrection.status, 409);
  assert.match(rejectedAfterLatestCorrection.body.message, /current position is 332/i);
  assert.equal((await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA))).length, ledgerBeforeRawAttempt.length);

  await addQuantityCorrection(3, 332, 0);
  const confirmedZero = await api(confirmationPath(), {
    method: "POST",
    body: {
      inputCurrency: "USD",
      expectedActiveTransactionIds: [firstId],
      transactions: [
        { sourceId: firstId, action: "BUY", quantity: 1, price: 10, amount: 10, tradeDate: "2024-01-02" },
        { action: "SELL", quantity: 1, price: 10, amount: 10, tradeDate: "2024-01-03" },
      ],
    },
  });
  assert.equal(confirmedZero.status, 200, JSON.stringify(confirmedZero.body));
  assert.deepEqual(confirmedZero.body.transactions.map((row: any) => row.currency), ["USD", "USD"]);
  assert.deepEqual(confirmedZero.body.transactions.map((row: any) => row.entryMode), ["HISTORY_ONLY", "HISTORY_ONLY"]);

  const ledgerAfterZero = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA));
  const reversal = ledgerAfterZero.find(row => row.reversalOfTransactionId === firstId);
  assert.ok(reversal, "confirmation appends reversal audit evidence for the old active row");
  assert.equal(reversal.entryMode, "HISTORY_ONLY");
  assert.equal(reversal.currency, "USD");
  assert.equal(reversal.quantity, 331);

  const [rawHolding] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  assert.equal(rawHolding.quantity, 296, "raw imported evidence remains immutable");
  assert.equal(rawHolding.companyName, "Raw Meta evidence");
  const correctionHistory = await db.select().from(holdingCorrections)
    .where(and(
      eq(holdingCorrections.tenantId, tenantA),
      eq(holdingCorrections.holdingId, holdingId),
    ));
  correctionHistory.sort((a, b) => a.version - b.version);
  assert.deepEqual(correctionHistory.map(row => row.version), [1, 2, 3]);
  assert.equal((correctionHistory[2].afterValues as any).quantity, 0, "zero is a meaningful overlay");

  const stale = await api(confirmationPath(), {
    method: "POST",
    body: {
      inputCurrency: "USD",
      expectedActiveTransactionIds: [firstId],
      transactions: [
        { action: "BUY", quantity: 1, price: 10, amount: 10, tradeDate: "2024-01-02" },
        { action: "SELL", quantity: 1, price: 10, amount: 10, tradeDate: "2024-01-03" },
      ],
    },
  });
  assert.equal(stale.status, 409);
  assert.match(stale.body.message, /history changed|no longer active/i);
  assert.equal((await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA))).length, ledgerAfterZero.length);
});

test("confirmation enforces analyst role and tenant ownership", async () => {
  const viewer = await api(confirmationPath(), {
    user: "viewer",
    method: "POST",
    body: reconstruction(331, []),
  });
  assert.equal(viewer.status, 403);

  const otherTenant = await api(confirmationPath(), {
    user: "other",
    method: "POST",
    body: reconstruction(331, []),
  });
  assert.equal(otherTenant.status, 404);
  const leaked = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantB));
  assert.equal(leaked.length, 0);
});

test("reviewed unlinked purchase adoption is tenant-safe, immutable, quantity-preserving and stale-safe", async () => {
  await db.update(portfolios).set({ type: "DIRECT_EQUITY" }).where(eq(portfolios.id, portfolioId));
  const [target] = await db.insert(equityHoldings).values({
    snapshotId, companyName: `${TAG} Medical Ltd`, entityId: entityA, currency: "USD",
    quantity: 25, purchaseValue: 250, purchaseDate: "2024-01-02", currentValue: 300,
  }).returning();
  const [original] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId, portfolioType: "DIRECT_EQUITY", assetType: "equity",
    entityId: entityA, name: `${TAG} Medicare`, currency: "USD", action: "BUY",
    tradeDate: "2024-01-02", quantity: 25, price: 10, amount: 250, entryMode: "HISTORY_ONLY",
  }).returning();
  const path = `/api/portfolios/${portfolioId}/snapshots/${snapshotId}/holdings/${target.id}/history-reconstruction/confirm`;
  const preview = await api("/api/trade-transactions/direct-equity-complete-history");
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const candidate = preview.body.historyRepairCandidates.find((c: any) => c.transaction.id === original.id);
  assert.ok(candidate, "the live report must expose the existing purchase for review");
  const body = { ...reconstruction(25, [], original.id), adoptTransactionId: original.id,
    confirmedExistingHistory: true, purchaseLinkReviewVersion: candidate.reviewVersion };
  assert.equal((await api(path, { method: "POST", user: "viewer", body })).status, 403);
  assert.equal((await api(path, { method: "POST", user: "other", body })).status, 404);
  assert.equal((await api(path, { method: "POST", body: { ...body, confirmedExistingHistory: false } })).status, 400);
  assert.equal((await api(path, { method: "POST", body: { ...body, purchaseLinkReviewVersion: "stale" } })).status, 409);
  assert.equal((await api(path, { method: "POST", body: { ...body, transactions: [{ ...body.transactions[0], price: 11 }] } })).status, 409);
  const result = await api(path, { method: "POST", body });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.transactions[0].appliedHoldingId, target.id);
  assert.equal(result.body.transactions[0].correctionOfTransactionId, original.id);
  const lockPath = path.replace("/history-reconstruction/confirm", "/history-lock");
  const protectedStatus = await api(lockPath);
  assert.equal(protectedStatus.status, 200, JSON.stringify(protectedStatus.body));
  assert.equal(protectedStatus.body.locked, true);
  assert.equal(protectedStatus.body.version, 1);
  assert.deepEqual(protectedStatus.body.activeTransactionIds, [result.body.transactions[0].id]);
  const ledgerCountBeforeLock = (await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantA))).length;
  const idempotentLock = await api(lockPath, { method: "POST", body: { expectedActiveTransactionIds: [] } });
  assert.equal(idempotentLock.status, 200);
  assert.equal(idempotentLock.body.version, 1);
  assert.equal((await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantA))).length, ledgerCountBeforeLock);
  assert.equal((await api(lockPath, { user: "viewer", method: "POST", body: { expectedActiveTransactionIds: [] } })).status, 403);
  const protectedEntry = result.body.transactions[0];
  const { storage } = await import("./storage");
  const { withTenantDbContext } = await import("./tenantContext");
  await assert.rejects(withTenantDbContext(userA, tenantA, tx => storage.deleteTradeTransaction(protectedEntry.id, tx)),
    /protected/i);
  await assert.rejects(withTenantDbContext(userA, tenantA, tx => storage.updateHolding(target.id, { quantity: 1 }, tx)),
    /protected/i);
  await assert.rejects(withTenantDbContext(userA, tenantA, tx => storage.deleteHolding(target.id, tx)),
    /protected/i);
  await assert.rejects(storage.deleteSnapshot(snapshotId), /protected/i);
  await assert.rejects(storage.deletePortfolio(portfolioId), /protected/i);
  assert.equal((await api(path, { method: "POST", body })).status, 409, "uncertain/replayed save cannot create another purchase");
  assert.deepEqual((await db.select().from(equityHoldings).where(eq(equityHoldings.id, target.id)))[0], target);
  assert.deepEqual((await db.select().from(tradeTransactions).where(eq(tradeTransactions.id, original.id)))[0], original);
  const priceReview = {
    inputCurrency: "USD", expectedActiveTransactionIds: [protectedEntry.id],
    confirmLockedHistoryChange: true, expectedLockVersion: 1,
    applyPurchasePriceToPosition: true, expectedPurchaseValue: 250,
    transactions: [{ sourceId: protectedEntry.id, action: "BUY", quantity: 25, price: 8, tradeDate: "2024-01-02" }],
  };
  assert.equal((await api(path, { method: "POST", body: {
    ...priceReview, confirmLockedHistoryChange: false,
  } })).status, 409, "protected purchase cost still requires explicit approval");
  assert.equal((await api(path, { method: "POST", body: {
    ...priceReview, expectedPurchaseValue: 251,
  } })).status, 409, "stale purchase cost cannot overwrite the current position");
  const repriced = await api(path, { method: "POST", body: priceReview });
  assert.equal(repriced.status, 200, JSON.stringify(repriced.body));
  const refreshed = await api(`/api/snapshots/${snapshotId}/holdings`);
  assert.equal(refreshed.status, 200);
  const corrected = refreshed.body.find((row: any) => row.id === target.id);
  assert.equal(corrected.avgCost, 8);
  assert.equal(corrected.purchaseValue, 200);
  assert.equal(corrected.quantity, 25);
  assert.equal(corrected.currentValue, 300);
  assert.equal((await api(lockPath)).body.version, 2, "the corrected purchase cost remains protected");
  assert.equal((await api(path, { method: "POST", body: priceReview })).status, 409, "a repeated save cannot apply twice");
  assert.deepEqual((await db.select().from(equityHoldings).where(eq(equityHoldings.id, target.id)))[0], target,
    "the source statement stays immutable");
});

test("Direct Stocks replaces reviewed quantity, cost and actual cash atomically and protects the replacement", async () => {
  const [book] = await db.insert(portfolios).values({
    tenantId: tenantA, userId: userA, entityId: entityA, name: `${TAG}-replacement-book`,
    type: "DIRECT_EQUITY", currency: "INR",
  }).returning();
  const portfolioId = book.id;
  const [statement] = await db.insert(snapshots).values({
    portfolioId, asOfDate: "2026-10-22", totalValue: 11716405,
  }).returning();
  const snapshotId = statement.id;
  try {
    const [target] = await db.insert(equityHoldings).values({
      snapshotId, entityId: entityA, companyName: `${TAG}-replacement`,
      currency: "INR", quantity: 11650, purchaseValue: 9575076.3,
      marketPrice: 1005.7, currentValue: 11716405, purchaseDate: "2026-07-27",
    }).returning();
    const prior = await db.insert(tradeTransactions).values([8600, 3050].map((quantity, i) => ({
      tenantId: tenantA, portfolioId, entityId: entityA, name: target.companyName,
      currency: "INR", action: "BUY", quantity, price: 821.89, amount: quantity * 821.89,
      tradeDate: `2026-07-${27 + i}`, entryMode: "HISTORY_ONLY",
      appliedHoldingId: target.id, appliedSnapshotId: snapshotId,
    }))).returning();
    const path = `/api/portfolios/${portfolioId}/snapshots/${snapshotId}/holdings/${target.id}/history-reconstruction/confirm`;
    const body = {
      inputCurrency: "INR", expectedActiveTransactionIds: prior.map(r => r.id),
      positionReview: { confirm: true, expectedQuantity: 11650, expectedPurchaseValue: target.purchaseValue,
        quantity: 8600, purchaseValue: Number(antelopusClosingCost), reason: "Reviewed three-purchase broker history; supersede duplicates" },
      transactions: antelopusPurchases.map(p => ({ action: "BUY", quantity: Number(p.quantity),
        price: Number(p.price), amount: Number(p.settlement), tradeDate: p.tradeDate })),
    };
    assert.equal((await api(path, { method: "POST", user: "viewer", body })).status, 403);
    assert.equal((await api(path, { method: "POST", user: "other", body })).status, 404);
    for (const rejected of [
      { ...body, positionReview: { ...body.positionReview, expectedQuantity: 1 } },
      { ...body, positionReview: { ...body.positionReview, confirm: false } },
      { ...body, positionReview: { ...body.positionReview, quantity: 8599 } },
    ]) assert.equal((await api(path, { method: "POST", body: rejected })).status, 409);
    assert.equal((await db.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, target.id))).length, 0);
    const result = await api(path, { method: "POST", body });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.transactions.length, 3);
    assert.deepEqual(result.body.transactions.map((r: any) => r.amount), antelopusPurchases.map(p => Number(p.settlement)),
      "use actual settlement, not rounded unit price times quantity");
    const [correction] = await db.select().from(holdingCorrections).where(eq(holdingCorrections.holdingId, target.id));
    assert.equal((correction.afterValues as any).quantity, 8600);
    assert.equal((correction.afterValues as any).purchaseValue, Number(antelopusClosingCost));
    assert.equal((correction.beforeValues as any).quantity, 11650);
    const reversals = await db.select().from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantA), inArray(tradeTransactions.reversalOfTransactionId, prior.map(r => r.id))));
    assert.equal(reversals.length, 2, "supersede old economics with audit reversals, never delete evidence");
    const lockPath = path.replace("/history-reconstruction/confirm", "/history-lock");
    const locked = await api(lockPath);
    assert.equal(locked.body.locked, true, JSON.stringify(locked.body));
    assert.deepEqual([...locked.body.activeTransactionIds].sort(), result.body.transactions.map((r: any) => r.id).sort());
    const [receipt] = await db.select().from(holdingCorrections).where(and(
      eq(holdingCorrections.holdingId, target.id), eq(holdingCorrections.holdingFamily, "stock_history_lock")));
    assert.deepEqual((receipt.afterValues as any).stockHistoryLock.transactions.map((r: any) => r.amount),
      antelopusPurchases.map(p => Number(p.settlement)),
      "exact settlement survives in the protected receipt despite REAL storage rounding");
    const reloaded = await api(`/api/trade-transactions?positionHoldingId=${target.id}`);
    assert.equal(reloaded.status, 200);
    for (const transaction of result.body.transactions) {
      assert.equal(reloaded.body.find((r: any) => r.id === transaction.id)?.amount, transaction.amount,
        "the reloaded history must display the same exact cash used by the protection receipt and XIRR");
    }
    assert.equal((await api(path, { method: "POST", body })).status, 409, "a repeated confirmation cannot duplicate the repair");
  } finally {
    const targets = await db.select({ id: equityHoldings.id }).from(equityHoldings)
      .where(eq(equityHoldings.snapshotId, snapshotId));
    if (targets.length) await db.delete(holdingCorrections)
      .where(inArray(holdingCorrections.holdingId, targets.map(r => r.id)));
    await db.delete(tradeTransactions).where(eq(tradeTransactions.portfolioId, portfolioId));
    await db.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
    await db.delete(snapshots).where(eq(snapshots.id, snapshotId));
    await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  }
});

test("dated positions and Dashboard bridge honor exact dates, owners and read-only history", async () => {
  const [datedOwner] = await db.insert(entities).values({ tenantId: tenantA, userId: userA, name: `${TAG} dated owner` }).returning();
  const [target] = await db.insert(equityHoldings).values({
    snapshotId, companyName: `${TAG} unpriced`, entityId: datedOwner.id, currency: "USD",
    quantity: 15, purchaseValue: 150, purchaseDate: "2024-01-02", currentValue: 300,
  }).returning();
  const saved = await db.insert(tradeTransactions).values([
    { tenantId: tenantA, portfolioId, portfolioType: "DIRECT_EQUITY", assetType: "equity",
      entityId: datedOwner.id, name: target.companyName, currency: "USD", action: "BUY",
      tradeDate: "2024-01-02", quantity: 25, price: 10, amount: 250, appliedHoldingId: target.id },
    { tenantId: tenantA, portfolioId, portfolioType: "DIRECT_EQUITY", assetType: "equity",
      entityId: datedOwner.id, name: target.companyName, currency: "USD", action: "SELL",
      tradeDate: "2024-06-06", quantity: 10, price: 12, amount: 120, appliedHoldingId: target.id },
  ]).returning();
  const path = `/api/direct-stocks/dated-history?from=2024-01-02&to=2024-01-02&entityIds=${datedOwner.id}`;
  const dated = await api(path);
  assert.equal(dated.status, 200, JSON.stringify(dated.body));
  assert.equal(dated.body.investments.length, 1);
  assert.equal(dated.body.investments[0].closingQuantity, 25, "later sale must not leak into January holdings");
  assert.equal(dated.body.investments[0].endValue, null, "no ticker/ISIN means no invented historical valuation");
  assert.equal((await api(path, { user: "other" })).status, 400);
  assert.equal((await api("/api/direct-stocks/dated-history?from=invalid&to=2024-01-02")).status, 400);
  assert.equal((await api("/api/direct-stocks/dated-history?from=2999-01-01&to=2999-01-02")).status, 400);
  const bridge = await api(`/api/dashboard/bridge?startDate=2024-01-02&endDate=2024-06-06&entityIds=${datedOwner.id}`);
  assert.equal(bridge.status, 200, JSON.stringify(bridge.body));
  assert.equal(bridge.body.openingDate, "2024-01-02", "From is an actual closing boundary, not the previous day");
  const stocks = bridge.body.assetClasses.find((r: any) => r.assetClass === "Direct Equity");
  assert.equal(stocks.details[0].openingQuantity, 25); assert.equal(stocks.details[0].closingQuantity, 15);
  assert.equal(stocks.details[0].purchases, 0, "opening-day purchase is already inside opening shares");
  assert.equal(stocks.details[0].sales, 120);
  assert.equal(stocks.complete, false);
  assert.deepEqual((await db.select().from(equityHoldings).where(eq(equityHoldings.id, target.id)))[0], target);
  assert.deepEqual(await db.select().from(tradeTransactions).where(inArray(tradeTransactions.id, saved.map(r => r.id))).orderBy(tradeTransactions.tradeDate), saved);
});