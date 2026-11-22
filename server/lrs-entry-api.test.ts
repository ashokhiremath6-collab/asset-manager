import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  bankCashBalances,
  entities,
  equityHoldings,
  familyGroupMembers,
  familyGroups,
  lrsAdvisors,
  lrsEntryMetadata,
  lrsRecordHistoryEvents,
  portfolios,
  snapshots,
  tenantMembers,
  tenants,
  tradeTransactions,
  users,
} from "@shared/schema";
import { LRS_INVESTMENT_TYPES } from "@shared/lrs-entry";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { calculateAuthoritativeLrsHeadline } from "./lrs-headline";
import { advanceWorkspaceRevision } from "./workspace-updates";

const TAG = `lrs-api-${process.pid}-${Date.now()}`;
let userA = "";
let userB = "";
let tenantA = "";
let tenantB = "";
let ownerA = "";
let ownerB = "";
let familyGroupA = "";
let server: Server | undefined;
let baseUrl = "";

async function request(
  path: string,
  options: { user?: "a" | "b"; method?: string; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers: {
      "x-test-user": options.user || "a",
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function entryBody(
  investmentType: typeof LRS_INVESTMENT_TYPES[number],
  entityId: string,
  name: string,
  currentValue: number,
  advisorId: string | null = null,
) {
  return {
    name,
    investmentType,
    advisorId,
    entityId,
    currency: "USD",
    purchaseDate: "2024-01-02",
    valuationDate: "2025-01-02",
    quantity: 10,
    avgCost: 50,
    marketPrice: currentValue / 10,
    purchaseValue: 500,
    currentValue,
    couponRate: investmentType.startsWith("ELN") ? 4.25 : null,
    maturityDate: investmentType.startsWith("ELN") ? "2027-01-02" : null,
    isin: null,
    notes: `${TAG} fixture`,
  };
}

before(async () => {
  const [a, b] = await db.insert(users).values([
    { username: `${TAG}-a`, password: "test-only" },
    { username: `${TAG}-b`, password: "test-only" },
  ]).returning();
  userA = a.id;
  userB = b.id;
  const [ta, tb] = await db.insert(tenants).values([
    { name: `${TAG}-a`, slug: `${TAG}-a` },
    { name: `${TAG}-b`, slug: `${TAG}-b` },
  ]).returning();
  tenantA = ta.id;
  tenantB = tb.id;
  await db.insert(tenantMembers).values([
    { tenantId: tenantA, userId: userA, role: "owner", status: "active" },
    { tenantId: tenantB, userId: userB, role: "owner", status: "active" },
  ]);
  const [ea, eb] = await db.insert(entities).values([
    { name: `${TAG}-owner-a`, userId: userA, tenantId: tenantA },
    { name: `${TAG}-owner-b`, userId: userB, tenantId: tenantB },
  ]).returning();
  ownerA = ea.id;
  ownerB = eb.id;
  const [group] = await db.insert(familyGroups).values({
    tenantId: tenantA,
    name: `${TAG}-family`,
  }).returning();
  familyGroupA = group.id;
  await db.insert(familyGroupMembers).values({
    tenantId: tenantA,
    groupId: familyGroupA,
    entityName: ea.name,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const fixture = req.header("x-test-user") === "b"
      ? { id: userB, username: `${TAG}-b`, password: "test-only" }
      : { id: userA, username: `${TAG}-a`, password: "test-only" };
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
      server!.close((error) => error ? reject(error) : resolve()));
  }
  for (const tenantId of [tenantA, tenantB].filter(Boolean)) {
    const ownedPortfolios = await db.select({ id: portfolios.id }).from(portfolios)
      .where(eq(portfolios.tenantId, tenantId));
    const portfolioIds = ownedPortfolios.map((row) => row.id);
    const ownedSnapshots = portfolioIds.length
      ? await db.select({ id: snapshots.id }).from(snapshots)
          .where(inArray(snapshots.portfolioId, portfolioIds))
      : [];
    const snapshotIds = ownedSnapshots.map((row) => row.id);
    await db.delete(lrsRecordHistoryEvents).where(eq(lrsRecordHistoryEvents.tenantId, tenantId));
    await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    await db.delete(lrsEntryMetadata).where(eq(lrsEntryMetadata.tenantId, tenantId));
    await db.delete(lrsAdvisors).where(eq(lrsAdvisors.tenantId, tenantId));
    if (snapshotIds.length) {
      await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
      await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
    }
    if (portfolioIds.length) await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
    await db.delete(familyGroupMembers).where(eq(familyGroupMembers.tenantId, tenantId));
    await db.delete(familyGroups).where(eq(familyGroups.tenantId, tenantId));
    await db.delete(entities).where(eq(entities.tenantId, tenantId));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
    await db.delete(tenants).where(eq(tenants.id, tenantId));
  }
  for (const userId of [userA, userB].filter(Boolean)) {
    await db.delete(users).where(eq(users.id, userId));
  }
});

test("LRS current-value removal retires one manual ELN and preserves the statement position and history", async (t) => {
  const created = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("ELN", ownerA, `${TAG}-duplicate-manual-ELN`, 89050),
      quantity: 1, purchaseValue: 100000, purchaseDate: "2025-11-13",
      valuationDate: "2026-09-03",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const manualId = created.body.id;
  const [statementPortfolio] = await db.insert(portfolios).values({
    name: `${TAG}-statement-ELN`, type: "FOREIGN_STOCKS",
    tenantId: tenantA, entityId: ownerA, userId: userA, currency: "USD",
  }).returning();
  const [statement] = await db.insert(snapshots).values({
    portfolioId: statementPortfolio.id, asOfDate: "2026-09-30",
    totalValue: 77350, evidenceKind: "DBS_RECONCILED",
  }).returning();
  const [confirmed] = await db.insert(equityHoldings).values({
    snapshotId: statement.id, entityId: ownerA,
    companyName: `${TAG}-confirmed-ELN`, currency: "USD",
    accountId: "TEST-CUSTODY-ACCOUNT", quantity: 100000,
    purchaseValue: 100000, currentValue: 77350,
    rawRowJson: { sourceKind: "dbs-investment-statement", statementClassification: "Equity" },
  }).returning();
  const sourceBefore = await db.select().from(equityHoldings)
    .where(inArray(equityHoldings.id, [manualId, confirmed.id]));
  const fixtureIds = [manualId, confirmed.id];
  const fixtureSnapshots = await db.select().from(snapshots)
    .where(inArray(snapshots.id, sourceBefore.map(row => row.snapshotId)));
  t.after(async () => {
    await db.delete(lrsRecordHistoryEvents).where(inArray(lrsRecordHistoryEvents.holdingId, fixtureIds));
    await db.delete(tradeTransactions).where(inArray(tradeTransactions.appliedHoldingId, fixtureIds));
    await db.delete(lrsEntryMetadata).where(inArray(lrsEntryMetadata.holdingId, fixtureIds));
    await db.delete(equityHoldings).where(inArray(equityHoldings.id, fixtureIds));
    await db.delete(snapshots).where(inArray(snapshots.id, fixtureSnapshots.map(row => row.id)));
    await db.delete(portfolios).where(inArray(portfolios.id, fixtureSnapshots.map(row => row.portfolioId!)));
  });
  const historyBefore = await request(`/api/lrs/entries/${manualId}/history`);
  assert.equal(historyBefore.status, 200);
  const holdingsBefore = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdingsBefore.status, 200);
  assert.ok(holdingsBefore.body.some((row: any) => row.id === manualId));
  assert.ok(holdingsBefore.body.some((row: any) => row.id === confirmed.id));
  const path = `/api/lrs/entries/${manualId}/remove-current`;
  assert.equal((await request(path, { user: "b", method: "POST", body: {} })).status, 404);
  // A viewer in the correct workspace still cannot remove a position.
  await db.update(tenantMembers).set({ role: "viewer" })
    .where(eq(tenantMembers.userId, userA));
  try {
    assert.equal((await request(path, { method: "POST", body: {} })).status, 403);
  } finally {
    await db.update(tenantMembers).set({ role: "owner" })
      .where(eq(tenantMembers.userId, userA));
  }
  const result = await request(path, { method: "POST", body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.id, manualId);
  assert.equal(result.body.historyPreserved, true);
  assert.equal(result.body.alreadyRemoved, false);
  const [receipt] = await db.select().from(lrsEntryMetadata)
    .where(eq(lrsEntryMetadata.holdingId, manualId));
  assert.ok(receipt.deletedAt);
  assert.equal((receipt.deletionSnapshot as any).holding.currentValue, 89050);
  const repeated = await request(path, { method: "POST", body: {} });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.alreadyRemoved, true);
  assert.equal(repeated.body.removedAt, result.body.removedAt);
  assert.deepEqual(await db.select().from(lrsEntryMetadata)
    .where(eq(lrsEntryMetadata.holdingId, manualId)), [receipt]);
  assert.deepEqual(await db.select().from(equityHoldings)
    .where(inArray(equityHoldings.id, [manualId, confirmed.id])), sourceBefore);
  assert.deepEqual((await request(`/api/lrs/entries/${manualId}/history`)).body.transactions,
    historyBefore.body.transactions);
  const holdingsAfter = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdingsAfter.status, 200);
  assert.ok(!holdingsAfter.body.some((row: any) => row.id === manualId));
  assert.ok(holdingsAfter.body.some((row: any) => row.id === confirmed.id && row.currentValue === 77350));
  const [retainedStatement] = await db.select().from(snapshots)
    .where(eq(snapshots.id, statement.id));
  assert.deepEqual(retainedStatement, statement);
});

test("LRS advisor and entry APIs preserve history and enforce tenant ownership", async () => {
  const createdAdvisor = await request("/api/lrs/advisors", {
    method: "POST",
    body: { name: "  Fixture   Advisor  " },
  });
  assert.equal(createdAdvisor.status, 201);
  const advisorA = createdAdvisor.body.id as string;
  assert.equal(createdAdvisor.body.name, "Fixture Advisor");

  const renamed = await request(`/api/lrs/advisors/${advisorA}`, {
    method: "PATCH",
    body: { name: "Renamed Fixture Advisor" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, "Renamed Fixture Advisor");
  const advisorList = await request("/api/lrs/advisors");
  assert.equal(advisorList.status, 200);
  assert.deepEqual(advisorList.body, [{ id: advisorA, name: "Renamed Fixture Advisor" }]);

  const advisorBResult = await request("/api/lrs/advisors", {
    user: "b",
    method: "POST",
    body: { name: "Other Tenant Advisor" },
  });
  assert.equal(advisorBResult.status, 201);
  const advisorB = advisorBResult.body.id as string;

  const foreignAdvisor = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("BANK CASH", ownerA, `${TAG}-bad-advisor`, 1, advisorB),
  });
  assert.equal(foreignAdvisor.status, 400);
  assert.match(foreignAdvisor.body.message, /advisor does not belong/i);
  const foreignOwner = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("BANK CASH", ownerB, `${TAG}-bad-owner`, 1),
  });
  assert.equal(foreignOwner.status, 400);
  assert.match(foreignOwner.body.message, /owner does not belong/i);

  const holdingIds: string[] = [];
  const fixtureInvestmentTypes = [
    "ORDINARY SHARES",
    ...LRS_INVESTMENT_TYPES.filter((type) => type !== "ORDINARY SHARES"),
  ] as typeof LRS_INVESTMENT_TYPES;
  for (const [index, investmentType] of fixtureInvestmentTypes.entries()) {
    const created = await request("/api/lrs/entries", {
      method: "POST",
      body: entryBody(
        investmentType,
        ownerA,
        `${TAG}-${investmentType}`,
        1001 + index,
        index === 0 ? advisorA : null,
      ),
    });
    assert.equal(created.status, 201, `create ${investmentType}`);
    assert.ok(created.body.id);
    holdingIds.push(created.body.id);
  }
  const tenantBEntry = await request("/api/lrs/entries", {
    user: "b",
    method: "POST",
    body: entryBody("BANK CASH", ownerB, `${TAG}-tenant-b-secret`, 987654, advisorB),
  });
  assert.equal(tenantBEntry.status, 201);

  const sourceHoldingBefore = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.id, holdingIds[0]));
  const sourceSnapshotBefore = await db.select().from(snapshots)
    .where(eq(snapshots.id, sourceHoldingBefore[0].snapshotId));
  const manualHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`, {
    method: "POST",
    body: {
      action: "BUY", tradeDate: "2024-04-05", quantity: 2, price: 12.5,
      fees: 1.25, currency: "usd", notes: "record only",
    },
  });
  assert.equal(manualHistory.status, 201);
  assert.equal(manualHistory.body.transaction.amount, 26.25);
  assert.match(manualHistory.body.message, /history only/i);
  const completeManualBuyHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`, {
    method: "POST",
    body: {
      action: "BUY", tradeDate: "2024-04-05", quantity: 8, price: 12.5,
      fees: 0, currency: "USD", notes: "remaining opening units",
    },
  });
  assert.equal(completeManualBuyHistory.status, 201);
  assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingIds[0])), sourceHoldingBefore);
  assert.deepEqual(await db.select().from(snapshots).where(eq(snapshots.id, sourceHoldingBefore[0].snapshotId)), sourceSnapshotBefore);

  const dividendHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`, {
    method: "POST",
    body: {
      action: "DIVIDEND", tradeDate: "2024-04-06", currency: "usd",
      grossAmount: 0.30, taxWithheld: 0.10, notes: "record-only dividend",
    },
  });
  assert.equal(dividendHistory.status, 201);
  assert.equal(dividendHistory.body.transaction.action, "DIVIDEND");
  assert.equal(dividendHistory.body.transaction.quantity, null);
  assert.equal(dividendHistory.body.transaction.price, null);
  assert.equal(dividendHistory.body.transaction.fees, 0);
  assert.equal(dividendHistory.body.transaction.grossAmount, 0.30);
  assert.equal(dividendHistory.body.transaction.taxWithheld, 0.10);
  assert.equal(dividendHistory.body.transaction.netAmount, 0.20);
  assert.equal(dividendHistory.body.transaction.amount, dividendHistory.body.transaction.netAmount);
  const historyAfterDividendCreate = await request(`/api/lrs/entries/${holdingIds[0]}/history`);
  const performanceAfterDividendCreate = await request(`/api/holdings/${holdingIds[0]}/performance`);
  assert.equal(historyAfterDividendCreate.status, 200);
  assert.equal(historyAfterDividendCreate.body.xirr.status, "calculated");
  assert.equal(performanceAfterDividendCreate.status, 200);
  assert.equal(performanceAfterDividendCreate.body.calculationStatus, "ok");
  assert.equal(
    performanceAfterDividendCreate.body.calculatedXirr,
    historyAfterDividendCreate.body.xirr.value,
    "history and holding performance endpoints use the same persisted effective register",
  );
  const tradeLedgerAfterDividend = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantA));
  const bankBalancesAfterDividend = await db.select().from(bankCashBalances)
    .where(eq(bankCashBalances.tenantId, tenantA));
  assert.equal(tradeLedgerAfterDividend.length, 0, "record-only dividends do not create ledger trades");
  assert.equal(bankBalancesAfterDividend.length, 0, "record-only dividends do not create bank balances");
  const tamperedDividendAmount = await request(`/api/lrs/entries/${holdingIds[0]}/history`, {
    method: "POST",
    body: {
      action: "DIVIDEND", tradeDate: "2024-04-06", currency: "USD",
      grossAmount: 100, taxWithheld: 15, amount: 100,
    },
  });
  assert.equal(tamperedDividendAmount.status, 400);
  assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingIds[0])), sourceHoldingBefore);
  assert.deepEqual(await db.select().from(snapshots).where(eq(snapshots.id, sourceHoldingBefore[0].snapshotId)), sourceSnapshotBefore);

  const fractionalDividendEdit = await request(`/api/lrs/entries/${holdingIds[0]}/history/${dividendHistory.body.transaction.id}`, {
    method: "PATCH",
    body: {
      action: "DIVIDEND", tradeDate: "2024-04-07", currency: "USD",
      grossAmount: 250.50, taxWithheld: 25.25, version: 1,
    },
  });
  assert.equal(fractionalDividendEdit.status, 200);
  assert.equal(fractionalDividendEdit.body.transaction.netAmount, 225.25);
  assert.equal(fractionalDividendEdit.body.transaction.amount, 225.25);
  const historyAfterDividendEdit = await request(`/api/lrs/entries/${holdingIds[0]}/history`);
  const performanceAfterDividendEdit = await request(`/api/holdings/${holdingIds[0]}/performance`);
  assert.equal(historyAfterDividendEdit.body.xirr.status, "calculated");
  assert.equal(performanceAfterDividendEdit.body.calculationStatus, "ok");
  assert.equal(performanceAfterDividendEdit.body.calculatedXirr, historyAfterDividendEdit.body.xirr.value);
  assert.notEqual(
    historyAfterDividendEdit.body.xirr.value,
    historyAfterDividendCreate.body.xirr.value,
    "editing the persisted net dividend changes endpoint XIRR",
  );
  const dividendToBuy = await request(`/api/lrs/entries/${holdingIds[0]}/history/${dividendHistory.body.transaction.id}`, {
    method: "PATCH",
    body: {
      action: "BUY", tradeDate: "2024-04-07", quantity: 2, price: 20,
      fees: 1, currency: "USD", version: 2,
    },
  });
  assert.equal(dividendToBuy.status, 200);
  assert.equal(dividendToBuy.body.transaction.action, "BUY");
  assert.equal(dividendToBuy.body.transaction.grossAmount, null);
  assert.equal(dividendToBuy.body.transaction.taxWithheld, null);
  assert.equal(dividendToBuy.body.transaction.netAmount, null);
  const buyToDividend = await request(`/api/lrs/entries/${holdingIds[0]}/history/${dividendHistory.body.transaction.id}`, {
    method: "PATCH",
    body: {
      action: "DIVIDEND", tradeDate: "2024-04-08", currency: "USD",
      grossAmount: 50, taxWithheld: 50, version: 3,
    },
  });
  assert.equal(buyToDividend.status, 200);
  assert.equal(buyToDividend.body.transaction.amount, 0, "a fully withheld dividend has zero net amount");
  const deletedDividend = await request(
    `/api/lrs/entries/${holdingIds[0]}/history/${dividendHistory.body.transaction.id}`,
    { method: "DELETE", body: { version: 4 } },
  );
  assert.equal(deletedDividend.status, 204);
  const historyAfterDividendDelete = await request(`/api/lrs/entries/${holdingIds[0]}/history`);
  const performanceAfterDividendDelete = await request(`/api/holdings/${holdingIds[0]}/performance`);
  assert.equal(historyAfterDividendDelete.body.xirr.status, "calculated");
  assert.equal(performanceAfterDividendDelete.body.calculationStatus, "ok");
  assert.equal(performanceAfterDividendDelete.body.calculatedXirr, historyAfterDividendDelete.body.xirr.value);
  assert.notEqual(
    historyAfterDividendDelete.body.xirr.value,
    historyAfterDividendEdit.body.xirr.value,
    "deleting the effective dividend revision removes it from endpoint XIRR",
  );
  assert.deepEqual(await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingIds[0])), sourceHoldingBefore);
  assert.deepEqual(await db.select().from(snapshots).where(eq(snapshots.id, sourceHoldingBefore[0].snapshotId)), sourceSnapshotBefore);

  const saleHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`, {
    method: "POST",
    body: {
      action: "SELL", tradeDate: "2024-06-01", quantity: 3, price: 20,
      fees: 0, currency: "USD", notes: "reduce displayed units",
    },
  });
  assert.equal(saleHistory.status, 201);
  let projectedHoldings = await request("/api/portfolios/lrs-holdings");
  assert.equal(
    projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).quantity,
    7,
    "complete LRS history projects purchases less sales into displayed units",
  );
  assert.equal(projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).nativeAvgCost, 12.625);
  assert.equal(projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).nativePurchaseValue, 88.375);
  assert.ok(Math.abs(
    projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).currentValue - 700.7,
  ) < 1e-9);
  assert.equal(typeof projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).irr, "number");
  const correctedSaleHistory = await request(
    `/api/lrs/entries/${holdingIds[0]}/history/${saleHistory.body.transaction.id}`,
    {
      method: "PATCH",
      body: {
        action: "SELL", tradeDate: "2024-06-01", quantity: 4, price: 20,
        fees: 0, currency: "USD", notes: "corrected displayed units", version: 1,
      },
    },
  );
  assert.equal(correctedSaleHistory.status, 200);
  projectedHoldings = await request("/api/portfolios/lrs-holdings");
  assert.equal(
    projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).quantity,
    6,
    "the latest append-only correction controls displayed units",
  );
  assert.ok(Math.abs(
    projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).currentValue - 600.6,
  ) < 1e-9);
  const fullSaleHistory = await request(
    `/api/lrs/entries/${holdingIds[0]}/history/${saleHistory.body.transaction.id}`,
    {
      method: "PATCH",
      body: {
        action: "SELL", tradeDate: "2024-06-01", quantity: 10, price: 20,
        fees: 0, currency: "USD", notes: "fully sold position", version: 2,
      },
    },
  );
  assert.equal(fullSaleHistory.status, 200);
  projectedHoldings = await request("/api/portfolios/lrs-holdings");
  const fullySoldHolding = projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]);
  assert.equal(fullySoldHolding, undefined, "a fully sold holding must not remain in the current register");
  const removedSaleHistory = await request(
    `/api/lrs/entries/${holdingIds[0]}/history/${saleHistory.body.transaction.id}`,
    { method: "DELETE", body: { version: 3 } },
  );
  assert.equal(removedSaleHistory.status, 204);
  projectedHoldings = await request("/api/portfolios/lrs-holdings");
  assert.equal(
    projectedHoldings.body.find((holding: any) => holding.id === holdingIds[0]).quantity,
    10,
    "deleting the active sale correction restores displayed units from effective history",
  );
  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingIds[0])),
    sourceHoldingBefore,
    "the imported holding remains immutable",
  );

  const setupImportedHistory = await request(`/api/lrs/entries/${holdingIds[1]}`, {
    method: "PATCH",
    body: { advisorId: advisorA },
  });
  assert.equal(setupImportedHistory.status, 200);
  const [importedTrade] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioType: "FOREIGN_STOCKS", action: "SELL",
    name: `${TAG}-exact-linked-trade`, quantity: 3, price: 20, charges: 2,
    currency: "USD", tradeDate: "2024-05-06", appliedHoldingId: holdingIds[1],
    entryMode: "HISTORY_ONLY", sourceReference: TAG,
  }).returning();
  const importedHistory = await request(`/api/lrs/entries/${holdingIds[1]}/history`);
  assert.equal(importedHistory.status, 200);
  assert.equal(importedHistory.body.transactions.find((row: any) => row.id === importedTrade.id).amount, 58);
  const correctedImported = await request(`/api/lrs/entries/${holdingIds[1]}/history/${importedTrade.id}`, {
    method: "PATCH",
    body: {
      action: "SELL", tradeDate: "2024-05-07", quantity: 3, price: 21,
      fees: 2, currency: "USD", notes: "display correction", version: 1,
    },
  });
  assert.equal(correctedImported.status, 200);
  assert.equal(correctedImported.body.transaction.source, "imported");
  assert.equal(correctedImported.body.transaction.version, 2);
  const importedToDividend = await request(`/api/lrs/entries/${holdingIds[1]}/history/${importedTrade.id}`, {
    method: "PATCH",
    body: {
      action: "DIVIDEND", tradeDate: "2024-05-08", currency: "USD",
      grossAmount: 40, taxWithheld: 4, version: 2,
    },
  });
  assert.equal(importedToDividend.status, 200);
  assert.equal(importedToDividend.body.transaction.source, "imported");
  assert.equal(importedToDividend.body.transaction.amount, 36);
  assert.equal(importedToDividend.body.transaction.quantity, null);
  const retainedTrade = await db.select().from(tradeTransactions).where(eq(tradeTransactions.id, importedTrade.id));
  assert.equal(retainedTrade[0].tradeDate, "2024-05-06");
  assert.equal(retainedTrade[0].price, 20);
  const staleImported = await request(`/api/lrs/entries/${holdingIds[1]}/history/${importedTrade.id}`, {
    method: "PATCH",
    body: {
      action: "SELL", tradeDate: "2024-05-08", quantity: 3, price: 22,
      fees: 2, currency: "USD", version: 1,
    },
  });
  assert.equal(staleImported.status, 409);
  const isolatedHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`, { user: "b" });
  assert.equal(isolatedHistory.status, 404);

  let holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.status, 200);
  const fixtureRows = holdings.body.filter((row: any) => row.name.startsWith(TAG));
  assert.equal(fixtureRows.length, LRS_INVESTMENT_TYPES.length);
  assert.deepEqual(
    new Set(fixtureRows.map((row: any) => row.investmentType)),
    new Set(LRS_INVESTMENT_TYPES),
  );
  for (const eln of fixtureRows.filter((row: any) => row.investmentType.startsWith("ELN"))) {
    assert.equal(eln.quantity, 10, "ELN valuation and history use the recorded units, not a fabricated unit count");
    assert.equal(eln.irr, null, "ELNs need dated history before a return is calculated");
  }
  const elnHoldingId = holdingIds[fixtureInvestmentTypes.findIndex((type) => type.startsWith("ELN"))];
  const elnPerformance = await request(`/api/holdings/${elnHoldingId}/performance`);
  assert.equal(elnPerformance.body.calculationStatus, "incomplete");
  assert.doesNotMatch(elnPerformance.body.unavailableReason, /not applicable.*ELN/i);
  assert.equal(fixtureRows.some((row: any) => row.name.includes("tenant-b-secret")), false);
  assert.equal(
    fixtureRows.reduce((total: number, row: any) => total + row.currentValue, 0),
    LRS_INVESTMENT_TYPES.reduce((total, _type, index) => total + 1001 + index, 0),
  );

  const inUseDelete = await request(`/api/lrs/advisors/${advisorA}`, { method: "DELETE" });
  assert.equal(inUseDelete.status, 409);

  const successor = await request(`/api/lrs/entries/${holdingIds[0]}`, {
    method: "PATCH",
    body: { currentValue: 1777, valuationDate: "2025-02-03" },
  });
  assert.equal(successor.status, 200);
  assert.notEqual(successor.body.id, holdingIds[0]);
  const successorId = successor.body.id as string;
  const successorHistory = await request(`/api/lrs/entries/${successorId}/history`);
  assert.equal(successorHistory.status, 200);
  const predecessorHistory = await request(`/api/lrs/entries/${holdingIds[0]}/history`);
  assert.equal(predecessorHistory.status, 200);
  assert.equal(predecessorHistory.body.currentHoldingId, successorId);
  assert.equal(predecessorHistory.body.isWritable, false);
  assert.match(predecessorHistory.body.reason, /predecessor revision/i);
  assert.equal(successorHistory.body.transactions.some((row: any) => row.id === manualHistory.body.transaction.id), true);
  const deletableHistory = await request(`/api/lrs/entries/${successorId}/history`, {
    method: "POST",
    body: {
      action: "SELL", tradeDate: "2024-06-01", quantity: 1, price: 15,
      fees: 0.5, currency: "USD",
    },
  });
  assert.equal(deletableHistory.status, 201);
  const deletedHistory = await request(
    `/api/lrs/entries/${successorId}/history/${deletableHistory.body.transaction.id}`,
    { method: "DELETE", body: { version: 1 } },
  );
  assert.equal(deletedHistory.status, 204);
  const afterHistoryDelete = await request(`/api/lrs/entries/${successorId}/history`);
  assert.equal(afterHistoryDelete.body.transactions.some(
    (row: any) => row.id === deletableHistory.body.transaction.id,
  ), false);

  holdings = await request("/api/portfolios/lrs-holdings");
  const revisedRows = holdings.body.filter((row: any) => row.name.startsWith(TAG));
  assert.equal(revisedRows.some((row: any) => row.id === holdingIds[0]), false);
  assert.equal(revisedRows.some((row: any) => row.id === successorId && row.currentValue === 1777), true);
  const originalMetadata = await db.select().from(lrsEntryMetadata)
    .where(eq(lrsEntryMetadata.holdingId, holdingIds[0]));
  assert.equal(originalMetadata.length, 1);
  assert.ok(originalMetadata[0].deletedAt);
  assert.equal((originalMetadata[0].deletionSnapshot as any).successorHoldingId, successorId);
  assert.equal(
    revisedRows.reduce((total: number, row: any) => total + row.currentValue, 0),
    LRS_INVESTMENT_TYPES.reduce((total, _type, index) => total + 1001 + index, 0) - 1001 + 1777,
  );

  const crossTenantPatch = await request(`/api/lrs/entries/${tenantBEntry.body.id}`, {
    method: "PATCH",
    body: { notes: "malicious cross-tenant update" },
  });
  assert.equal(crossTenantPatch.status, 404);
  const crossTenantDelete = await request(`/api/lrs/entries/${tenantBEntry.body.id}`, { method: "DELETE" });
  assert.equal(crossTenantDelete.status, 404);
  const crossTenantAdvisorRename = await request(`/api/lrs/advisors/${advisorB}`, {
    method: "PATCH",
    body: { name: "Stolen advisor" },
  });
  assert.equal(crossTenantAdvisorRename.status, 404);

  const removed = await request(`/api/lrs/entries/${successorId}`, { method: "DELETE" });
  assert.equal(removed.status, 204);
  holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.body.some((row: any) => row.id === successorId), false);
  assert.equal(
    holdings.body
      .filter((row: any) => row.name.startsWith(TAG))
      .reduce((total: number, row: any) => total + row.currentValue, 0),
    LRS_INVESTMENT_TYPES.reduce((total, _type, index) => total + 1001 + index, 0) - 1001,
  );
  const retainedHolding = await db.select({ id: equityHoldings.id }).from(equityHoldings)
    .where(eq(equityHoldings.id, successorId));
  const retainedHistory = await db.select().from(lrsEntryMetadata)
    .where(inArray(lrsEntryMetadata.holdingId, [holdingIds[0], successorId]));
  assert.equal(retainedHolding.length, 1);
  assert.equal(retainedHistory.length, 2);
  assert.equal(retainedHistory.every((row) => row.deletedAt !== null), true);
  const removedHistory = await request(`/api/lrs/entries/${successorId}/history`);
  assert.equal(removedHistory.status, 200);
  assert.equal(removedHistory.body.transactions.some((row: any) => row.id === manualHistory.body.transaction.id), true);
  const removedHistoryWrite = await request(`/api/lrs/entries/${successorId}/history`, {
    method: "POST",
    body: {
      action: "BUY", tradeDate: "2025-01-01", quantity: 1, price: 1,
      fees: 0, currency: "USD",
    },
  });
  assert.equal(removedHistoryWrite.status, 409);

  const releaseHistoryAdvisor = await request(`/api/lrs/entries/${holdingIds[1]}`, {
    method: "PATCH",
    body: { advisorId: null },
  });
  assert.equal(releaseHistoryAdvisor.status, 200);
  const archived = await request(`/api/lrs/advisors/${advisorA}`, { method: "DELETE" });
  assert.equal(archived.status, 204);
  const listAfterArchive = await request("/api/lrs/advisors");
  assert.equal(listAfterArchive.body.some((row: any) => row.id === advisorA), false);
  const retainedAdvisor = await db.select().from(lrsAdvisors).where(eq(lrsAdvisors.id, advisorA));
  assert.equal(retainedAdvisor.length, 1);
  assert.ok(retainedAdvisor[0].archivedAt);
  const reactivated = await request("/api/lrs/advisors", {
    method: "POST",
    body: { name: "  Renamed   Fixture Advisor " },
  });
  assert.equal(reactivated.status, 201);
  assert.equal(reactivated.body.id, advisorA, "same normalized name reactivates historical advisor identity");
  const listAfterReactivation = await request("/api/lrs/advisors");
  assert.equal(listAfterReactivation.body.some((row: any) => row.id === advisorA), true);
  const reactivatedAdvisor = await db.select().from(lrsAdvisors).where(eq(lrsAdvisors.id, advisorA));
  assert.equal(reactivatedAdvisor.length, 1, "reactivation must not create an invisible duplicate");
  assert.equal(reactivatedAdvisor[0].archivedAt, null);

  const [importPortfolio] = await db.insert(portfolios).values({
    tenantId: tenantA,
    userId: userA,
    entityId: ownerA,
    name: `${TAG}-imported`,
    type: "FOREIGN_STOCKS",
    currency: "USD",
  }).returning();
  const [importSnapshot] = await db.insert(snapshots).values({
    portfolioId: importPortfolio.id,
    asOfDate: "2025-03-01",
    totalValue: 333,
    sourceName: `${TAG}-statement`,
  }).returning();
  const [importHolding] = await db.insert(equityHoldings).values({
    snapshotId: importSnapshot.id,
    entityId: ownerA,
    companyName: `${TAG}-imported-history`,
    currency: "USD",
    quantity: 3,
    purchaseValue: 300,
    currentValue: 333,
    purchaseDate: "2024-03-01",
  }).returning();
  const annotateImported = await request(`/api/lrs/entries/${importHolding.id}`, {
    method: "PATCH",
    body: { advisorId: advisorA, investmentType: "ORDINARY SHARES" },
  });
  assert.equal(annotateImported.status, 200);
  const importedMetadata = await db.select().from(lrsEntryMetadata)
    .where(eq(lrsEntryMetadata.holdingId, importHolding.id));
  assert.equal(importedMetadata.length, 1);
  assert.equal(importedMetadata[0].valuationDate, null, "imported terminal date must fall back to its source snapshot");
  const [historyOnlyLink] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId: importPortfolio.id, portfolioType: "FOREIGN_STOCKS",
    action: "BUY", name: importHolding.companyName, quantity: 3, price: 100,
    currency: "USD", tradeDate: "2024-03-01", appliedHoldingId: importHolding.id,
    entryMode: "HISTORY_ONLY", sourceReference: TAG,
  }).returning();
  const importedHoldingBeforeCorrection = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.id, importHolding.id));
  const importedSnapshotBeforeCorrection = await db.select().from(snapshots)
    .where(eq(snapshots.id, importSnapshot.id));
  const importedTradeBeforeCorrection = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.id, historyOnlyLink.id));
  const correctionRead = await request(`/api/holding-corrections/equity_holding/${importHolding.id}`);
  assert.equal(correctionRead.status, 200);
  assert.notEqual(correctionRead.body.sourceKind, "TRANSACTION_DERIVED");
  const correctedValuation = await request(`/api/holding-corrections/equity_holding/${importHolding.id}`, {
    method: "POST",
    body: { expectedVersion: 0, reason: "Correct statement OCR value", changes: { currentValue: 444, marketPrice: 148 } },
  });
  assert.equal(correctedValuation.status, 201);
  holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.body.some((row: any) =>
    row.id === importHolding.id && row.currentValue === 444 && row.marketPrice === 148), true);
  const importedProjectedHistory = await request(`/api/lrs/entries/${importHolding.id}/history`);
  const importedProjectedPerformance = await request(`/api/holdings/${importHolding.id}/performance`);
  assert.equal(importedProjectedHistory.status, 200);
  assert.equal(importedProjectedHistory.body.transactions.length, 1);
  assert.equal(importedProjectedHistory.body.transactions[0].id, historyOnlyLink.id);
  assert.equal(importedProjectedHistory.body.transactions[0].source, "imported");
  assert.equal(importedProjectedHistory.body.xirr.status, "calculated");
  assert.equal(importedProjectedHistory.body.xirr.valuationDate, "2025-03-01");
  assert.ok(Math.abs(importedProjectedHistory.body.xirr.value - 48) < 1e-8);
  assert.equal(importedProjectedPerformance.status, 200);
  assert.equal(importedProjectedPerformance.body.calculationStatus, "ok", JSON.stringify(importedProjectedPerformance.body));
  assert.equal(importedProjectedPerformance.body.diagnostic.source, "current-user-edited-ledger");
  assert.equal(importedProjectedPerformance.body.diagnostic.cashFlowCount, 1);
  assert.equal(importedProjectedPerformance.body.diagnostic.reasonCode, null);
  assert.equal(importedProjectedPerformance.body.asOfDate, "2025-03-01");
  assert.equal(
    importedProjectedPerformance.body.calculatedXirr,
    importedProjectedHistory.body.xirr.value,
    "both endpoints use corrected value 444 and snapshot-date fallback over raw holding value 333",
  );
  assert.deepEqual(
    await db.select().from(equityHoldings).where(eq(equityHoldings.id, importHolding.id)),
    importedHoldingBeforeCorrection,
  );
  assert.deepEqual(
    await db.select().from(snapshots).where(eq(snapshots.id, importSnapshot.id)),
    importedSnapshotBeforeCorrection,
  );
  assert.deepEqual(
    await db.select().from(tradeTransactions).where(eq(tradeTransactions.id, historyOnlyLink.id)),
    importedTradeBeforeCorrection,
  );
  const [valuationApplyingLink] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId: importPortfolio.id, portfolioType: "FOREIGN_STOCKS",
    action: "BUY", name: importHolding.companyName, quantity: 1, price: 100,
    currency: "USD", tradeDate: "2024-04-01", appliedHoldingId: importHolding.id,
    entryMode: "APPLIED", sourceReference: TAG,
  }).returning();
  assert.ok(historyOnlyLink.id && valuationApplyingLink.id);
  const applyingRead = await request(`/api/holding-corrections/equity_holding/${importHolding.id}`);
  assert.equal(applyingRead.body.sourceKind, "TRANSACTION_DERIVED");
  const blockedValuation = await request(`/api/holding-corrections/equity_holding/${importHolding.id}`, {
    method: "POST",
    body: { expectedVersion: 1, reason: "Must not overwrite ledger position", changes: { currentValue: 555 } },
  });
  assert.equal(blockedValuation.status, 409);
  const fixtureTotalWithImported = holdings.body
    .filter((row: any) => row.name.startsWith(TAG))
    .reduce((total: number, row: any) => total + row.currentValue, 0);
  const importedEdit = await request(`/api/lrs/entries/${importHolding.id}`, {
    method: "PATCH",
    body: { currentValue: 999 },
  });
  assert.equal(importedEdit.status, 409);
  const importedDelete = await request(`/api/lrs/entries/${importHolding.id}`, { method: "DELETE" });
  assert.equal(importedDelete.status, 204);
  holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.body.some((row: any) => row.id === importHolding.id), false);
  assert.equal(
    holdings.body
      .filter((row: any) => row.name.startsWith(TAG))
      .reduce((total: number, row: any) => total + row.currentValue, 0),
    fixtureTotalWithImported - 444,
  );
  const importedEvidence = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.id, importHolding.id));
  const importedTombstone = await db.select().from(lrsEntryMetadata)
    .where(eq(lrsEntryMetadata.holdingId, importHolding.id));
  assert.equal(importedEvidence.length, 1);
  assert.equal(importedEvidence[0].currentValue, 333);
  assert.equal(importedTombstone.length, 1);
  assert.ok(importedTombstone[0].deletedAt);
  assert.equal((importedTombstone[0].deletionSnapshot as any).holding.currentValue, 333);

  const [summaryHolding] = await db.insert(equityHoldings).values({
    snapshotId: importSnapshot.id,
    entityId: ownerA,
    companyName: `${TAG}-aggregate-summary`,
    currency: "USD",
    quantity: 0,
    purchaseValue: 0,
    currentValue: 0,
    rawRowJson: { summaryOnly: true, sourceSection: "LRS" },
  }).returning();
  const summaryHistoryWrite = await request(`/api/lrs/entries/${summaryHolding.id}/history`, {
    method: "POST",
    body: {
      action: "BUY", tradeDate: "2025-01-01", quantity: 1, price: 1,
      fees: 0, currency: "USD",
    },
  });
  assert.equal(summaryHistoryWrite.status, 409);
  assert.match(summaryHistoryWrite.body.message, /aggregate LRS summary/i);

  // A correction is a lineage successor, not a chronologically newer
  // statement. A deliberately backdated revision must therefore remain active.
  const backdatedCreated = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("ALTERNATIVE FUNDS", ownerA, `${TAG}-backdated-lineage`, 2000),
  });
  assert.equal(backdatedCreated.status, 201);
  const backdatedRevision = await request(`/api/lrs/entries/${backdatedCreated.body.id}`, {
    method: "PATCH",
    body: { valuationDate: "2024-06-01", currentValue: 2100, purchaseDate: null, quantity: null },
  });
  assert.equal(backdatedRevision.status, 200);
  assert.notEqual(backdatedRevision.body.id, backdatedCreated.body.id);
  holdings = await request("/api/portfolios/lrs-holdings");
  const activeBackdated = holdings.body.filter((row: any) => row.name === `${TAG}-backdated-lineage`);
  assert.equal(activeBackdated.length, 1);
  assert.equal(activeBackdated[0].id, backdatedRevision.body.id);
  assert.equal(activeBackdated[0].valuationDate, "2024-06-01");
  assert.equal(activeBackdated[0].currentValue, 2100);
  assert.equal(activeBackdated[0].purchaseDate, null, "explicitly clearing the date must not retain its predecessor");
  assert.equal(activeBackdated[0].quantity, 0, "clearing optional units must not carry forward previous units");
  let foreignSummary = await request("/api/portfolios/foreign-summary");
  assert.equal(foreignSummary.status, 200);
  assert.equal(
    foreignSummary.body.totalValue,
    holdings.body.reduce((total: number, row: any) => total + row.currentValue, 0),
  );

  // Same owner and same display name are two independently created positions,
  // not duplicate snapshots of one portfolio.
  const duplicateName = `${TAG}-same-name-position`;
  const duplicateCreates = await Promise.all([
    request("/api/lrs/entries", {
      method: "POST",
      body: entryBody("CASH INVESTMENTS", ownerA, duplicateName, 121),
    }),
    request("/api/lrs/entries", {
      method: "POST",
      body: entryBody("CASH INVESTMENTS", ownerA, duplicateName, 122),
    }),
  ]);
  assert.deepEqual(duplicateCreates.map((result) => result.status), [201, 201]);
  holdings = await request("/api/portfolios/lrs-holdings");
  const duplicateRows = holdings.body.filter((row: any) => row.name === duplicateName);
  assert.equal(duplicateRows.length, 2);
  assert.equal(duplicateRows.reduce((total: number, row: any) => total + row.currentValue, 0), 243);
  foreignSummary = await request("/api/portfolios/foreign-summary");
  assert.equal(
    foreignSummary.body.totalValue,
    holdings.body.reduce((total: number, row: any) => total + row.currentValue, 0),
  );

  // Two financial revisions of the same predecessor serialize. Exactly one
  // successor is committed and the stale writer receives a conflict.
  const editRaceName = `${TAG}-concurrent-edit`;
  const editRaceCreated = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("ORDINARY SHARES", ownerA, editRaceName, 300),
  });
  assert.equal(editRaceCreated.status, 201);
  const editRace = await Promise.all([
    request(`/api/lrs/entries/${editRaceCreated.body.id}`, {
      method: "PATCH",
      body: { currentValue: 401 },
    }),
    request(`/api/lrs/entries/${editRaceCreated.body.id}`, {
      method: "PATCH",
      body: { currentValue: 402 },
    }),
  ]);
  assert.deepEqual(editRace.map((result) => result.status).sort((a, b) => a - b), [200, 409]);
  holdings = await request("/api/portfolios/lrs-holdings");
  const editRaceRows = holdings.body.filter((row: any) => row.name === editRaceName);
  assert.equal(editRaceRows.length, 1);
  assert.equal([401, 402].includes(editRaceRows[0].currentValue), true);
  assert.equal(
    editRace.filter((result) => result.status === 200)[0].body.id,
    editRaceRows[0].id,
  );

  // A revision and stale predecessor removal also serialize. The loser must
  // fail, and a successful stale delete must never leave a hidden successor.
  const editDeleteName = `${TAG}-edit-delete-race`;
  const editDeleteCreated = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("BONDS & DEBENTURES", ownerA, editDeleteName, 500),
  });
  assert.equal(editDeleteCreated.status, 201);
  const patchPromise = request(`/api/lrs/entries/${editDeleteCreated.body.id}`, {
    method: "PATCH",
    body: { currentValue: 601 },
  });
  await new Promise((resolve) => setTimeout(resolve, 2));
  const deletePromise = request(`/api/lrs/entries/${editDeleteCreated.body.id}`, {
    method: "DELETE",
  });
  const [racePatch, raceDelete] = await Promise.all([patchPromise, deletePromise]);
  assert.equal(
    (racePatch.status === 200 && raceDelete.status === 404)
      || (racePatch.status === 409 && raceDelete.status === 204),
    true,
    `unexpected PATCH/DELETE statuses ${racePatch.status}/${raceDelete.status}`,
  );
  holdings = await request("/api/portfolios/lrs-holdings");
  const editDeleteRows = holdings.body.filter((row: any) => row.name === editDeleteName);
  if (raceDelete.status === 204) {
    assert.equal(editDeleteRows.length, 0);
  } else {
    assert.equal(editDeleteRows.length, 1);
    assert.equal(editDeleteRows[0].id, racePatch.body.id);
    assert.equal(editDeleteRows[0].currentValue, 601);
  }

  // The authoritative DBS row suppresses matching older Wealth Register
  // evidence. Tombstoning DBS must not resurrect that superseded evidence.
  const custodyName = `${TAG}-custody-fund`;
  const [wealthPortfolio, dbsPortfolio] = await db.insert(portfolios).values([
    {
      tenantId: tenantA,
      userId: userA,
      entityId: ownerA,
      name: "LRS – Equity Mutual Funds",
      type: "FOREIGN_STOCKS",
      currency: "USD",
    },
    {
      tenantId: tenantA,
      userId: userA,
      entityId: ownerA,
      name: "LRS – DBS Mutual Fund",
      type: "FOREIGN_STOCKS",
      currency: "USD",
    },
  ]).returning();
  const [wealthSnapshot, dbsSnapshot] = await db.insert(snapshots).values([
    {
      portfolioId: wealthPortfolio.id,
      asOfDate: "2025-01-31",
      totalValue: 710,
      sourceName: "Wealth Register Report",
    },
    {
      portfolioId: dbsPortfolio.id,
      asOfDate: "2025-02-28",
      totalValue: 810,
      sourceName: "DBS Investment Statement:test-fixture",
      evidenceKind: "DBS_RECONCILED",
    },
  ]).returning();
  const [wealthHolding, dbsHolding] = await db.insert(equityHoldings).values([
    {
      snapshotId: wealthSnapshot.id,
      entityId: ownerA,
      companyName: custodyName,
      accountId: "S-TEST-LRS-0",
      currency: "USD",
      quantity: 7,
      purchaseValue: 700,
      currentValue: 710,
      purchaseDate: "2024-01-01",
    },
    {
      snapshotId: dbsSnapshot.id,
      entityId: ownerA,
      companyName: custodyName,
      accountId: "S-TEST-LRS-0",
      currency: "USD",
      quantity: 8,
      purchaseValue: 800,
      currentValue: 810,
      purchaseDate: "2024-01-01",
    },
  ]).returning();
  // Direct fixture inserts bypass the HTTP write notifier; publish the same
  // revision signal a committed statement import would publish.
  await advanceWorkspaceRevision(tenantA);
  holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.body.some((row: any) => row.id === wealthHolding.id), false);
  assert.equal(holdings.body.some((row: any) => row.id === dbsHolding.id), true);
  const totalBeforeDbsRemoval = holdings.body.reduce(
    (total: number, row: any) => total + row.currentValue,
    0,
  );
  const dbsRemoval = await request(`/api/lrs/entries/${dbsHolding.id}`, { method: "DELETE" });
  assert.equal(dbsRemoval.status, 204);
  holdings = await request("/api/portfolios/lrs-holdings");
  assert.equal(holdings.body.some((row: any) => row.id === wealthHolding.id), false);
  assert.equal(holdings.body.some((row: any) => row.id === dbsHolding.id), false);
  assert.equal(
    holdings.body.reduce((total: number, row: any) => total + row.currentValue, 0),
    totalBeforeDbsRemoval - 810,
  );
  foreignSummary = await request("/api/portfolios/foreign-summary");
  assert.equal(foreignSummary.status, 200);
  assert.equal(foreignSummary.body.totalValue, totalBeforeDbsRemoval - 810);

  // Add one INR-native current row so parity is asserted on a reliable,
  // strictly non-zero INR value even when no persisted foreign FX fixture is
  // available. The surrounding register already includes a corrected
  // successor, deleted rows, and a reconciled DBS row deleted after
  // supersession.
  const inrParityEntry = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("BONDS & DEBENTURES", ownerA, `${TAG}-headline-inr`, 12_345),
      currency: "INR",
      avgCost: 1_000,
      marketPrice: 1_234.5,
      purchaseValue: 10_000,
    },
  });
  assert.equal(inrParityEntry.status, 201);

  const headline = await request(`/api/lrs/headline?entityIds=${ownerA}`);
  assert.equal(headline.status, 200);
  assert.ok(headline.body.totalValueInr > 0, "headline parity fixture must be non-zero");
  assert.equal(
    headline.body.portfolioBreakdown.reduce(
      (total: number, row: any) => total + row.valueInr,
      0,
    ),
    headline.body.totalValueInr,
  );

  // Dashboard consumes the exact authoritative LRS headline, rather than
  // independently projecting FOREIGN_STOCKS snapshot rows.
  const dashboard = await request(`/api/dashboard?entityId=${ownerA}`);
  assert.equal(dashboard.status, 200);
  const dashboardForeign = dashboard.body.portfolioBreakdown
    .filter((row: any) => row.type === "FOREIGN_STOCKS");
  assert.equal(
    dashboardForeign.reduce((total: number, row: any) => total + row.valueInr, 0),
    headline.body.totalValueInr,
  );
  assert.equal(dashboard.body.typeBreakdown.LRS, headline.body.totalValueInr);
  assert.ok(dashboard.body.typeBreakdown.LRS > 0);
  assert.equal(dashboard.body.lrsDiagnostics.totalValueInr, headline.body.totalValueInr);
  assert.equal(dashboard.body.lrsDiagnostics.portfolioCount, headline.body.portfolioCount);
  const inrDashboardPortfolio = dashboardForeign.find(
    (row: any) => row.name.includes(`${TAG}-headline-inr`),
  );
  assert.ok(inrDashboardPortfolio);
  assert.equal(inrDashboardPortfolio.valuationSource, "manual");
  assert.equal(inrDashboardPortfolio.priceDate, "2025-01-02");
  assert.equal(typeof inrDashboardPortfolio.valuationStale, "boolean");
  const family = await request("/api/family-groups/summary");
  assert.equal(family.status, 200);
  const fixtureFamily = family.body.groups.find((group: any) => group.id === familyGroupA);
  assert.ok(fixtureFamily);
  const familyForeign = fixtureFamily.portfolios
    .filter((row: any) => row.type === "FOREIGN_STOCKS");
  assert.equal(
    familyForeign.reduce((total: number, row: any) => total + row.currentValue, 0),
    dashboardForeign.reduce((total: number, row: any) => total + row.valueInr, 0),
  );

  const cacheEntry = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("ORDINARY SHARES", ownerA, `cache-invalidation-${TAG}`, 1_000, advisorA),
      currency: "INR", quantity: 10, avgCost: 100, marketPrice: 100, purchaseValue: 1_000,
    },
  });
  assert.equal(cacheEntry.status, 201);
  const cacheBuy = await request(`/api/lrs/entries/${cacheEntry.body.id}/history`, {
    method: "POST",
    body: {
      action: "BUY", tradeDate: "2024-01-02", quantity: 10, price: 100,
      fees: 0, currency: "INR",
    },
  });
  assert.equal(cacheBuy.status, 201);
  const dashboardBeforeHistoryWrite = await request(`/api/dashboard?entityId=${ownerA}`);
  assert.equal(dashboardBeforeHistoryWrite.status, 200);
  const cacheSale = await request(`/api/lrs/entries/${cacheEntry.body.id}/history`, {
    method: "POST",
    body: {
      action: "SELL", tradeDate: "2024-06-01", quantity: 1, price: 100,
      fees: 0, currency: "INR",
    },
  });
  assert.equal(cacheSale.status, 201);
  const dashboardAfterHistoryWrite = await request(`/api/dashboard?entityId=${ownerA}`);
  assert.equal(dashboardAfterHistoryWrite.status, 200);
  assert.equal(
    dashboardBeforeHistoryWrite.body.typeBreakdown.LRS -
      dashboardAfterHistoryWrite.body.typeBreakdown.LRS,
    100,
    "a successful record-history write invalidates the tenant dashboard cache",
  );
  const correctedCacheSale = await request(
    `/api/lrs/entries/${cacheEntry.body.id}/history/${cacheSale.body.transaction.id}`,
    {
      method: "PATCH",
      body: {
        action: "SELL", tradeDate: "2024-06-01", quantity: 2, price: 100,
        fees: 0, currency: "INR", version: 1,
      },
    },
  );
  assert.equal(correctedCacheSale.status, 200);
  const dashboardAfterHistoryCorrection = await request(`/api/dashboard?entityId=${ownerA}`);
  assert.equal(
    dashboardAfterHistoryWrite.body.typeBreakdown.LRS -
      dashboardAfterHistoryCorrection.body.typeBreakdown.LRS,
    100,
    "a successful append-only history correction invalidates the tenant dashboard cache",
  );

  const [importedBuyForSplit] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioType: "FOREIGN_STOCKS", action: "BUY",
    name: `split-correction-${TAG}`, quantity: 285, price: 2430.399,
    amount: 692663.7, charges: 0, currency: "INR", tradeDate: "2022-07-18",
    appliedHoldingId: cacheEntry.body.id, entryMode: "HISTORY_ONLY", sourceReference: TAG,
  }).returning();
  const [importedEvidenceBefore] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.id, importedBuyForSplit.id));
  const buyToSplit = await request(
    `/api/lrs/entries/${cacheEntry.body.id}/history/${importedBuyForSplit.id}`,
    {
      method: "PATCH",
      body: {
        action: "SPLIT", tradeDate: "2022-07-18", quantity: 285,
        currency: "INR", notes: "explicit split correction", version: 1,
      },
    },
  );
  assert.equal(buyToSplit.status, 200);
  assert.equal(buyToSplit.body.transaction.action, "SPLIT");
  assert.equal(buyToSplit.body.transaction.quantity, 285);
  assert.equal(buyToSplit.body.transaction.price, null);
  assert.equal(buyToSplit.body.transaction.fees, 0);
  assert.equal(buyToSplit.body.transaction.amount, 0);
  const [storedSplitRevision] = await db.select().from(lrsRecordHistoryEvents)
    .where(eq(lrsRecordHistoryEvents.recordId, importedBuyForSplit.id));
  assert.equal(storedSplitRevision.action, "SPLIT");
  assert.equal(storedSplitRevision.sourceTradeTransactionId, importedBuyForSplit.id);
  assert.equal(storedSplitRevision.version, 2);
  const effectiveSplitHistory = await request(`/api/lrs/entries/${cacheEntry.body.id}/history`);
  const effectiveSplit = effectiveSplitHistory.body.transactions
    .find((row: any) => row.id === importedBuyForSplit.id);
  assert.equal(effectiveSplit.action, "SPLIT");
  assert.equal(effectiveSplit.amount, 0);
  const [unchangedImportedBuy] = await db.select().from(tradeTransactions)
    .where(eq(tradeTransactions.id, importedBuyForSplit.id));
  assert.equal(unchangedImportedBuy.action, "BUY");
  assert.equal(unchangedImportedBuy.amount, importedEvidenceBefore.amount);
});

test("LRS headline treats an explicitly empty entityIds scope as selecting none", async () => {
  const headline = await request("/api/lrs/headline?entityIds=");
  assert.equal(headline.status, 200);
  assert.equal(headline.body.totalValueInr, 0);
  assert.equal(headline.body.holdingsCount, 0);
  assert.deepEqual(headline.body.portfolioBreakdown, []);
});

test("LRS headline rejects an entity ID owned by another tenant", async () => {
  const headline = await request(`/api/lrs/headline?entityIds=${ownerB}`);
  assert.equal(headline.status, 400);
  assert.equal(headline.body.error, "Unknown entity");
});

test("one LRS save is replay-safe and a zero-unit imported record can be deleted", async () => {
  const advisor = await request("/api/lrs/advisors", { method: "POST", body: { name: `${TAG}-replay-advisor` } });
  const created = await request("/api/lrs/entries", {
    method: "POST",
    body: entryBody("ORDINARY SHARES", ownerA, `${TAG}-replay-position`, 1000, advisor.body.id),
  });
  assert.equal(created.status, 201);
  const id = created.body.id;
  const [holdingBefore] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, id));
  const [snapshot] = await db.select().from(snapshots).where(eq(snapshots.id, holdingBefore.snapshotId));
  const body = { requestId: randomUUID(), action: "BUY", tradeDate: "2024-01-02",
    quantity: 1.25, price: 116.6, fees: 0.01, currency: "USD" };
  const saves = await Promise.all(Array.from({ length: 3 }, () => request(
    `/api/lrs/entries/${id}/history`, { method: "POST", body },
  )));
  assert.deepEqual(saves.map(save => save.status), [201, 201, 201]);
  assert.equal(new Set(saves.map(save => save.body.transaction.id)).size, 1);
  const history = await request(`/api/lrs/entries/${id}/history`);
  assert.equal(history.body.transactions.length, 1);
  const changedRetry = await request(`/api/lrs/entries/${id}/history`, {
    method: "POST", body: { ...body, quantity: 2 },
  });
  assert.equal(changedRetry.status, 409);
  const [zeroTrade] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId: snapshot.portfolioId, portfolioType: "FOREIGN_STOCKS",
    action: "SELL", name: holdingBefore.companyName, quantity: 0, price: 0, fees: 0,
    currency: "USD", tradeDate: "2024-02-01", appliedHoldingId: id,
    entryMode: "HISTORY_ONLY", sourceReference: TAG,
  }).returning();
  const deleted = await request(`/api/lrs/entries/${id}/history/${zeroTrade.id}`, {
    method: "DELETE", body: { version: 1 },
  });
  assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
  const afterDelete = await request(`/api/lrs/entries/${id}/history`);
  assert.equal(afterDelete.body.transactions.some((row: any) => row.id === zeroTrade.id), false);
  const [retained] = await db.select().from(tradeTransactions).where(eq(tradeTransactions.id, zeroTrade.id));
  assert.equal(retained.quantity, 0);
  const [holdingAfter] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, id));
  assert.deepEqual(holdingAfter, holdingBefore);
});

test("asset-class XIRRs use current corrected values, preserve records, and isolate tenants", async () => {
  const advisor = await request("/api/lrs/advisors", { method: "POST", body: { name: `${TAG}-category-xirr` } });
  assert.equal(advisor.status, 201);
  const created = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("BONDS & DEBENTURES", ownerA, `${TAG}-category-bond`, 1200, advisor.body.id),
      currency: "INR", quantity: 10, avgCost: 100, purchaseValue: 1000,
      purchaseDate: "2024-01-01", valuationDate: "2025-01-01", marketPrice: 120,
    },
  });
  assert.equal(created.status, 201);
  const holdingId = created.body.id;
  const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, holdingId));
  const [snapshot] = await db.select().from(snapshots).where(eq(snapshots.id, holding.snapshotId));
  const [trade] = await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId: snapshot.portfolioId, portfolioType: "FOREIGN_STOCKS",
    entityId: ownerA, name: `${TAG}-category-bond`, currency: "INR",
    appliedHoldingId: holdingId, entryMode: "HISTORY_ONLY",
    action: "BUY", quantity: 10, price: 100, amount: 1000, tradeDate: "2024-01-01",
  }).returning();
  // A later dividend remains in history but is outside this terminal valuation.
  await db.insert(tradeTransactions).values({
    tenantId: tenantA, portfolioId: snapshot.portfolioId, portfolioType: "FOREIGN_STOCKS",
    entityId: ownerA, name: `${TAG}-category-bond`, currency: "INR",
    appliedHoldingId: holdingId, entryMode: "HISTORY_ONLY",
    action: "DIVIDEND", quantity: 0, amount: 50, tradeDate: "2026-01-01",
  });
  const response = await request(`/api/lrs/category-xirr?advisorId=${advisor.body.id}&entityIds=${ownerA}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.headline, undefined);
  const result = response.body.categories["BONDS & DEBENTURES"];
  assert.equal(result.status, "calculated", JSON.stringify(result));
  assert.equal(result.holdingCount, 1);
  assert.ok(Math.abs(result.value - ((1.2 ** (365 / 366) - 1) * 100)) < 0.001);
  const otherTenant = await request(`/api/lrs/category-xirr?advisorId=${advisor.body.id}`, { user: "b" });
  assert.equal(otherTenant.status, 200);
  assert.deepEqual(otherTenant.body.categories, {});
  const [unchanged] = await db.select().from(tradeTransactions).where(eq(tradeTransactions.id, trade.id));
  assert.deepEqual(unchanged, trade);
});

