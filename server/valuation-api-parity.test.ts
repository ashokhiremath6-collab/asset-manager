// Requires the normal development test database schema.
//
// This is intentionally an API-consumer test rather than a pure valuation test.
// It seeds one synthetic tenant, serves the real route handlers over HTTP, and
// compares the values/date marks exposed by the current-holdings, dashboard,
// family, LRS, foreign-summary, and MF-consolidated consumers.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  entities,
  equityHoldings,
  familyGroupMembers,
  familyGroups,
  bankCashAccounts,
  bankCashBalances,
  bankCashStatementImports,
  holdingCorrections,
  lrsEntryMetadata,
  portfolios,
  snapshots,
  systemCache,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";
import { currentIstIsoDate } from "@shared/ist-date";
import { dashboardAssetClassLabel } from "@shared/dashboard-bridge";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { quoteDate } from "./daily-quote";
import { setAmfiNavPersistence } from "./mf-data";
import { advanceWorkspaceRevision } from "./workspace-updates";
import { storage } from "./storage";
import { clearDatedFxCacheForTests, getDatedFxRate } from "./dated-fx";

const TAG = `valuation-api-parity-${process.pid}-${Date.now()}`;
const USD_INR = 85;
const AAPL_PRICE = 200;
const GOOGL_PRICE = 150;
const META_PRICE = 500;
const AMZN_PRICE = 400;
const MF_NAV = 42;
const MF_ISIN = "INF123456789";

let server: Server | undefined;
let baseUrl = "";
let userId = "";
let tenantId = "";
let ownerAId = "";
let ownerBId = "";
let familyGroupAId = "";
let familyGroupBId = "";
let directPortfolioId = "";
let directSnapshotId = "";
let directHoldingId = "";
let ownerBPortfolioId = "";
let ownerBSnapshotId = "";
let mfPortfolioId = "";
let mfSnapshotId = "";
let foreignPortfolioId = "";
let foreignSnapshotId = "";
let historicalSnapshotId = "";
let historicalHoldingId = "";
let foreignHoldingIds: string[] = [];
let quoteMarketDateForTest = "";
let usdBankAccountId = "";
let cadBankAccountId = "";
const testPrincipals = new Map<string, string>();

function isoDaysBefore(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function amfiDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(date.getUTCDate()).padStart(2, "0")}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

function approx(actual: unknown, expected: number, label: string): void {
  assert.equal(typeof actual, "number", `${label} should be numeric`);
  assert.ok(Math.abs(Number(actual) - expected) < 1e-6, `${label}: expected ${expected}, got ${actual}`);
}

async function request(path: string): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`);
  const text = await response.text();
  let body: any = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return {
    status: response.status,
    body,
  };
}

test("bounded Portfolio Health uses the exact scoped Dashboard basis and preserves its saved report", async () => {
  for (const scope of [`entityIds=${ownerAId}`, `entityIds=${ownerBId}`]) {
    const dashboard = await request(`/api/dashboard?${scope}`);
    assert.equal(dashboard.status, 200);
    assert.equal(dashboard.body.healthEvidence, undefined, "internal position evidence must not enlarge public Dashboard payloads");
    const response = await fetch(`${baseUrl}/api/ai-insights/generate?${scope}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "portfolio_health" }),
    });
    assert.equal(response.status, 200);
    const frames = (await response.text()).split("\n").filter(line => line.startsWith("data: "))
      .map(line => JSON.parse(line.slice(6)));
    const metadata = frames.find(frame => frame.healthReport);
    const done = frames.find(frame => frame.done);
    assert.ok(done?.insightId, "the completed assessment must be saved");
    try {
      assert.equal(metadata.valuationBasis.totalValueInr, dashboard.body.totalValue);
      assert.deepEqual(Object.fromEntries(metadata.valuationBasis.assetClasses.map((row: any) => [row.name, row.valueInr])),
        dashboard.body.typeBreakdown);
      assert.equal(metadata.healthReport.checks.length, 6);
      assert.equal(metadata.healthReport.observations.length, 3);
      assert.ok(metadata.healthReport.actions.length <= 3);
      assert.ok(metadata.healthReport.overlap.stocks.length <= 5);
      assert.ok(metadata.healthReport.overlap.sectors.length <= 3);
      for (const row of metadata.healthReport.overlap.stocks) {
        approx(row.allocationPct, row.valueInr / dashboard.body.totalValue * 100, "whole-portfolio denominator");
        approx(row.contributions.reduce((sum: number, part: any) => sum + part.valueInr, 0), row.valueInr, "source sum");
      }
      const history = await request("/api/ai-insights");
      const saved = history.body.find((row: any) => row.id === done.insightId);
      assert.deepEqual(saved.context.healthReport, metadata.healthReport);
      assert.equal(saved.context.valuationBasis.totalValueInr, dashboard.body.totalValue);
    } finally {
      await fetch(`${baseUrl}/api/ai-insights/${done.insightId}`, { method: "DELETE" });
    }
  }
});

