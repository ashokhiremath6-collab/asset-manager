import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { setAmfiNavPersistence } from "./mf-data";
import { insuranceInvestmentValue } from "@shared/insurance-policy";
import { currentPrivateInvestmentValue, currentPrivateEquityValue, currentRealEstateValue } from "@shared/current-asset-policy";
import { isEquityEtfHolding } from "@shared/equity-etf";
import {
  users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings,
  privateInvestments, privateEquityFunds, insurancePolicies, debtFunds, realEstateProperties,
  fixedIncomeHoldings, equityLineHoldings, bankCashAccounts, bankCashBalances,
  familyGroups, familyGroupMembers, holdingCorrections, auditLogs,
} from "@shared/schema";

// Exercise actual section and aggregation endpoints with non-zero positions in
// every class, two owners, corrections, excluded historical rows and overdrafts.
// These are local fixtures only; no production records or global feeds change.
test("every current asset section reconciles by class and owner to Dashboard and Family Summary", { timeout: 90_000 }, async () => {
  const tag = `all-asset-parity-${randomUUID()}`;
  let tenantId = "", userId = "";
  let server: ReturnType<typeof createServer> | undefined;
  const portfolioIds: string[] = [];
  const snapshotIds: string[] = [];
  const bankIds: string[] = [];
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-23T12:00:00Z") });
  const originalCacheRead = storage.getSystemCache.bind(storage);
  mock.method(storage, "getSystemCache", async (key: string) => key === "daily_market_close_quotes"
    ? { key, updatedAt: new Date(), value: JSON.stringify({ resolverVersion: 21, quotes: {} }) }
    : originalCacheRead(key));
  setAmfiNavPersistence({ load: async () => ({}), save: async () => {} });
  try {
    [userId] = (await db.insert(users).values({ username: tag, password: "test-only" }).returning()).map(r => r.id);
    [tenantId] = (await db.insert(tenants).values({ name: tag, slug: tag }).returning()).map(r => r.id);
    await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
    const owners = await db.insert(entities).values(["a", "b"].map(suffix => ({
      tenantId, userId, name: `${tag}-${suffix}`,
    }))).returning();
    const groups = await db.insert(familyGroups).values(owners.map(owner => ({
      tenantId, name: `${owner.name}-branch`,
    }))).returning();
    await db.insert(familyGroupMembers).values(owners.map((owner, i) => ({
      tenantId, groupId: groups[i].id, entityName: owner.name,
    })));
    const sourceSnapshots: Array<{ snapshotId: string; entityId: string; assetClass: string }> = [];
    for (const [index, owner] of owners.entries()) {
      const common = { tenantId, userId, entityId: owner.id };
      const scale = index + 1;
      await db.insert(privateInvestments).values([
        { ...common, companyName: `${tag}-private-active`, status: "Active", currentValuation: 101 * scale },
        { ...common, companyName: `${tag}-private-partial`, status: "Partially Exited", currentValuation: 31 * scale },
        { ...common, companyName: `${tag}-private-exited`, status: "Exited", currentValuation: 99999 },
      ]);
      await db.insert(privateEquityFunds).values([
        { ...common, fundName: `${tag}-pe-active`, status: "Active", nav: 103 * scale },
        { ...common, fundName: `${tag}-pe-partial`, status: "Partially Realized", nav: 37 * scale },
        { ...common, fundName: `${tag}-pe-realized`, status: "Fully Realized", nav: 99999 },
      ]);
      await db.insert(insurancePolicies).values([
        { ...common, policyNumber: `${tag}-${index}-investment`, policyName: "Investment", purpose: "INVESTMENT", fundValue: 107 * scale },
        { ...common, policyNumber: `${tag}-${index}-protection`, policyName: "Protection", purpose: "PROTECTION", sumAssured: 99999 },
        { ...common, policyNumber: `${tag}-${index}-archived`, policyName: "Archived", purpose: "INVESTMENT", fundValue: 99999, archivedAt: new Date() },
      ]);
      const [debt] = await db.insert(debtFunds).values({
        ...common, fundName: `${tag}-debt`, investedAmount: 100, currentValue: 109 * scale,
      }).returning();
      // Effective corrections, including owner tags, must reach both readers.
      await db.insert(holdingCorrections).values({
        tenantId, actorUserId: userId, holdingFamily: "debt_fund", holdingId: debt.id,
        correctionMode: "OVERLAY", version: 1, beforeValues: { currentValue: debt.currentValue },
        afterValues: { currentValue: 139 * scale }, reason: "Synthetic section parity correction",
      });
      await db.insert(realEstateProperties).values([
        { ...common, propertyName: `${tag}-owned`, status: "Owned", currentValue: 113 * scale },
        { ...common, propertyName: `${tag}-sold`, status: "Sold", currentValue: 99999 },
        { ...common, entityId: null, ownership: owner.name, propertyName: `${tag}-legacy-owner`, status: "Owned", currentValue: 19 * scale },
      ]);
      await db.insert(fixedIncomeHoldings).values({
        ...common, instrumentName: `${tag}-bond`, instrumentType: "Bond", quantity: 1, currentValue: 127 * scale,
      });
      await db.insert(equityLineHoldings).values(["PROMOTER", "IIFL", "STF"].map((bucket, offset) => ({
        tenantId, userId, entityName: owner.name, bucket, name: `${tag}-${bucket}`,
        currentValue: (131 + offset) * scale,
      })));
      const [account] = await db.insert(bankCashAccounts).values({
        tenantId, entityId: owner.id, bankName: "Synthetic Bank", accountType: "Current",
        accountNumber: `${tag}-${index}`, currency: "INR", source: "manual", createdBy: userId,
      }).returning();
      bankIds.push(account.id);
      // Offset across owners. The consolidated zero must not erase either
      // owner's balance, including the first owner's negative overdraft.
      await db.insert(bankCashBalances).values({
        tenantId, accountId: account.id, balanceDate: "2026-10-22", latestBalance: index === 0 ? "-17" : "17", source: "manual",
      });
      for (const [kind, category, assetClass] of [
        ["DIRECT_EQUITY", null, "Direct Equity"], ["PMS", null, "PMS"],
        ["MUTUAL_FUND", null, "Mutual Funds"], ["MUTUAL_FUND", null, "Equity ETFs"],
        ["FOREIGN_STOCKS", null, "LRS"],
        ["ALTERNATIVES", null, "Alternatives (uncategorized)"],
        ...["Commodity", "Debentures", "Invits", "Jewellery", "Other", "Art"].map(category =>
          ["ALTERNATIVES", category, `Alternatives — ${category}`]),
      ] as Array<[string, string | null, string]>) {
        const [portfolio] = await db.insert(portfolios).values({
          ...common, name: `${tag}-${index}-${assetClass}`, type: kind, category, currency: "INR", market: "India",
        }).returning();
        portfolioIds.push(portfolio.id);
        const value = (149 + sourceSnapshots.length) * scale;
        const [snapshot] = await db.insert(snapshots).values({
          portfolioId: portfolio.id, asOfDate: "2026-10-22", totalValue: value, sourceName: "Synthetic statement",
        }).returning();
        snapshotIds.push(snapshot.id);
        await db.insert(equityHoldings).values({
          snapshotId: snapshot.id, entityId: owner.id,
          companyName: assetClass === "Equity ETFs" ? `${tag} Nifty 50 ETF` : `${tag}-${assetClass}`,
          quantity: 1, currentValue: value, purchaseValue: 100, currency: "INR",
        });
        sourceSnapshots.push({ snapshotId: snapshot.id, entityId: owner.id, assetClass });
      }
    }
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: userId, username: tag, password: "test-only" };
      req.isAuthenticated = (() => true) as any;
      (req as any).session = {};
      next();
    });
    server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    async function get(path: string) {
      const response = await fetch(`${base}/api${path}`);
      const body = await response.json() as any;
      assert.equal(response.status, 200, `${path}: ${JSON.stringify(body)}`);
      return body;
    }
    const sectionRows = await Promise.all([
      get("/private-investments"), get("/private-equity"), get("/insurance-policies"),
      get("/debt-funds"), get("/real-estate"), get("/fixed-income"),
      get("/promoter-investments"), get("/iifl-investments"), get("/short-term-funds"), get("/bank-cash"),
    ]);
    const snapshotRows = new Map<string, any[]>();
    for (const source of sourceSnapshots) snapshotRows.set(source.snapshotId, await get(`/snapshots/${source.snapshotId}/holdings`));
    const family = await get("/family-groups/summary");
    for (const selected of [null, ...owners]) {
      const included = (row: any) => !selected || row.entityId === selected.id || row.entityName === selected.name;
      const expected: Record<string, number> = {};
      function add(label: string, rows: any[], value: (row: any) => number) {
        expected[label] = rows.filter(included).reduce((sum, row) => sum + value(row), 0);
      }
      add("Private Investments", sectionRows[0], currentPrivateInvestmentValue);
      add("Private Equity", sectionRows[1], currentPrivateEquityValue);
      add("Insurance Investments", sectionRows[2].filter((r: any) => !r.archivedAt), insuranceInvestmentValue);
      add("Debt Funds", sectionRows[3], r => r.currentValue);
      add("Real Estate", sectionRows[4], currentRealEstateValue);
      add("Fixed Income", sectionRows[5], r => r.currentValue);
      add("Promoter Investments", sectionRows[6], r => r.currentValue);
      add("IIFL", sectionRows[7], r => r.currentValue);
      add("Short Term Funds", sectionRows[8], r => r.currentValue);
      add("Bank Cash", sectionRows[9], r => Number(r.latestBalance));
      for (const source of sourceSnapshots.filter(included)) {
        expected[source.assetClass] = (expected[source.assetClass] || 0) +
          snapshotRows.get(source.snapshotId)!.reduce((sum, row) => sum + Number(row.currentValue), 0);
      }
      const dashboard = await get(`/dashboard${selected ? `?entityIds=${selected.id}` : ""}`);
      const familyClasses = Object.fromEntries(Object.keys(expected).map(label => [label, 0]));
      for (const group of family.groups.filter((g: any) => !selected || g.id === groups[owners.findIndex(o => o.id === selected.id)].id)) {
        for (const asset of group.assets) familyClasses[asset.label] = (familyClasses[asset.label] || 0) + asset.value;
      }
      assert.equal(Object.keys(expected).length, 22, "every supported class is populated, including uncategorized alternatives");
      for (const [label, value] of Object.entries(expected)) {
        if (selected || label !== "Bank Cash") assert.notEqual(value, 0, `${label} must not pass vacuously`);
        assert.equal(dashboard.typeBreakdown[label], value, `${selected?.name || "all"} Dashboard ${label}`);
        assert.equal(familyClasses[label], value, `${selected?.name || "all"} Family ${label}`);
      }
      assert.equal(dashboard.totalValue, Object.values(expected).reduce((sum, value) => sum + value, 0));
      const piSummary = await get(`/private-investments/summary${selected ? `?entityIds=${selected.id}` : ""}`);
      assert.equal(piSummary.totalCurrentValue, expected["Private Investments"]);
    }
    const consolidatedFunds = await get("/portfolios/mf-consolidated");
    const fundsTotal = consolidatedFunds.holdings.reduce((sum: number, row: any) => sum + Number(row.currentValue), 0);
    assert.equal(fundsTotal, sourceSnapshots.filter(row => ["Mutual Funds", "Equity ETFs"].includes(row.assetClass))
      .reduce((sum, row) => sum + snapshotRows.get(row.snapshotId)!.reduce((s, h) => s + h.currentValue, 0), 0));
    assert.ok(consolidatedFunds.holdings.some(isEquityEtfHolding), "ETF stays distinct inside the source fund register");
    const persisted = await db.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId));
    assert.deepEqual(persisted.map(r => r.currentValue).sort((a, b) => a - b), [109, 218],
      "read-time corrections must not rewrite financial records");
    const originalProperties = await db.select().from(realEstateProperties).where(eq(realEstateProperties.tenantId, tenantId));
    assert.equal(originalProperties.filter(row => row.ownership && !row.entityId).length, 2,
      "opening Real Estate must not rewrite legacy ownership to make aggregation agree");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    mock.restoreAll();
    mock.timers.reset();
    setAmfiNavPersistence(null);
    if (tenantId) {
      await db.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
      await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
      for (const table of [privateInvestments, privateEquityFunds, insurancePolicies, debtFunds,
        realEstateProperties, fixedIncomeHoldings, equityLineHoldings]) {
        await db.delete(table).where(eq(table.tenantId, tenantId));
      }
      await db.delete(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantId));
      if (bankIds.length) await db.delete(bankCashAccounts).where(inArray(bankCashAccounts.id, bankIds));
      if (snapshotIds.length) await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
      if (portfolioIds.length) await db.delete(snapshots).where(inArray(snapshots.portfolioId, portfolioIds));
      if (portfolioIds.length) await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
      await db.delete(familyGroupMembers).where(eq(familyGroupMembers.tenantId, tenantId));
      await db.delete(familyGroups).where(eq(familyGroups.tenantId, tenantId));
      await db.delete(entities).where(eq(entities.tenantId, tenantId));
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
  }
});