test("imported ELN mixed note/notional history cannot inflate holdings or wealth totals", async () => {
  const advisor = await request("/api/lrs/advisors", { method: "POST", body: { name: `${TAG}-eln-valuation-advisor` } });
  const created = await request("/api/lrs/entries", { method: "POST", body: {
    ...entryBody("ELN", ownerA, `${TAG}-ELN mixed note notional`, 10_000_000, advisor.body.id),
    quantity: 1, currency: "INR", purchaseValue: 9_500_000, avgCost: 9_500_000,
    purchaseDate: "2023-01-02", valuationDate: "2024-01-02",
  } });
  assert.equal(created.status, 201);
  const id = created.body.id;
  await db.update(equityHoldings).set({
    rawRowJson: { investmentCurrency: "USD", nativeCurrentValue: 105_850, nativePurchaseValue: 100_000, nativeAvgCost: 100_000 },
  }).where(eq(equityHoldings.id, id));
  await db.update(lrsEntryMetadata).set({ isManualEntry: false }).where(eq(lrsEntryMetadata.holdingId, id));
  const [original] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, id));
  const headlinePath = `/api/lrs/headline?advisorId=${advisor.body.id}`;
  const before = (await request(headlinePath)).body;
  assert.equal(before.totalValueInr, 10_000_000);
  const path = `/api/lrs/entries/${id}/history`;
  for (const [quantity, price] of [[1, 100_000], [100_000, 1]]) {
    const saved = await request(path, { method: "POST", body: { action: "BUY", quantity, price, fees: 0, tradeDate: "2023-01-02", currency: "USD" } });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
  }
  assert.equal((await request(path, { method: "POST", body: { action: "INTEREST", tradeDate: "2023-07-02", currency: "USD", grossAmount: 5_000, taxWithheld: 500 } })).status, 201);
  const row = (await request("/api/portfolios/lrs-holdings")).body.find((item: any) => item.id === id);
  assert.equal(row.quantity, 1);
  assert.equal(row.currentValue, 10_000_000);
  assert.equal(row.currentValueInr, 10_000_000);
  assert.equal(row.nativeCurrentValue, 105_850);
  assert.equal(row.purchaseValue, original.purchaseValue);
  assert.equal(row.irr, null, "incompatible units require review, not a fabricated return");
  assert.equal((await request(headlinePath)).body.totalValueInr, before.totalValueInr);
  const history = (await request(path)).body;
  assert.equal(history.transactions.length, 3);
  assert.equal(history.xirr.status, "unavailable");
  assert.match(history.xirr.reason, /quantities do not reconcile/i);
  const performance = (await request(`/api/holdings/${id}/performance`)).body;
  assert.equal(performance.calculatedXirr, null);
  const subtotal = (await request(`/api/lrs/category-xirr?advisorId=${advisor.body.id}`)).body;
  assert.equal(subtotal.categories.ELN.status, "unavailable");
  assert.deepEqual((await db.select().from(equityHoldings).where(eq(equityHoldings.id, id)))[0], original);
});