before(async () => {
  // Fixed weekday after the prior US close. These are completed-close parity
  // tests, not intraday/calendar tests; never write synthetic global DB feeds.
  mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-10-23T12:00:00.000Z"),
  });
  const now = new Date("2026-10-22T21:30:00.000Z");
  const quoteObservedAt = now.toISOString();
  const quoteMarketDate = quoteDate(
    { price: 1, currency: "USD", observedAt: quoteObservedAt },
    "AAPL",
  );
  assert.ok(quoteMarketDate, "synthetic quote must have a market date");
  quoteMarketDateForTest = quoteMarketDate;
  const utcDate = now.toISOString().slice(0, 10);
  const istDate = currentIstIsoDate();
  const staleObservedAt = new Date(now.getTime() - 10 * 86_400_000).toISOString();

  const quoteSnapshot = {
    resolverVersion: 14,
    marketDate: istDate,
    attemptedMarketDate: istDate,
    completedMarketDate: istDate,
    refreshedAt: quoteObservedAt,
    expectedSymbols: ["AAPL", "GOOGL", "META", "AMZN", "USDINR=X"],
    quotes: {
      AAPL: {
        price: AAPL_PRICE, currency: "USD", source: "yahoo",
        observedAt: quoteObservedAt, priceBasis: "completed-close",
      },
      GOOGL: {
        price: GOOGL_PRICE, currency: "USD", source: "yahoo",
        observedAt: quoteObservedAt, priceBasis: "completed-close",
      },
      // The undated quote is deliberately present in the persisted cache. The
      // dated current snapshot must retain its statement value instead.
      META: {
        price: META_PRICE, currency: "USD", source: "yahoo",
      },
      // This quote is older than the current statement evidence and must also
      // fall back to the stored value.
      AMZN: {
        price: AMZN_PRICE, currency: "USD", source: "yahoo",
        observedAt: staleObservedAt,
      },
      "USDINR=X": {
        price: USD_INR, currency: "INR", source: "yahoo",
        priceBasis: "completed-close",
        // Keep the dated INR close on the same market date as the equity
        // close. The persisted FX resolver validates the date, not intraday
        // timestamp, and this avoids a timezone-boundary false "stale" mark.
        observedAt: `${quoteMarketDate}T12:00:00.000Z`,
      },
    },
  };
  const getSystemCache = storage.getSystemCache.bind(storage);
  mock.method(storage, "getSystemCache", async (key: string) =>
    key === "daily_market_close_quotes"
      ? { key, value: JSON.stringify(quoteSnapshot), updatedAt: new Date() }
      : getSystemCache(key));
  clearDatedFxCacheForTests();
  const fxDates = [isoDaysBefore(quoteMarketDate, 1), quoteMarketDate, istDate];
  for (const currency of ["USD", "CAD"]) {
    await getDatedFxRate(currency, istDate, {
      fetcher: async () => Response.json({ chart: { result: [{
        meta: { symbol: `${currency}INR=X`, currency: "INR", exchangeTimezoneName: "Europe/London" },
        timestamp: currency === "USD" ? fxDates.map(date => Date.parse(`${date}T12:00:00Z`) / 1000) : [],
        indicators: { quote: [{ close: currency === "USD" ? fxDates.map(() => USD_INR) : [] }] },
      }] } }),
    });
  }

  // MF page requests use persisted AMFI data and never contact AMFI. This
  // synthetic entry matches by ISIN, which exercises the same route overlay as
  // a real NAVAll.txt row without adding production data or making network I/O.
  setAmfiNavPersistence({
    load: async () => ({
      "900001": {
        nav: MF_NAV,
        date: amfiDate(utcDate),
        schemeName: `${TAG} Growth Fund - Regular Plan - Growth`,
        isinGrowth: MF_ISIN,
        isinDiv: null,
      },
    }),
    save: async () => {},
  });

  const [user] = await db.insert(users).values({
    username: `${TAG}-user`,
    password: "test-only",
  }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({
    name: TAG,
    slug: TAG,
    status: "active",
  }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({
    tenantId,
    userId,
    role: "owner",
    status: "active",
  });

  const [ownerA, ownerB] = await db.insert(entities).values([
    { name: `${TAG}-owner-a`, tenantId, userId },
    { name: `${TAG}-owner-b`, tenantId, userId },
  ]).returning();
  ownerAId = ownerA.id;
  ownerBId = ownerB.id;
  const [groupA, groupB] = await db.insert(familyGroups).values([
    { tenantId, name: `${TAG}-family-a` },
    { tenantId, name: `${TAG}-family-b` },
  ]).returning();
  familyGroupAId = groupA.id;
  familyGroupBId = groupB.id;
  await db.insert(familyGroupMembers).values([
    { tenantId, groupId: familyGroupAId, entityName: ownerA.name },
    { tenantId, groupId: familyGroupBId, entityName: ownerB.name },
  ]);

  // Keep one dated convertible foreign balance and one deliberately
  // unconvertible balance under owner A. The latter must be excluded rather
  // than converted with a fabricated/default rate, and must not make an
  // unrelated owner scope incomplete.
  const [usdBankAccount, cadBankAccount] = await db.insert(bankCashAccounts).values([
    {
      tenantId,
      entityId: ownerAId,
      bankName: `${TAG} USD Bank`,
      accountType: "SAVINGS",
      currency: "USD",
      source: "synthetic_test",
      createdBy: userId,
    },
    {
      tenantId,
      entityId: ownerAId,
      bankName: `${TAG} CAD Bank Missing FX`,
      accountType: "SAVINGS",
      currency: "CAD",
      source: "synthetic_test",
      createdBy: userId,
    },
  ]).returning();
  usdBankAccountId = usdBankAccount.id;
  cadBankAccountId = cadBankAccount.id;
  await db.insert(bankCashBalances).values([
    {
      tenantId,
      accountId: usdBankAccountId,
      balanceDate: quoteMarketDate,
      latestBalance: "100.00",
      source: "synthetic_test",
    },
    {
      tenantId,
      accountId: cadBankAccountId,
      balanceDate: quoteMarketDate,
      latestBalance: "50.00",
      source: "synthetic_test",
    },
  ]);

  const [directPortfolio] = await db.insert(portfolios).values({
    name: `${TAG}-direct-a`,
    type: "DIRECT_EQUITY",
    currency: "USD",
    market: "US",
    tenantId,
    userId,
    entityId: ownerAId,
    familyGroupId: familyGroupAId,
  }).returning();
  directPortfolioId = directPortfolio.id;
  const [ownerBPortfolio] = await db.insert(portfolios).values({
    name: `${TAG}-direct-b`,
    type: "DIRECT_EQUITY",
    currency: "USD",
    market: "US",
    tenantId,
    userId,
    entityId: ownerBId,
    familyGroupId: familyGroupBId,
  }).returning();
  ownerBPortfolioId = ownerBPortfolio.id;
  const [mfPortfolio] = await db.insert(portfolios).values({
    name: `${TAG}-mutual-fund`,
    type: "MUTUAL_FUND",
    currency: "INR",
    market: "India",
    tenantId,
    userId,
    entityId: ownerAId,
    familyGroupId: familyGroupAId,
  }).returning();
  mfPortfolioId = mfPortfolio.id;
  const [foreignPortfolio] = await db.insert(portfolios).values({
    name: `${TAG}-lrs`,
    type: "FOREIGN_STOCKS",
    currency: "USD",
    market: "US",
    tenantId,
    userId,
    entityId: ownerAId,
    familyGroupId: familyGroupAId,
  }).returning();
  foreignPortfolioId = foreignPortfolio.id;

  const [directSnapshot] = await db.insert(snapshots).values({
    portfolioId: directPortfolioId,
    asOfDate: quoteMarketDate,
    evidenceKind: "CURRENT",
    totalValue: 100,
  }).returning();
  directSnapshotId = directSnapshot.id;
  const [ownerBSnapshot] = await db.insert(snapshots).values({
    portfolioId: ownerBPortfolioId,
    asOfDate: quoteMarketDate,
    evidenceKind: "CURRENT",
    totalValue: 20,
  }).returning();
  ownerBSnapshotId = ownerBSnapshot.id;
  const [mfSnapshot] = await db.insert(snapshots).values({
    portfolioId: mfPortfolioId,
    asOfDate: utcDate,
    evidenceKind: "CURRENT",
    totalValue: 100,
  }).returning();
  mfSnapshotId = mfSnapshot.id;
  const [foreignSnapshot] = await db.insert(snapshots).values({
    portfolioId: foreignPortfolioId,
    asOfDate: quoteMarketDate,
    evidenceKind: "CURRENT",
    totalValue: 1_432,
  }).returning();
  foreignSnapshotId = foreignSnapshot.id;

  const [directHolding] = await db.insert(equityHoldings).values({
    snapshotId: directSnapshotId,
    entityId: ownerAId,
    companyName: `${TAG} Apple`,
    ticker: "AAPL",
    market: "US",
    currency: "USD",
    quantity: 3,
    avgCost: 30,
    purchaseValue: 100,
    marketPrice: 30,
    currentValue: 100,
  }).returning();
  directHoldingId = directHolding.id;
  await db.insert(equityHoldings).values({
    snapshotId: ownerBSnapshotId,
    entityId: ownerBId,
    companyName: `${TAG} Apple B`,
    ticker: "AAPL",
    market: "US",
    currency: "USD",
    quantity: 1,
    avgCost: 20,
    purchaseValue: 20,
    marketPrice: 20,
    currentValue: 20,
  });
  await db.insert(equityHoldings).values({
    snapshotId: mfSnapshotId,
    entityId: ownerAId,
    companyName: `${TAG} Growth Fund - Regular Plan - Growth`,
    isin: MF_ISIN,
    market: "India",
    currency: "INR",
    quantity: 10,
    avgCost: 10,
    purchaseValue: 100,
    marketPrice: 10,
    currentValue: 100,
    rawRowJson: { isin: MF_ISIN },
  });
  const foreignHoldings = await db.insert(equityHoldings).values([
    {
      snapshotId: foreignSnapshotId,
      entityId: ownerAId,
      companyName: `${TAG} Google`,
      ticker: "GOOGL",
      market: "US",
      currency: "USD",
      quantity: 2,
      avgCost: 50,
      purchaseValue: 100,
      marketPrice: 50,
      currentValue: 100,
    },
    {
      snapshotId: foreignSnapshotId,
      entityId: ownerAId,
      companyName: `${TAG} Meta undated`,
      ticker: "META",
      market: "US",
      currency: "USD",
      quantity: 1,
      avgCost: 100,
      purchaseValue: 222,
      marketPrice: 222,
      currentValue: 222,
    },
    {
      snapshotId: foreignSnapshotId,
      entityId: ownerAId,
      companyName: `${TAG} Amazon stale`,
      ticker: "AMZN",
      market: "US",
      currency: "USD",
      quantity: 1,
      avgCost: 100,
      purchaseValue: 333,
      marketPrice: 333,
      currentValue: 333,
    },
    {
      snapshotId: foreignSnapshotId,
      entityId: ownerAId,
      companyName: `${TAG} Manual LRS`,
      market: "US",
      currency: "USD",
      quantity: 1,
      avgCost: 777,
      purchaseValue: 777,
      marketPrice: 777,
      currentValue: 777,
      rawRowJson: { sourceKind: "manual" },
    },
  ]).returning();
  foreignHoldingIds = foreignHoldings.map((holding) => holding.id);

  // A quantity-only correction must flow through every current consumer while
  // still allowing the verified quote to replace the stored market value.
  await db.insert(holdingCorrections).values({
    tenantId,
    holdingFamily: "equity_holding",
    holdingId: foreignHoldingIds[0],
    correctionMode: "OVERLAY",
    version: 1,
    beforeValues: { quantity: 2 },
    afterValues: { quantity: 3 },
    reason: `${TAG} corrected units`,
    actorUserId: userId,
  });
  await db.insert(lrsEntryMetadata).values({
    tenantId,
    holdingId: foreignHoldingIds[3],
    investmentType: "PUBLIC STOCK",
    isManualEntry: true,
    valuationDate: utcDate,
    notes: `${TAG} manual authority`,
  });

  // A historical source in the same portfolio is deliberately excluded from
  // live overlays. It proves the report/current-holdings route respects source
  // evidence rather than relabelling old evidence as today's market value.
  const [historicalSnapshot] = await db.insert(snapshots).values({
    portfolioId: directPortfolioId,
    asOfDate: isoDaysBefore(quoteMarketDate, 1),
    evidenceKind: "HISTORY_ONLY",
    totalValue: 90,
  }).returning();
  historicalSnapshotId = historicalSnapshot.id;
  const [historicalHolding] = await db.insert(equityHoldings).values({
    snapshotId: historicalSnapshotId,
    entityId: ownerAId,
    companyName: `${TAG} historical Apple`,
    ticker: "AAPL",
    market: "US",
    currency: "USD",
    quantity: 9,
    purchaseValue: 90,
    marketPrice: 10,
    currentValue: 90,
  }).returning();
  historicalHoldingId = historicalHolding.id;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: testPrincipals.get(req.get("x-test-principal") || "") || userId, username: `${TAG}-user`, password: "test-only" };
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
  try {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server!.close(error => error ? reject(error) : resolve()));
    }

    // Restore the process-global test hooks as far as the public API permits.
    // fetchAmfiCurrentNavs has no exported cache invalidator; test files run in
    // isolated workers, while the persistence loader is reset for any later
    // caller in this worker.
    setAmfiNavPersistence({ load: async () => null, save: async () => {} });

    if (tenantId) {
      await db.delete(systemCache).where(eq(systemCache.key, `workspace-data-revision:v1:${tenantId}`));
      await db.delete(systemCache).where(eq(systemCache.key, `dashboard_classification_result:${tenantId}`));
      await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
      await db.delete(lrsEntryMetadata).where(eq(lrsEntryMetadata.tenantId, tenantId));
      // Bank balances/imports are children of accounts and must be removed
      // before accounts, entities, and the tenant.
      await db.delete(bankCashStatementImports).where(eq(bankCashStatementImports.tenantId, tenantId));
      await db.delete(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantId));
      await db.delete(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
    }

    // Do not rely on a hand-maintained holding-id list here. A failed setup or
    // a later fixture addition must never leave a snapshot child behind and
    // block snapshot deletion with an FK error.
    const ownedPortfolioRows = tenantId
      ? await db.select({ id: portfolios.id }).from(portfolios)
        .where(eq(portfolios.tenantId, tenantId))
      : [];
    const ownedPortfolioIds = ownedPortfolioRows.map(row => row.id);
    const ownedSnapshotRows = ownedPortfolioIds.length
      ? await db.select({ id: snapshots.id }).from(snapshots)
        .where(inArray(snapshots.portfolioId, ownedPortfolioIds))
      : [];
    const ownedSnapshotIds = ownedSnapshotRows.map(row => row.id);
    if (ownedSnapshotIds.length) {
      await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, ownedSnapshotIds));
      await db.delete(snapshots).where(inArray(snapshots.id, ownedSnapshotIds));
    }
    if (ownedPortfolioIds.length) {
      await db.delete(portfolios).where(inArray(portfolios.id, ownedPortfolioIds));
    }
    if (tenantId) await db.delete(familyGroupMembers).where(eq(familyGroupMembers.tenantId, tenantId));
    const groupIds = [familyGroupAId, familyGroupBId].filter(Boolean);
    if (groupIds.length) await db.delete(familyGroups).where(inArray(familyGroups.id, groupIds));
    if (tenantId) await db.delete(entities).where(eq(entities.tenantId, tenantId));
    if (tenantId) await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
    if (tenantId) await db.delete(tenants).where(eq(tenants.id, tenantId));
    if (userId) await db.delete(users).where(eq(users.id, userId));
  } finally {
    // Fixture feeds exist only in this process, including on cleanup failure.
    mock.restoreAll();
    clearDatedFxCacheForTests();
  }
});

