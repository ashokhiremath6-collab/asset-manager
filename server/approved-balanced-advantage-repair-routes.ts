import type { Express } from "express";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { equityHoldings, holdingCorrections, portfolios, snapshots, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { investmentIdentityWriteLockKey } from "./mf-reconciliation";
import { buildMfLiveNavOverlay, isAmfiNavDateStale } from "./mfLiveNav";
import { balancedRepair as f, balancedRepairPlan } from "./approved-balanced-advantage-repair";

const receiptKey = "approvedBalancedAdvantageRepair";
export async function loadBalancedRepairState(tx: TenantDbTx, tenantId: string) {
  if (tenantId !== f.tenantId) return { applicable: false } as const;
  const audits = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    eq(holdingCorrections.holdingId, f.holdingId))).orderBy(holdingCorrections.version);
  const receipts = audits.filter(a => (a.afterValues as any)?.[receiptKey]?.repairId === f.id);
  if (receipts.length > 1) throw new Error("Duplicate approval receipts require review. Nothing was changed.");
  if (receipts.length === 1)
    return { applicable: true, applied: true, appliedAt: receipts[0].createdAt } as const;
  if (audits.length !== 1 || audits[0].version !== 1 ||
      Math.fround(Number((audits[0].afterValues as any)?.quantity)) !== Math.fround(63022.913))
    throw new Error("The reviewed holding correction changed. Nothing was changed.");
  const [book] = await tx.select().from(portfolios).where(and(
    eq(portfolios.id, f.portfolioId), eq(portfolios.tenantId, tenantId)));
  const [latest] = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, f.portfolioId))
    .orderBy(desc(snapshots.createdAt), desc(snapshots.id)).limit(1);
  const [holding] = await tx.select().from(equityHoldings).where(and(
    eq(equityHoldings.id, f.holdingId), eq(equityHoldings.snapshotId, f.snapshotId)));
  if (book?.entityId !== f.entityId || latest?.id !== f.snapshotId ||
      holding?.entityId !== f.entityId || holding.isin !== f.isin ||
      holding.accountId !== f.accountId || holding.currency !== "INR" ||
      Math.fround(holding.quantity) !== Math.fround(63476.047) ||
      Math.fround(Number(holding.purchaseValue)) !== Math.fround(35247944) ||
      Number((holding.rawRowJson as any)?.Quantity) !== f.quantity ||
      Number((holding.rawRowJson as any)?.["Purchase\nValue"]) !== f.purchaseValue)
    throw new Error("The reviewed source holding changed. Nothing was changed.");
  // All fields, including audit/source links and exact stored REAL values, are pinned.
  const fingerprint = await tx.execute(sql`SELECT count(*) AS count,
    md5(string_agg(to_jsonb(t)::text, '|' ORDER BY t.id)) AS hash
    FROM trade_transactions t WHERE t.tenant_id=${tenantId}
      AND t.entity_id=${f.entityId} AND t.isin=${f.isin}`);
  const fact = fingerprint.rows[0] as { count: string; hash: string };
  if (Number(fact?.count) !== 46 || fact?.hash !== f.historyHash)
    throw new Error("The reviewed transaction evidence changed. Nothing was changed.");
  const rows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, f.entityId),
    eq(tradeTransactions.isin, f.isin)));
  const children = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), or(
      sql`${tradeTransactions.reversalOfTransactionId} IN
        (SELECT id FROM trade_transactions WHERE tenant_id=${tenantId} AND entity_id=${f.entityId} AND isin=${f.isin})`,
      sql`${tradeTransactions.correctionOfTransactionId} IN
        (SELECT id FROM trade_transactions WHERE tenant_id=${tenantId} AND entity_id=${f.entityId} AND isin=${f.isin})`)));
  if (children.length) throw new Error("A reviewed transaction has a newer correction. Nothing was changed.");
  // Validate the fixed scope on read as well as write.
  balancedRepairPlan(rows, "preview-only");
  return { applicable: true, applied: false, holding, rows, audits } as const;
}