test("bond and ELN coupon CRUD recalculates XIRR, preserves balances and enforces tenant boundaries", async () => {
  const advisor = await request("/api/lrs/advisors", { method: "POST", body: { name: `${TAG}-coupon-advisor` } });
  for (const type of ["BONDS & DEBENTURES", "ELN"] as const) {
    const created = await request("/api/lrs/entries", { method: "POST", body: {
      ...entryBody(type, ownerA, `${TAG}-coupon-${type}`, 1000, advisor.body.id),
      currency: "INR", purchaseDate: "2023-01-02", valuationDate: "2024-01-02", couponRate: 99,
    } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    const path = `/api/lrs/entries/${id}/history`;
    await db.update(equityHoldings).set({ irr: -4.5 }).where(eq(equityHoldings.id, id));
    const noHistory = (await request("/api/portfolios/lrs-holdings")).body.find((h: any) => h.id === id);
    assert.equal(noHistory.irr, null, "statement return must not substitute for calculated bond XIRR");
    assert.equal(noHistory.statementReportedXirr, -4.5);
    const [original] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, id));
    const banksBefore = await db.select().from(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantA));
    const purchase = await request(path, { method: "POST", body: {
      action: "BUY", tradeDate: "2023-01-02", currency: "INR", quantity: 10, price: 90, fees: 0,
    } });
    assert.equal(purchase.status, 201);
    const coupon = { action: "INTEREST", tradeDate: "2024-01-02", currency: "INR", grossAmount: 100, taxWithheld: 20, requestId: randomUUID() };
    const paid = await request(path, { method: "POST", body: coupon });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(paid.body.transaction.netAmount, 80);
    assert.equal(paid.body.transaction.quantity, null);
    const replay = await request(path, { method: "POST", body: coupon });
    assert.equal(replay.body.transaction.id, paid.body.transaction.id);
    const recordPath = `${path}/${paid.body.transaction.id}`;
    const history = await request(path);
    assert.equal(history.body.transactions.length, 2);
    assert.equal(history.body.xirr.status, "calculated", JSON.stringify(history.body.xirr));
    assert.ok(Math.abs(history.body.xirr.value - 20) < 0.0001);
    assert.equal(history.body.xirr.couponFlows[0].treatment, "included");
    assert.equal(history.body.xirr.couponFlows[0].net, 80);
    assert.match(history.body.xirr.coverageExplanation, /completeness is unverified/);
    const current = await request("/api/portfolios/lrs-holdings");
    const row = current.body.find((h: any) => h.id === id);
    assert.equal(row.quantity, 10);
    assert.ok(Math.abs(row.irr - 20) < 0.0001, "holding return includes net coupon and market value");
    const performance = await request(`/api/holdings/${id}/performance`);
    assert.equal(performance.body.calculationStatus, "ok", JSON.stringify(performance.body));
    assert.ok(Math.abs(performance.body.calculatedXirr - 20) < 0.0001);
    const subtotal = await request(`/api/lrs/category-xirr?advisorId=${advisor.body.id}`);
    assert.equal(subtotal.body.categories[type].status, "calculated", JSON.stringify(subtotal.body));
    assert.ok(Math.abs(subtotal.body.categories[type].value - 20) < 0.0001);
    assert.equal(subtotal.body.categories[type].notApplicable, false);
    assert.match(subtotal.body.categories[type].coverageExplanation, /recorded cash flows only/);
    assert.equal((await request(path, { user: "b" })).status, 404);
    assert.equal((await request(path, { user: "b", method: "POST", body: coupon })).status, 404);
    assert.equal((await request(recordPath, { user: "b", method: "PATCH", body: { ...coupon, requestId: undefined, version: 1 } })).status, 404);
    const { requestId, ...editable } = coupon;
    const edited = await request(recordPath, { method: "PATCH", body: { ...editable, version: 1, grossAmount: 200 } });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.transaction.netAmount, 180);
    assert.ok(Math.abs((await request(path)).body.xirr.value - (1180 / 900 - 1) * 100) < 0.0001);
    assert.equal((await request(recordPath, { method: "PATCH", body: { ...editable, version: 1 } })).status, 409);
    assert.equal((await request(recordPath, { user: "b", method: "DELETE", body: { version: 2 } })).status, 404);
    assert.equal((await request(path, { method: "POST", body: { ...editable, grossAmount: 10, taxWithheld: 11 } })).status, 400);
    assert.equal((await request(path, { method: "POST", body: { ...editable, tradeDate: "2024-02-02" } })).status, 201);
    assert.equal((await request(path)).body.xirr.afterValuationFlowCount, 1);
    assert.equal((await request(recordPath, { method: "DELETE", body: { version: 2 } })).status, 204);
    const after = (await request(path)).body;
    assert.deepEqual(after.xirr.couponFlows.map((flow: any) => flow.treatment), ["after-valuation"]);
    assert.ok(Math.abs(after.xirr.value - (1000 / 900 - 1) * 100) < 0.0001, "coupon rate alone never creates income");
    assert.deepEqual((await db.select().from(equityHoldings).where(eq(equityHoldings.id, id)))[0], original);
    assert.deepEqual(await db.select().from(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantA)), banksBefore);
  }
});

