import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { buildEntityPortfolioMap, loadCurrentMfHoldings } from "./mf-reconciliation-routes";
import { compareSourceToCurrentHoldings } from "./mf-reconciliation";
import {
  users, tenants, tenantMembers, entities, portfolios, snapshots, equityHoldings, holdingCorrections,
} from "@shared/schema";

const TAG = `mf-equity-mf-recon-${Date.now()}`;
let userId = "";
let tenantId = "";
let entityId = "";

before(async () => {
  const [user] = await db.insert(users).values({ username: TAG, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: TAG, slug: TAG }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
});

after(async () => {
  await db.delete(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
  const ps = await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
  const pids = ps.map(p => p.id);
  if (pids.length) {
    const ss = await db.select({ id: snapshots.id }).from(snapshots).where(inArray(snapshots.portfolioId, pids));
    const sids = ss.map(s => s.id);
    if (sids.length) {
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

test("current MF loading uses corrected ISIN and folio without mutating snapshot evidence", async () => {
  const sourceIsin = "INF200K01TT0";
  const correctedIsin = "INF200K01UU0";
  const sourceFolio = "SOURCE-FOLIO";
  const correctedFolio = "CONFIRMED-FOLIO";

  const result = await withTenantDbContext(userId, tenantId, async (tx) => {
    const [entity] = await tx.insert(entities).values({ name: `${TAG}-corrected`, userId, tenantId }).returning();
    const [portfolio] = await tx.insert(portfolios).values({
      name: `${TAG}-corrected`, type: "MUTUAL_FUND", entityId: entity.id, userId, tenantId, market: "India", currency: "INR",
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-08-21", sourceName: TAG, totalValue: 6000,
    }).returning();
    const [holding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: "Corrected Mutual Fund",
      isin: sourceIsin,
      accountId: sourceFolio,
      quantity: 120,
      currentValue: 6000,
    }).returning();
    await tx.insert(holdingCorrections).values({
      tenantId,
      holdingFamily: "equity_holding",
      holdingId: holding.id,
      correctionMode: "OVERLAY",
      version: 1,
      beforeValues: { isin: sourceIsin, accountId: sourceFolio },
      afterValues: { isin: correctedIsin, accountId: correctedFolio },
      reason: "Confirmed against MF Central statement",
      actorUserId: userId,
    });

    const loaded = (await loadCurrentMfHoldings(tx, tenantId)).find(row => row.id === holding.id);
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, holding.id));
    return { loaded, source };
  });

  assert.equal(result.loaded?.isin, correctedIsin);
  assert.equal(result.loaded?.accountId, correctedFolio);
  assert.equal(result.source.isin, sourceIsin);
  assert.equal(result.source.accountId, sourceFolio);
});

for (const portfolioType of ["EQUITY_MF", "ALTERNATIVES"]) {
test(`${portfolioType} holding is loaded and blocks a duplicate reconciliation apply`, async () => {
  const ISIN = portfolioType === "ALTERNATIVES" ? "INF200K01SS0" : "INF200K01RR0";
  const FOLIO = "1234567/56";

  const result = await withTenantDbContext(userId, tenantId, async (tx) => {
    const [entity] = await tx.insert(entities).values({ name: TAG, userId, tenantId }).returning();
    entityId = entity.id;
    const [portfolio] = await tx.insert(portfolios).values({
      name: TAG, type: portfolioType, entityId, userId, tenantId, market: "India", currency: "INR",
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: "2026-08-20", sourceName: TAG, totalValue: 5000,
    }).returning();
    await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: "Legacy Mutual Fund",
      isin: ISIN,
      accountId: FOLIO,
      quantity: 100,
      currentValue: 5000,
    });

    const holdings = await loadCurrentMfHoldings(tx, tenantId);
    const portfolioMap = await buildEntityPortfolioMap(tx, tenantId);
    const comparison = compareSourceToCurrentHoldings(
      ISIN, FOLIO, 100, 5000, entityId,
      portfolioMap.get(entityId) ?? new Set<string>(),
      holdings,
    );
    return { holdings, comparison };
  });

  assert.equal(
    result.holdings.filter(holding => holding.isin === ISIN && holding.accountId === FOLIO).length,
    1,
  );
  assert.equal(result.comparison.status, "MATCHED");
  assert.equal(
    result.comparison.status === "MISSING",
    false,
    "apply must never enter the snapshot-insert path for an existing legacy holding",
  );
});
}