export async function applyBalancedRepair(tx: TenantDbTx, tenantId: string, userId: string,
  nav: { nav: number; date: string }) {
  if (tenantId !== f.tenantId) throw new Error("No approved repair in this workspace.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await acquirePortfolioWriteLock(tx, tenantId, f.portfolioId);
  await tx.execute(sql`SELECT id FROM equity_holdings WHERE id=${f.holdingId} FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM trade_transactions WHERE tenant_id=${tenantId}
    AND entity_id=${f.entityId} AND isin=${f.isin} FOR UPDATE`);
  const state = await loadBalancedRepairState(tx, tenantId);
  if (!state.applicable || state.applied) return state;
  const date = assetDateToIso(nav.date);
  if (!date || !Number.isFinite(nav.nav) || nav.nav <= 0 || isAmfiNavDateStale(nav.date))
    throw new Error("A fresh exact-fund NAV is required. Nothing was changed.");
  const plan = balancedRepairPlan(state.rows, userId);
  const inverseIds = (await tx.insert(tradeTransactions).values(plan.reversals)
    .returning({ id: tradeTransactions.id })).map(r => r.id);
  const replacementIds = (await tx.insert(tradeTransactions).values(plan.replacements)
    .returning({ id: tradeTransactions.id })).map(r => r.id);
  const value = f.quantity * nav.nav;
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: "equity_holding", holdingId: f.holdingId,
    correctionMode: "OVERLAY", version: state.audits.length + 1,
    beforeValues: { ...state.holding, quantity: 63022.913 },
    afterValues: { quantity: f.quantity, purchaseValue: f.purchaseValue,
      avgCost: f.purchaseValue / f.quantity, marketPrice: nav.nav, currentValue: value,
      gainValue: value - f.purchaseValue, gainPct: (value / f.purchaseValue - 1) * 100,
      rawRowJson: { ...(state.holding.rawRowJson as any), valuationDate: date,
        quantityAsOfDate: "2026-10-12", [receiptKey]: { repairId: f.id } },
      [receiptKey]: { repairId: f.id, historyHash: f.historyHash, inverseIds, replacementIds,
        ledgerUnits: plan.ledgerUnits, quantity: f.quantity, purchaseValue: f.purchaseValue,
        sourceCost: "retained_original_register_evidence",
        destinationLinksVerified: false } },
    actorUserId: userId,
    reason: "User-approved full screenshot history: retire four rejected later redemptions, correct 15 purchase classifications to switch-ins, restore original saved units and purchase basis. Other holdings unchanged.",
  });
  return { applicable: true, applied: true };
}

export function registerBalancedRepairRoutes(app: Express) {
  const endpoint = "/api/portfolio-integrity/hdfc-balanced-advantage-repair";
  app.get(endpoint, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const userId = (req.user as any).id;
      const state = await withTenantDbContext(userId, tenantId, tx => loadBalancedRepairState(tx, tenantId));
      res.json({ applicable: state.applicable, applied: state.applicable && state.applied,
        appliedAt: state.applicable && state.applied ? state.appliedAt : null,
        canApply: await hasRole(userId, tenantId, "analyst") });
    } catch (error) {
      res.status(409).json({ applicable: tenantId === f.tenantId,
        message: error instanceof Error ? error.message : "Nothing was changed." });
    }
  });
  app.post(endpoint, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
    if (tenantId !== f.tenantId) { res.status(404).json({ message: "No approved repair in this workspace." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const overlay = await buildMfLiveNavOverlay();
      const nav = overlay.lookup({ isin: f.isin, quantity: f.quantity });
      // Receipt remains idempotent even when a later NAV is unavailable.
      const result = await withTenantDbContext((req.user as any).id, tenantId, tx =>
        applyBalancedRepair(tx, tenantId, (req.user as any).id, nav ?? { nav: 0, date: "" }));
      res.json(result);
    } catch (error) {
      res.status(409).json({ message: error instanceof Error ? error.message : "Nothing was changed." });
    }
  });
}