test("a linked full bond sale removes its stale statement mark from current values without deleting history", async () => {
  const advisor = await request("/api/lrs/advisors", { method: "POST", body: { name: `${TAG}-bond-exit` } });
  assert.equal(advisor.status, 201);
  const created = await request("/api/lrs/entries", { method: "POST", body: {
    ...entryBody("BONDS & DEBENTURES", ownerA, `${TAG}-exited-bond`, 19_532_750, advisor.body.id),
    currency: "INR", quantity: 200, purchaseValue: 16_798_018, avgCost: 83_990.09,
    marketPrice: 97_663.75, valuationDate: "2026-06-30",
  } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  // Imported bond has an INR-wrapped statement mark but USD-denominated
  // history, like legacy Wealth Register records.
  const [stored] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, id));
  await db.update(equityHoldings).set({
    rawRowJson: { ...(stored.rawRowJson as Record<string, unknown> || {}), investmentCurrency: "USD", valuationDate: "2026-06-30" },
  }).where(eq(equityHoldings.id, id));
  const path = `/api/lrs/entries/${id}/history`;
  const headlinePath = `/api/lrs/headline?advisorId=${advisor.body.id}`;
  const before = await request(headlinePath);
  assert.equal(before.body.totalValueInr, 19_532_750);
  assert.equal(before.body.nativeValueReviewCount, 1);
  const foreignBefore = await request("/api/portfolios/foreign-summary");
  assert.equal(foreignBefore.status, 200);
  const beforeRow = (await request("/api/portfolios/lrs-holdings")).body.find((row: any) => row.id === id);
  assert.equal(beforeRow?.nativeCurrentValue, null);
  assert.match(beforeRow?.nativeValueReviewReason, /INR-only statement value/);
  const buy = await request(path, { method: "POST", body: {
    action: "BUY", tradeDate: "2023-03-22", currency: "USD", quantity: 200, price: 102.133, fees: 0,
  } });
  assert.equal(buy.status, 201, JSON.stringify(buy.body));
  const partial = await request(path, { method: "POST", body: {
    action: "SELL", tradeDate: "2026-08-04", currency: "USD", quantity: 100, price: 99.54, fees: 0,
  } });
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  assert.equal((await request("/api/portfolios/lrs-holdings")).body.find((row: any) => row.id === id)?.currentValueInr, 19_532_750,
    "partial bond exits cannot scale face-value statement marks");
  const rest = await request(path, { method: "POST", body: {
    action: "SELL", tradeDate: "2026-08-04", currency: "USD", quantity: 100, price: 99.54, fees: 0,
  } });
  assert.equal(rest.status, 201, JSON.stringify(rest.body));
  assert.equal((await request("/api/portfolios/lrs-holdings")).body.some((row: any) => row.id === id), false);
  assert.equal((await request(headlinePath)).body.totalValueInr, 0);
  const foreignAfter = await request("/api/portfolios/foreign-summary");
  assert.equal(foreignAfter.status, 200);
  assert.ok(Math.abs(foreignBefore.body.knownValueInr - foreignAfter.body.knownValueInr - 19_532_750) < 0.01,
    "the compatibility summary must remove the same exited bond as the current register");
  assert.equal((await request(path)).body.transactions.filter((row: any) => row.action === "SELL").length, 2);
  const removed = await request(`${path}/${rest.body.transaction.id}`, { method: "DELETE", body: { version: 1 } });
  assert.equal(removed.status, 204);
  assert.equal((await request("/api/portfolios/lrs-holdings")).body.some((row: any) => row.id === id), true);
  assert.equal((await request(headlinePath)).body.totalValueInr, 19_532_750);
});