after(() => mock.timers.reset());

test("current holdings, dashboard, family, and report consumers share dated stock/MF marks", async () => {
  const currentHoldings = await request(`/api/snapshots/${directSnapshotId}/holdings`);
  assert.equal(currentHoldings.status, 200);
  const currentStock = currentHoldings.body.find((holding: any) => holding.id === directHoldingId);
  assert.ok(currentStock);
  approx(currentStock.currentValue, 3 * AAPL_PRICE, "current stock native value");
  approx(currentStock.currentValueInr, 3 * AAPL_PRICE * USD_INR, "current stock INR value");
  assert.equal(currentStock.valuation.source, "market-close");
  assert.equal(currentStock.valuation.asOfDate, quoteMarketDateForTest);

  const mf = await request("/api/portfolios/mf-consolidated");
  assert.equal(mf.status, 200);
  const mfHolding = mf.body.holdings.find((holding: any) => holding.isin === MF_ISIN);
  assert.ok(mfHolding);
  approx(mfHolding.currentValue, 10 * MF_NAV, "MF units multiplied by NAV");
  assert.equal(mfHolding.marketPrice, MF_NAV);
  assert.equal(mfHolding.performance.valuation.source, "nav");
  assert.equal(mfHolding.performance.valuation.asOfDate, quoteMarketDateForTest);
  assert.equal(mf.body.navFreshness.liveHoldings, 1);
  approx(mf.body.totalValue, 10 * MF_NAV, "MF consolidated total");

  const bankCash = await request("/api/bank-cash");
  assert.equal(bankCash.status, 200);
  const usdBank = bankCash.body.find((row: any) => row.id === usdBankAccountId);
  const cadBank = bankCash.body.find((row: any) => row.id === cadBankAccountId);
  assert.ok(usdBank);
  assert.ok(cadBank);
  approx(Number(usdBank.latestBalance), 100, "dated USD bank balance");
  assert.equal(usdBank.balanceDate, quoteMarketDateForTest);
  approx(Number(cadBank.latestBalance), 50, "undated-FX CAD bank balance");
  assert.equal(cadBank.balanceDate, quoteMarketDateForTest);

  const dashboard = await request("/api/dashboard");
  assert.equal(dashboard.status, 200);
  approx(dashboard.body.totalValue,
    Object.values(dashboard.body.typeBreakdown).reduce<number>((sum, value) => sum + Number(value), 0),
    "Dashboard only sums valued asset-class contributions");
  approx(dashboard.body.totalValue,
    dashboard.body.portfolioBreakdown.reduce((sum: number, row: any) => sum + row.valueInr, 0),
    "Dashboard constituent portfolio values reconcile to the same headline");
  approx(dashboard.body.totalValue, 51_000 + 17_000 + 420 + 151_470 + 8_500, "dashboard total INR");
  approx(dashboard.body.typeBreakdown["Direct Equity"], 68_000, "dashboard direct equity subtotal");
  approx(dashboard.body.typeBreakdown["Mutual Funds"], 420, "dashboard MF subtotal");
  approx(dashboard.body.typeBreakdown.LRS, 151_470, "dashboard LRS subtotal");
  approx(dashboard.body.typeBreakdown["Bank Cash"], 8_500, "dashboard dated USD bank cash");
  assert.equal(dashboard.body.valuationComplete, false);
  assert.ok(dashboard.body.valuationWarnings.some((warning: string) => /CAD/.test(warning)));
  const bankBreakdown = dashboard.body.portfolioBreakdown.find(
    (row: any) => row.name === "Bank Cash",
  );
  assert.ok(bankBreakdown);
  approx(bankBreakdown.valueInr, 8_500, "dashboard bank cash INR value");
  assert.equal(bankBreakdown.valuationCoverage.total, 2);
  assert.equal(bankBreakdown.valuationCoverage.current, 0, "yesterday's saved bank balance is not today's balance");
  assert.equal(bankBreakdown.valuationCoverage.stale, 1);
  assert.equal(bankBreakdown.valuationCoverage.statement, 2);
  assert.equal(bankBreakdown.valuationCoverage.unavailable, 1);
  const directBreakdown = dashboard.body.portfolioBreakdown.find(
    (row: any) => row.name === `${TAG}-direct-a — ${TAG}-owner-a`,
  );
  assert.ok(directBreakdown);
  approx(directBreakdown.value, 3 * AAPL_PRICE, "dashboard direct native value");
  approx(directBreakdown.valueInr, 3 * AAPL_PRICE * USD_INR, "dashboard direct INR value");
  assert.equal(directBreakdown.valuationSource, "cached");
  assert.equal(directBreakdown.priceDate, currentStock.valuation.asOfDate);

  const family = await request("/api/family-groups/summary");
  assert.equal(family.status, 200);
  const groupA = family.body.groups.find((group: any) => group.id === familyGroupAId);
  const groupB = family.body.groups.find((group: any) => group.id === familyGroupBId);
  assert.ok(groupA);
  assert.ok(groupB);
  approx(groupA.totalCurrent, 211_390, "family owner A total");
  approx(groupB.totalCurrent, 17_000, "family owner B total");
  approx(family.body.knownValueInr, 228_390, "family consolidated total");
  approx(family.body.knownValueInr, dashboard.body.totalValue, "same asset reader owns both headlines");
  assert.deepEqual(family.body.valuationWarnings, dashboard.body.valuationWarnings);
  assert.deepEqual(family.body.valuationCoverage, dashboard.body.valuationCoverage);
  const familyClasses: Record<string, number> = {};
  for (const group of family.body.groups) {
    approx(group.portfolios.reduce((sum: number, row: any) => sum + row.currentValue, 0),
      group.totalCurrent, "owner's portfolio rows sum to its total");
    for (const asset of group.assets) familyClasses[asset.label] = (familyClasses[asset.label] ?? 0) + asset.value;
    assert.ok(group.portfolios.every((row: any) => row.irr === null),
      "unverified owner returns must not be synthesised from percentages or gains");
  }
  for (const [label, value] of Object.entries(dashboard.body.typeBreakdown)) {
    approx(familyClasses[label] ?? 0, Number(value), `${label}: Family and Dashboard class equality`);
  }
  assert.equal(family.body.valuationComplete, false);
  assert.ok(family.body.valuationWarnings.some((warning: string) => /CAD/.test(warning)));
  const familyBankBreakdown = groupA.portfolios.find(
    (portfolio: any) => portfolio.name === "Bank Cash",
  );
  assert.ok(familyBankBreakdown);
  approx(familyBankBreakdown.currentValue, 8_500, "family dated USD bank cash");
  assert.equal(familyBankBreakdown.valuationCoverage.total, 2);
  assert.equal(familyBankBreakdown.valuationCoverage.current, 0);
  assert.equal(familyBankBreakdown.valuationCoverage.stale, 1);
  assert.equal(familyBankBreakdown.valuationCoverage.statement, 2);
  assert.equal(familyBankBreakdown.valuationCoverage.unavailable, 1);

  const ownerADashboard = await request(`/api/dashboard?entityId=${encodeURIComponent(ownerAId)}`);
  assert.equal(ownerADashboard.status, 200);
  approx(ownerADashboard.body.totalValue, 211_390, "owner A dashboard scope");
  assert.equal(ownerADashboard.body.valuationComplete, false);
  assert.ok(ownerADashboard.body.valuationWarnings.some((warning: string) => /CAD/.test(warning)));
  const ownerBDashboard = await request(`/api/dashboard?entityId=${encodeURIComponent(ownerBId)}`);
  assert.equal(ownerBDashboard.status, 200);
  approx(ownerBDashboard.body.totalValue, 17_000, "owner B dashboard scope");
  assert.equal(ownerBDashboard.body.valuationComplete, true);
  assert.deepEqual(ownerBDashboard.body.valuationWarnings, []);
});

