import type { Express } from "express";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { equityHoldings, holdingCorrections, portfolios, snapshots, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { investmentIdentityWriteLockKey } from "./mf-reconciliation";
import { buildMfLiveNavOverlay, isAmfiNavDateStale } from "./mfLiveNav";
import { approvedFund as fund, approvedFundHistoryMatches, approvedFundHistorySummary,
  isApprovedFundRestoration } from "./approved-fund-restoration";

async function loadRepairState(tx: TenantDbTx, tenantId: string) {
  if (tenantId !== fund.tenantId) return { applicable: false } as const;
  const [source] = await tx.select().from(portfolios).where(and(
    eq(portfolios.id, fund.sourcePortfolioId), eq(portfolios.tenantId, tenantId)));
  if (!source || source.type !== "MUTUAL_FUND" || source.entityId !== fund.entityId)
    throw new Error("The reviewed source book changed; no repair was applied.");
  const rows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
    eq(tradeTransactions.portfolioId, fund.sourcePortfolioId),
    eq(tradeTransactions.appliedHoldingId, fund.holdingId)));
  if (!approvedFundHistoryMatches(rows)) throw new Error("The reviewed history changed; no repair was applied.");
  const related = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), or(
      inArray(tradeTransactions.correctionOfTransactionId, rows.map(r => r.id)),
      inArray(tradeTransactions.reversalOfTransactionId, rows.map(r => r.id)))));
  if (related.some(r => !rows.some(original => original.id === r.id)))
    throw new Error("A reviewed transaction has a newer correction; no repair was applied.");
  const audit = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    eq(holdingCorrections.holdingId, fund.holdingId)));
  const identity = audit.find(r => r.version === 1);
  const before = identity?.beforeValues as any;
  const after = identity?.afterValues as any;
  if (before?.positionId !== fund.positionId || before?.snapshotId !== fund.sourceSnapshotId ||
      before?.entityId !== fund.entityId || after?.isin !== fund.isin || after?.accountId !== fund.accountId)
    throw new Error("The saved fund identity changed; no repair was applied.");
  const matches = await tx.select({ holding: equityHoldings, book: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId)).where(and(
      eq(portfolios.tenantId, tenantId), or(eq(equityHoldings.id, fund.holdingId),
        and(eq(equityHoldings.isin, fund.isin), eq(equityHoldings.accountId, fund.accountId)))));
  const restored = matches.find(r => isApprovedFundRestoration(r.holding));
  if (restored && matches.length === 1) return { applicable: true, applied: true,
    appliedAt: audit.find(r => (r.afterValues as any)?.approvedFundRestoration)?.createdAt ?? null,
    portfolioId: restored.book.id, holdingId: restored.holding.id,
    summary: approvedFundHistorySummary(rows) } as const;
  if (matches.length) throw new Error("A matching fund record already exists; it must not be duplicated.");
  if (audit.length !== 1) throw new Error("The reviewed holding has newer audit evidence; no repair was applied.");
  return { applicable: true, applied: false, summary: approvedFundHistorySummary(rows) } as const;
}

export async function applyApprovedFundRestoration(tx: TenantDbTx, tenantId: string, userId: string,
  nav: { nav: number; date: string }) {
  if (tenantId !== fund.tenantId) throw new Error("This repair is not approved for this workspace.");
  // Same identity lock used by imports/identity editors, plus the original book lock.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await acquirePortfolioWriteLock(tx, tenantId, fund.sourcePortfolioId);
  const state = await loadRepairState(tx, tenantId);
  if (!state.applicable || state.applied) return state;
  const navDate = assetDateToIso(nav.date);
  if (!navDate || !Number.isFinite(nav.nav) || nav.nav <= 0 || isAmfiNavDateStale(nav.date))
    throw new Error("A fresh dated NAV for the exact ISIN is required. Nothing was changed.");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [book] = await tx.insert(portfolios).values({
    tenantId, userId, entityId: fund.entityId, type: "MUTUAL_FUND", currency: "INR",
    name: `${fund.name} — reviewed restoration`,
    market: "India", provenance: "APPROVED_INTEGRITY_REPAIR",
    description: "Individually approved missing-position restoration. Original transaction history retained; unit and cost differences remain unresolved.",
  }).returning();
  const value = fund.quantity * nav.nav;
  const [snapshot] = await tx.insert(snapshots).values({
    portfolioId: book.id, asOfDate: today, sourceName: "Approved manual fund restoration",
    evidenceKind: "MANUAL_CONFIRMED", totalValue: value,
  }).returning();
  const receipt = { sourcePortfolioId: fund.sourcePortfolioId, historyHash: fund.historyHash,
    confirmedOn: fund.confirmedOn, appliedOn: today, appliedBy: userId, ...state.summary };
  const [holding] = await tx.insert(equityHoldings).values({
    id: fund.holdingId, positionId: fund.positionId, snapshotId: snapshot.id, entityId: fund.entityId,
    companyName: fund.name, isin: fund.isin, accountId: fund.accountId, currency: "INR", market: "India",
    quantity: fund.quantity, purchaseValue: fund.purchaseValue,
    avgCost: fund.purchaseValue / fund.quantity, purchaseDate: "2000-02-18",
    marketPrice: nav.nav, currentValue: value, needsReview: true,
    rawRowJson: { sourceKind: "manual", valuationDate: navDate, quantityAsOfDate: fund.confirmedOn,
      approvedFundRestoration: receipt },
  }).returning();
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: "equity_holding", holdingId: holding.id,
    correctionMode: "DIRECT", version: 2, beforeValues: { missing: true },
    afterValues: { quantity: fund.quantity, purchaseValue: fund.purchaseValue,
      isin: fund.isin, accountId: fund.accountId, approvedFundRestoration: receipt },
    reason: "Approved missing-position restoration only; original transactions and all other positions unchanged.",
    actorUserId: userId,
  });
  return { applicable: true, applied: true, holdingId: holding.id, portfolioId: book.id, summary: state.summary };
}

export function registerApprovedFundRestorationRoutes(app: Express) {
  app.get("/api/portfolio-integrity/digital-india-restoration", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const userId = (req.user as any).id;
      const state = await withTenantDbContext(userId, tenantId, tx => loadRepairState(tx, tenantId));
      res.json({ ...state, canApply: await hasRole(userId, tenantId, "analyst") });
    } catch {
      res.status(409).json({ applicable: tenantId === fund.tenantId,
        message: "The approved repair cannot safely proceed because its saved evidence changed. Nothing was changed." });
    }
  });
  app.post("/api/portfolio-integrity/digital-india-restoration", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
    if (tenantId !== fund.tenantId) { res.status(404).json({ message: "No approved repair in this workspace." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const overlay = await buildMfLiveNavOverlay();
      const nav = overlay.lookup({ isin: fund.isin, quantity: fund.quantity });
      if (!nav) throw new Error("The exact fund NAV is unavailable. Nothing was changed.");
      const result = await withTenantDbContext((req.user as any).id, tenantId, tx =>
        applyApprovedFundRestoration(tx, tenantId, (req.user as any).id, nav));
      res.json(result);
    } catch (error) {
      res.status(409).json({ message: error instanceof Error ? error.message : "The repair failed. Nothing was changed." });
    }
  });
}