test("reversed imported security sale does not leave its linked cash companion in LRS XIRR", async () => {
  const holdingName = `${TAG}-reversed-linked-settlement`;
  const created = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("ORDINARY SHARES", ownerA, holdingName, 40_000),
      purchaseDate: "2021-06-16",
      valuationDate: "2027-08-25",
      quantity: 125,
      avgCost: 130.445,
      marketPrice: 320,
      purchaseValue: 32_611.25,
    },
  });
  assert.equal(created.status, 201);
  const holdingId = created.body.id as string;
  const [holding] = await db.select().from(equityHoldings)
    .where(eq(equityHoldings.id, holdingId));
  const [snapshot] = await db.select().from(snapshots)
    .where(eq(snapshots.id, holding.snapshotId));
  const sourceFileHash = `${TAG}-synthetic-apple-source`;
  const linkedEventId = `${TAG}-synthetic-sale-event`;
  const common = {
    tenantId: tenantA,
    portfolioId: snapshot.portfolioId,
    portfolioType: "FOREIGN_STOCKS",
    entityId: ownerA,
    name: holdingName,
    currency: "USD",
    appliedHoldingId: holdingId,
    entryMode: "HISTORY_ONLY",
    sourceReference: sourceFileHash,
    sourceFileHash,
  } as const;
  const [buy, manualSale, importedSale] = await db.insert(tradeTransactions).values([
    {
      ...common, action: "BUY", quantity: 250, price: 130.445,
      amount: 32_611.25, tradeDate: "2021-06-16",
    },
    {
      ...common, action: "SELL", quantity: 125, price: 310.95,
      amount: 38_868.75, tradeDate: "2025-08-25",
    },
    {
      ...common, action: "SELL", quantity: 125, price: 310.95,
      amount: 38_868.75, signedCashAmount: 38_809.64,
      tradeDate: "2026-08-25", valueDate: "2026-08-26",
      linkedEventId, legKind: "SECURITY", parserVersion: "dbs-synthetic-v1",
    },
  ]).returning();
  const [reversal, cashCompanion] = await db.insert(tradeTransactions).values([
    {
      ...common, action: "BUY", quantity: 125, price: 310.95,
      amount: -38_868.75, signedCashAmount: -38_809.64,
      tradeDate: "2026-08-25", valueDate: "2026-08-26",
      linkedEventId, legKind: "SECURITY", parserVersion: "dbs-synthetic-v1",
      reversalOfTransactionId: importedSale.id,
      reversalReason: "Synthetic explicit reversal",
    },
    {
      ...common, action: "SELL", quantity: 0, price: null,
      amount: 38_809.64, signedCashAmount: 38_809.64,
      tradeDate: "2026-08-26", valueDate: "2026-08-26",
      linkedEventId, legKind: "CASH", parserVersion: "dbs-synthetic-v1",
    },
  ]).returning();
  const sourceIds = [buy.id, manualSale.id, importedSale.id, reversal.id, cashCompanion.id];
  const sourceRowsBefore = await db.select().from(tradeTransactions)
    .where(inArray(tradeTransactions.id, sourceIds));

  const performance = await request(`/api/holdings/${holdingId}/performance`);
  assert.equal(performance.status, 200);
  assert.equal(performance.body.calculationStatus, "ok");
  assert.equal(typeof performance.body.calculatedXirr, "number");
  assert.equal(Number.isFinite(performance.body.calculatedXirr), true);
  assert.equal(performance.body.diagnostic.storedVersionCount, 5);
  assert.equal(performance.body.diagnostic.currentVersionCount, 2);
  assert.equal(performance.body.diagnostic.cashFlowCount, 2);
  assert.deepEqual(performance.body.diagnostic.cashFlows, [
    { date: "2021-06-16", amount: -32_611.25 },
    { date: "2025-08-25", amount: 38_868.75 },
  ]);

  const currentLrs = await request("/api/portfolios/lrs-holdings");
  assert.equal(currentLrs.status, 200);
  const currentHolding = currentLrs.body.find((row: any) => row.id === holdingId);
  assert.ok(currentHolding);
  assert.equal(currentHolding.quantity, 125);
  const history = await request(`/api/lrs/entries/${holdingId}/history`);
  assert.equal(history.status, 200);
  const effectiveManualSale = history.body.transactions
    .find((row: any) => row.id === manualSale.id);
  assert.ok(effectiveManualSale);
  assert.equal(effectiveManualSale.tradeDate, "2025-08-25");

  const sourceRowsAfter = await db.select().from(tradeTransactions)
    .where(inArray(tradeTransactions.id, sourceIds));
  assert.deepEqual(
    new Map(sourceRowsAfter.map((row) => [row.id, row])),
    new Map(sourceRowsBefore.map((row) => [row.id, row])),
    "all original ledger and reversal evidence remains persisted unchanged",
  );
});