test("period performance uses dated sources and separates supported returns from current dashboard value", { timeout: 100_000 }, async () => {
  const today = currentIstIsoDate();
  for (const scope of ["", `&entityIds=${ownerAId}&includeUnassigned=1`, "&entityIds="]) {
    const dashboard = await request(`/api/dashboard?${scope.slice(1)}`);
    const response = await request(`/api/period-performance?startDate=${isoDaysBefore(today, 2)}&endDate=${today}${scope}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const report = response.body;
    assert.equal(report.calculationBasis, "dated-asset-history");
    assert.equal(report.annualised, true);
    if (scope !== "&entityIds=") {
      assert.ok(dashboard.body.totalValue > 0, "a zero fixture cannot establish current-value parity");
      assert.equal(report.valuationSummary.closingBasis, "dashboard");
      approx(report.valuationSummary.total.endValue, dashboard.body.totalValue, "period-page current value");
      assert.ok(report.investments.some((row: any) => row.assetClass === "MUTUAL_FUND"), "funds must use their native dated adapter");
      assert.ok(report.investments.filter((row: any) => row.assetClass === "FOREIGN_STOCKS").every((row: any) =>
        row.currency === "INR"), "canonical LRS converts each boundary and effective cash flow once");
      assert.ok(!report.warnings.some((warning: string) => /latest statement .*more than 7 days before/.test(warning)),
        "obsolete snapshot-only fund warnings must not survive replacement");
    } else assert.equal(report.investments.length, 0, "an explicit empty entity scope never expands");
    for (const total of report.totals) {
      const covered = report.investments.filter((row: any) =>
        row.currency === total.currency && row.assetClass !== "BANK_CASH" && row.status === "ok");
      approx(total.endValue, covered.reduce((sum: number, row: any) => sum + row.endValue, 0), "return subtotal owns only its covered investments");
    }
  }
});

test("current dashboard bridge shares exact non-zero closing totals and classes for consolidated and entity scopes", { timeout: 100_000 }, async () => {
  const today = currentIstIsoDate();
  for (const scope of ["", `&entityIds=${ownerAId}&includeUnassigned=1`]) {
    const dashboard = await request(`/api/dashboard?${scope.slice(1)}`);
    assert.equal(dashboard.status, 200);
    assert.ok(dashboard.body.totalValue > 0, "parity cannot pass on an empty fixture");
    approx(Object.values(dashboard.body.typeBreakdown).reduce<number>((sum, value) => sum + Number(value), 0),
      dashboard.body.totalValue, "all asset-class values add to the headline");
    for (let repeat = 0; repeat < 2; repeat++) {
      const repeated = await request(`/api/dashboard?${scope.slice(1)}`);
      assert.equal(repeated.status, 200);
      assert.equal(repeated.body.totalValue, dashboard.body.totalValue, "unchanged closing evidence keeps the headline stable");
      assert.deepEqual(repeated.body.typeBreakdown, dashboard.body.typeBreakdown);
    }
    const bridge = await request(`/api/dashboard/bridge?startDate=${isoDaysBefore(today, 2)}&endDate=${today}${scope}`);
    assert.equal(bridge.status, 200, JSON.stringify(bridge.body));
    assert.equal(bridge.body.inrSheet.closingBasis, "dashboard");
    approx(bridge.body.inrSheet.total.endValue, dashboard.body.totalValue, "bridge current closing");
    const classes = new Map(bridge.body.inrSheet.classes.map((row: any) =>
      [dashboardAssetClassLabel(row.assetClass), row.endValue]));
    for (const [type, value] of Object.entries(dashboard.body.typeBreakdown)) {
      approx(classes.get(dashboardAssetClassLabel(type)), value as number, `bridge ${type}`);
    }
  }
});

test("authoritative LRS report preserves corrections, manual values, FX dates, and fallbacks", async () => {
  const foreign = await request("/api/portfolios/foreign-summary");
  assert.equal(foreign.status, 200);
  approx(foreign.body.totalValue, 1_782, "foreign native total");
  approx(foreign.body.knownValueInr, 151_470, "foreign dated FX total");
  approx(foreign.body.totalValueInr, 151_470, "foreign complete INR total");
  assert.equal(foreign.body.valuationComplete, true);
  assert.deepEqual(foreign.body.warnings, []);

  const lrsRows = await request("/api/portfolios/lrs-holdings");
  assert.equal(lrsRows.status, 200);
  const corrected = lrsRows.body.find((row: any) => row.id === foreignHoldingIds[0]);
  const undated = lrsRows.body.find((row: any) => row.id === foreignHoldingIds[1]);
  const stale = lrsRows.body.find((row: any) => row.id === foreignHoldingIds[2]);
  const manual = lrsRows.body.find((row: any) => row.id === foreignHoldingIds[3]);
  assert.ok(corrected);
  assert.ok(undated);
  assert.ok(stale);
  assert.ok(manual);
  assert.equal(corrected.quantity, 3, "quantity correction is authoritative");
  approx(corrected.currentValue, 3 * GOOGL_PRICE, "corrected live LRS value");
  approx(corrected.currentValueInr, 3 * GOOGL_PRICE * USD_INR, "corrected live LRS INR");
  assert.equal(corrected.valuationSource, "cached");
  assert.equal(corrected.valuation.source, "market-close");
  assert.equal(corrected.valuation.fx.status, "current");
  assert.equal(undated.currentValue, 222, "undated quote falls back to statement value");
  assert.equal(undated.valuationSource, "statement");
  assert.equal(stale.currentValue, 333, "stale quote falls back to statement value");
  assert.equal(stale.valuationSource, "statement");
  assert.equal(manual.currentValue, 777, "manual LRS value remains authoritative");
  assert.equal(manual.valuationSource, "manual");
  assert.equal(manual.valuation.source, "manual");

  const headline = await request("/api/lrs/headline");
  assert.equal(headline.status, 200);
  approx(headline.body.totalValueInr, 151_470, "LRS headline INR total");
  assert.equal(headline.body.holdingsCount, 4);
  const ownerAHeadline = await request(`/api/lrs/headline?entityIds=${encodeURIComponent(ownerAId)}`);
  assert.equal(ownerAHeadline.status, 200);
  approx(ownerAHeadline.body.totalValueInr, 151_470, "owner-scoped LRS headline");
});

test("history-only report holdings remain statement-valued and do not consume current quotes", async () => {
  const historical = await request(`/api/snapshots/${historicalSnapshotId}/holdings`);
  assert.equal(historical.status, 200);
  const row = historical.body.find((holding: any) => holding.id === historicalHoldingId);
  assert.ok(row);
  assert.equal(row.currentValue, 90);
  assert.equal(row.currentValueInr, 90 * USD_INR);
  assert.equal(row.valuation.source, "statement");
  assert.equal(row.valuation.asOfDate, isoDaysBefore(quoteMarketDateForTest, 1));
  assert.equal(row.livePriced, false);
});

test("committed create/edit/delete immediately update bank, dashboard and family; revisions reach only the correct workspace", async () => {
  const [peer, foreign] = await db.insert(users).values([
    { username: `${TAG}-peer`, password: "test-only" },
    { username: `${TAG}-foreign`, password: "test-only" },
  ]).returning();
  const [foreignTenant] = await db.insert(tenants).values({ name: `${TAG}-foreign`, slug: `${TAG}-foreign` }).returning();
  await db.insert(tenantMembers).values([
    { tenantId, userId: peer.id, role: "analyst", status: "active" },
    { tenantId: foreignTenant.id, userId: foreign.id, role: "owner", status: "active" },
  ]);
  testPrincipals.set("peer", peer.id);
  testPrincipals.set("foreign", foreign.id);
  const send = (path: string, method = "GET", body?: unknown, principal = "owner") => fetch(`${baseUrl}${path}`, {
    method, headers: { "Content-Type": "application/json", "x-test-principal": principal },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    const baseline = (await request("/api/dashboard")).body.knownValueInr;
    const before = await (await send("/api/workspace/revision")).json();
    const created = await send("/api/bank-cash", "POST", {
      entityId: ownerAId, bankName: `${TAG} update verification`, accountType: "SAVINGS",
      currency: "INR", openingBalance: "100", balanceDate: quoteMarketDateForTest,
    });
    assert.equal(created.status, 201);
    assert.equal(BigInt(created.headers.get("X-Workspace-Revision")!), BigInt(before.revision) + 1n);
    assert.match(created.headers.get("Cache-Control")!, /no-store/);
    const account = await created.json();
    approx((await request("/api/dashboard")).body.knownValueInr, baseline + 100, "create reaches primed dashboard");
    const edited = await send(`/api/bank-cash/${account.id}`, "PATCH", {
      latestBalance: "200", balanceDate: quoteMarketDateForTest,
    }, "peer");
    assert.equal(edited.status, 200);
    assert.equal(BigInt(edited.headers.get("X-Workspace-Revision")!), BigInt(before.revision) + 2n);
    const revision = await (await send("/api/workspace/revision", "GET", undefined, "peer")).json();
    assert.equal(revision.scope, tenantId);
    assert.equal(revision.revision, edited.headers.get("X-Workspace-Revision"));
    const independent = await (await send("/api/workspace/revision", "GET", undefined, "foreign")).json();
    assert.equal(independent.scope, foreignTenant.id);
    assert.equal(independent.revision, "0", "another workspace receives no change notification");
    assert.equal((await send(`/api/bank-cash/${account.id}`, "GET", undefined, "foreign")).status, 404);
    const persisted = await (await send(`/api/bank-cash/${account.id}`)).json();
    approx(Number(persisted.latestBalance), 200, "actual stored account");
    approx((await request("/api/dashboard")).body.knownValueInr, baseline + 200, "edit reaches primed dashboard immediately");
    approx((await request("/api/family-groups/summary")).body.knownValueInr, baseline + 200, "family agrees with stored edit");
    const rejected = await send(`/api/bank-cash/${account.id}`, "PATCH", { latestBalance: "not-a-number" });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.headers.get("X-Workspace-Revision"), null);
    assert.equal((await (await send("/api/workspace/revision")).json()).revision, revision.revision);
    const removed = await send(`/api/bank-cash/${account.id}`, "DELETE");
    assert.equal(removed.status, 200);
    assert.equal(BigInt(removed.headers.get("X-Workspace-Revision")!), BigInt(before.revision) + 3n);
    approx((await request("/api/dashboard")).body.knownValueInr, baseline, "deletion removes balance from totals");
    approx((await request("/api/family-groups/summary")).body.knownValueInr, baseline, "deletion reaches family");
  } finally {
    testPrincipals.clear();
    await db.delete(tenantMembers).where(inArray(tenantMembers.userId, [peer.id, foreign.id]));
    await db.delete(tenants).where(eq(tenants.id, foreignTenant.id));
    await db.delete(users).where(inArray(users.id, [peer.id, foreign.id]));
  }
});

test("allocation caches cannot retain yesterday's weights after a committed holding change", async () => {
  await db.insert(systemCache).values({
    key: `dashboard_classification_result:${tenantId}`,
    value: JSON.stringify({ totalPortfolioValue: 999999999, sectorBreakdown: { stale: 999999999 } }),
  });
  const unfiltered = await request("/api/dashboard/classification");
  const filteredPath = `/api/dashboard/classification?entityId=${ownerAId}`;
  const filtered = await request(filteredPath);
  assert.equal(unfiltered.status, 200);
  assert.equal(filtered.status, 200);
  assert.notEqual(unfiltered.body.totalPortfolioValue, 999999999);
  assert.ok(unfiltered.body.totalPortfolioValue > 0, "legacy cache does not become a fabricated empty portfolio");
  const [before] = await db.select().from(equityHoldings).where(eq(equityHoldings.id, directHoldingId));
  try {
    // A committed source change, followed by the same durable notification
    // used by HTTP writes. Both warmed caches must reject the old revision.
    await db.update(equityHoldings).set({ currentValue: Number(before.currentValue) + 50 })
      .where(eq(equityHoldings.id, directHoldingId));
    await advanceWorkspaceRevision(tenantId);
    const refreshed = await request("/api/dashboard/classification");
    const scoped = await request(filteredPath);
    assert.equal(refreshed.status, 200);
    assert.equal(scoped.status, 200);
    approx(refreshed.body.totalPortfolioValue, unfiltered.body.totalPortfolioValue + 50, "unfiltered allocation reweighted");
    approx(scoped.body.totalPortfolioValue, filtered.body.totalPortfolioValue + 50, "owner allocation reweighted");
  } finally {
    await db.update(equityHoldings).set({ currentValue: before.currentValue }).where(eq(equityHoldings.id, directHoldingId));
  }
});