test("LRS list, headline and category share a read, and committed edits invalidate it", async () => {
  const created = await request("/api/lrs/entries", {
    method: "POST",
    body: {
      ...entryBody("BANK CASH", ownerA, `${TAG}-shared-read`, 50),
      currency: "INR",
    },
  });
  assert.equal(created.status, 201);
  const holdingId = created.body.id;
  await advanceWorkspaceRevision(tenantB);
  const originalLedgerRead = storage.getTradeTransactions;
  let ledgerReads = 0;
  storage.getTradeTransactions = function (...args) {
    ledgerReads++;
    return originalLedgerRead.apply(this, args);
  };
  try {
    const [list, headline] = await Promise.all([
      request("/api/portfolios/lrs-holdings"),
      request(`/api/lrs/headline?entityIds=${ownerA}&investmentType=BANK%20CASH`),
    ]);
    assert.equal(list.status, 200);
    assert.equal(headline.status, 200);
    const cashRows = list.body.filter((row: any) => row.investmentType === "BANK CASH");
    const expected = calculateAuthoritativeLrsHeadline(cashRows, {
      entityIds: new Set([ownerA]), includeUnassigned: false,
    });
    assert.equal(headline.body.totalValueInr, expected.valueInr);
    assert.equal(list.body.find((row: any) => row.id === holdingId).currentValue, 50);
    const category = await request(`/api/lrs/category-xirr?entityIds=${ownerA}&investmentType=BANK%20CASH`);
    assert.equal(category.status, 200);
    assert.equal(ledgerReads, 1, "three endpoint consumers must build the authoritative holdings only once");

    const otherTenant = await request("/api/portfolios/lrs-holdings", { user: "b" });
    assert.equal(otherTenant.status, 200);
    assert.ok(!otherTenant.body.some((row: any) => row.id === holdingId));
    assert.equal(ledgerReads, 2, "another tenant cannot reuse the first tenant's read");

    const edited = await request(`/api/lrs/entries/${holdingId}`, {
      method: "PATCH", body: { currentValue: 60, marketPrice: 6 },
    });
    assert.equal(edited.status, 200);
    const refreshed = await request("/api/portfolios/lrs-holdings");
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.find((row: any) => row.id === edited.body.id).currentValue, 60);
    assert.ok(!refreshed.body.some((row: any) => row.id === holdingId), "the superseded manual version stays hidden");
    assert.equal(ledgerReads, 3, "the successful write must invalidate even a still-warm cache");
  } finally {
    storage.getTradeTransactions = originalLedgerRead;
  }
});

test("LRS exposes verified Nasdaq chart links for statement ISINs without repricing holdings", async () => {
  const [portfolio] = await db.insert(portfolios).values({
    name: `${TAG}-lrs-chart-links`, type: "FOREIGN_STOCKS",
    tenantId: tenantA, userId: userA, entityId: ownerA, currency: "USD",
  }).returning();
  const [statement] = await db.insert(snapshots).values({
    portfolioId: portfolio.id, asOfDate: "2026-10-31",
    evidenceKind: "DBS_RECONCILED", sourceName: "DBS Investment Statement:chart fixtures",
  }).returning();
  const examples = [
    { name: "Broadcom Inc", code: "AVGO UW", isin: "US11135F1012", chart: "AVGO" },
    { name: "AXT Inc", code: "AXTI UQ", isin: "US00246W1036", chart: "AXTI" },
    { name: "Rocket Lab Corp", code: "RKLB UR", isin: "US7731211089", chart: "RKLB" },
    { name: "SoFi Technologies Inc", code: "SOFI UW", isin: "US83406F1021", chart: "SOFI" },
    { name: "Unverified code", code: "AVGO UW", isin: null, chart: null },
    { name: "Conflicting identifier", code: "AVGO UW", isin: "US11135F1012", savedIsin: "US0000000000", chart: null },
    { name: "Unlisted share", code: "AVGO UW", isin: "US11135F1012", savedTicker: "AVGO-UNLISTED", chart: null },
  ];
  const fixtures = await db.insert(equityHoldings).values(examples.map(row => ({
    snapshotId: statement.id, entityId: ownerA, companyName: `Ordinary Share, Issuer: ${row.name}`,
    ticker: row.savedTicker ?? null, isin: row.savedIsin ?? null, currency: "USD",
    rawRowJson: { ISIN: row.isin, securityCode: row.code, nativeCurrency: "USD" },
    quantity: 10, marketPrice: 25, purchaseValue: 200, currentValue: 250,
  }))).returning();
  await advanceWorkspaceRevision(tenantA);

  const list = await request("/api/portfolios/lrs-holdings");
  assert.equal(list.status, 200);
  for (const [index, fixture] of fixtures.entries()) {
    const row = list.body.find((item: any) => item.id === fixture.id);
    assert.ok(row, examples[index].name);
    assert.equal(row.priceChartTicker, examples[index].chart, examples[index].name);
    assert.equal(row.ticker, fixture.ticker);
    assert.equal(row.marketPrice, 25);
    assert.equal(row.purchaseValue, 200);
    assert.equal(row.currentValue, 250);
    assert.equal(row.liveRepriced, undefined);
  }
  const after = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, statement.id));
  assert.deepEqual(new Map(after.map(row => [row.id, row])), new Map(fixtures.map(row => [row.id, row])));
});

test("batched LRS holdings keep the latest eligible statement for each owner", async () => {
  const [secondOwner] = await db.insert(entities).values({
    name: `${TAG}-joint-owner`, tenantId: tenantA, userId: userA,
  }).returning();
  const [portfolio] = await db.insert(portfolios).values({
    name: `${TAG}-batched-statements`, type: "FOREIGN_STOCKS",
    tenantId: tenantA, userId: userA, currency: "INR",
  }).returning();
  const statements = await db.insert(snapshots).values([
    ...Array.from({ length: 12 }, (_, index) => ({
      portfolioId: portfolio.id, asOfDate: `2025-${String(index + 1).padStart(2, "0")}-28`,
      evidenceKind: "DBS_RECONCILED", sourceName: `DBS Investment Statement:historical-${index}`,
    })),
    { portfolioId: portfolio.id, asOfDate: "2026-01-31", evidenceKind: "DBS_RECONCILED", sourceName: "DBS Investment Statement:owner-a" },
    { portfolioId: portfolio.id, asOfDate: "2026-02-28", evidenceKind: "HISTORY_ONLY", sourceName: "DBS Investment Statement:history-only" },
    { portfolioId: portfolio.id, asOfDate: "2026-03-31", evidenceKind: "DBS_RECONCILED", sourceName: "DBS Investment Statement:empty" },
  ]).returning();
  const source = await db.insert(equityHoldings).values(statements.slice(0, -1).map((statement, index) => ({
    snapshotId: statement.id, entityId: index === 11 ? secondOwner.id : ownerA,
    companyName: `${TAG}-synthetic-holding-${index}`, currency: "INR",
    quantity: 1, purchaseValue: 50, currentValue: 100 + index,
  }))).returning();
  await advanceWorkspaceRevision(tenantA);

  const list = await request("/api/portfolios/lrs-holdings");
  assert.equal(list.status, 200);
  const rows = list.body.filter((row: any) => row.portfolioId === portfolio.id);
  assert.deepEqual(rows.map((row: any) => [row.id, row.currentValueInr]).sort(), [
    [source[11].id, 111], [source[12].id, 112],
  ].sort());
  const scoped = await request(`/api/lrs/headline?entityIds=${secondOwner.id}`);
  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.totalValueInr, 111);
});
