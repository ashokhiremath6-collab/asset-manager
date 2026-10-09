import type { Express } from "express";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { investmentIdentityWriteLockKey } from "./mf-reconciliation";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";
import { buildMfLiveNavOverlay, isAmfiNavDateStale } from "./mfLiveNav";
import { flexiOctoberPurchase as f, flexiPriorPurchases, verifyFlexiOctoberHistory } from "./approved-flexi-october-purchase";

const receiptKey = "approvedFlexiOctoberPurchase";
export async function loadApprovedFlexiOctoberState(tx: TenantDbTx, tenantId: string) {
  if (tenantId !== f.tenantId) return { applicable: false } as const;
  const receipts = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    sql`${holdingCorrections.afterValues}->${receiptKey}->>'approvalId' = ${f.id}`));
  if (receipts.length > 1) throw new Error("Multiple approval receipts exist. Nothing was changed.");
  // Durable even after a later statement, correction, reversal or removal:
  // replaying this fixed approval must never recreate the investment.
  if (receipts.length === 1) return { applicable: true, applied: true,
    appliedAt: receipts[0].createdAt, holdingId: f.holdingId } as const;
  const [owner] = await tx.select().from(entities).where(and(
    eq(entities.tenantId, tenantId), eq(entities.id, f.entityId)));
  const [book] = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), eq(portfolios.id, f.portfolioId)));
  const [latest] = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, f.portfolioId))
    .orderBy(desc(snapshots.createdAt), desc(snapshots.id)).limit(1);
  const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.holdingId));
  if (!owner || book?.entityId !== f.entityId || book.type !== "MUTUAL_FUND" ||
    latest?.id !== f.snapshotId || source?.snapshotId !== f.snapshotId ||
    source.entityId !== f.entityId || source.isin !== f.isin || source.accountId !== f.accountId ||
    source.companyName !== f.name || Math.fround(source.quantity) !== Math.fround(f.beforeQuantity) ||
    Math.abs(Number(source.purchaseValue) - f.beforeCost) > 0.000001)
    throw new Error("The approved fund identity, balance or latest statement changed. Nothing was changed.");
  const corrections = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    eq(holdingCorrections.holdingId, f.holdingId))).orderBy(holdingCorrections.version);
  if (corrections.length !== 1 || corrections[0].version !== 1 ||
    JSON.stringify(corrections[0].afterValues) !== JSON.stringify({ purchaseDate: "2026-06-08" }))
    throw new Error("The reviewed holding corrections changed. Nothing was changed.");
  const priorIds = flexiPriorPurchases.map(r => r.id);
  const rows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), or(
      eq(tradeTransactions.appliedHoldingId, f.holdingId),
      inArray(tradeTransactions.correctionOfTransactionId, priorIds),
      inArray(tradeTransactions.reversalOfTransactionId, priorIds))));
  verifyFlexiOctoberHistory(rows);
  // Do not append an already-recorded event under another link or mode.
  const duplicate = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, f.entityId),
    eq(tradeTransactions.tradeDate, f.tradeDate), or(
      eq(tradeTransactions.accountId, f.accountId),
      and(eq(tradeTransactions.portfolioId, f.portfolioId),
        sql`${tradeTransactions.accountId} IS NULL`, sql`${tradeTransactions.appliedHoldingId} IS NULL`,
        or(eq(tradeTransactions.isin, f.isin), eq(tradeTransactions.name, f.name))))));
  if (duplicate.length) throw new Error("An October transaction may already cover this folio. Nothing was changed.");
  const effective = applyHoldingCorrectionOverlay(source, corrections, "equity_holding");
  return { applicable: true, applied: false, owner, source, effective, corrections } as const;
}

export async function applyApprovedFlexiOctoberPurchase(tx: TenantDbTx, tenantId: string, userId: string,
  nav: { nav: number; date: string }) {
  if (tenantId !== f.tenantId) throw new Error("This purchase is not approved for this workspace.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_holding:" + f.holdingId}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await acquirePortfolioWriteLock(tx, tenantId, f.portfolioId);
  await tx.execute(sql`SELECT id FROM equity_holdings WHERE id = ${f.holdingId} FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM trade_transactions WHERE tenant_id = ${tenantId}
    AND (applied_holding_id = ${f.holdingId} OR portfolio_id = ${f.portfolioId}) FOR UPDATE`);
  const state = await loadApprovedFlexiOctoberState(tx, tenantId);
  if (!state.applicable || state.applied) return state;
  const date = assetDateToIso(nav.date);
  if (!date || date < f.tradeDate || !Number.isFinite(nav.nav) || nav.nav <= 0 || isAmfiNavDateStale(nav.date))
    throw new Error("A fresh dated NAV for this exact fund is required. Nothing was changed.");
  const currentValue = f.afterQuantity * nav.nav;
  const purchaseValue = f.beforeCost + f.amount;
  const [trade] = await tx.insert(tradeTransactions).values({
    tenantId, portfolioId: f.portfolioId, portfolioName: f.name, portfolioType: "MUTUAL_FUND",
    entityId: f.entityId, entityName: state.owner.name, name: f.name, assetType: "mutual_fund",
    isin: f.isin, accountId: f.accountId, currency: "INR", action: "BUY",
    tradeDate: f.tradeDate, quantity: f.quantity, price: f.price, amount: f.amount,
    entryMode: "APPLIED", appliedHoldingId: f.holdingId, appliedSnapshotId: f.snapshotId,
    sourceReference: f.id, sourceFileHash: f.workbookHash, parserVersion: f.id,
    rawSourceText: JSON.stringify({ scheme: f.name, description: "SIP Purchase - Instalment 5/236 Physical",
      date: f.tradeDate, nav: f.price, units: f.quantity, amount: f.amount }),
    rawIdentifiers: { isin: f.isin, folio: f.accountId, statementAmount: f.amount,
      statementNav: f.price, statementUnits: f.quantity, identityConfirmedBy: userId },
    notes: "Individually approved October purchase only. Earlier purchases and obsolete-history exclusion unchanged.",
  }).returning({ id: tradeTransactions.id });
  // Audited overlay preserves the original reconciled snapshot and its
  // purchase-date correction; the new trade and balance delta commit together.
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: "equity_holding", holdingId: f.holdingId, correctionMode: "OVERLAY", version: 2,
    beforeValues: state.effective,
    afterValues: { quantity: f.afterQuantity, purchaseValue, avgCost: purchaseValue / f.afterQuantity,
      marketPrice: nav.nav, currentValue, asOfDate: date,
      gainValue: currentValue - purchaseValue, gainPct: (currentValue / purchaseValue - 1) * 100,
      [receiptKey]: { approvalId: f.id, transactionId: trade.id, workbookHash: f.workbookHash,
        accountId: f.accountId, tradeDate: f.tradeDate, addedUnits: f.quantity, statementAmount: f.amount,
        beforeQuantity: f.beforeQuantity, afterQuantity: f.afterQuantity, appliedBy: userId } },
    reason: "Approved October SIP addition only; existing reconciled source, four purchases and R031 exclusion preserved.",
    actorUserId: userId,
  });
  return { applicable: true, applied: true, holdingId: f.holdingId, transactionId: trade.id };
}

export function registerApprovedFlexiOctoberPurchaseRoutes(app: Express) {
  const endpoint = "/api/portfolio-integrity/hdfc-flexi-october-purchase";
  app.get(endpoint, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const userId = (req.user as any).id;
      const state = await withTenantDbContext(userId, tenantId, tx => loadApprovedFlexiOctoberState(tx, tenantId));
      res.json({ applicable: state.applicable, applied: state.applicable && state.applied,
        canApply: await hasRole(userId, tenantId, "analyst") });
    } catch {
      res.status(409).json({ applicable: tenantId === f.tenantId,
        message: "The reviewed fund or history changed, or the purchase already exists. Nothing was changed." });
    }
  });
  app.post(endpoint, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
    if (tenantId !== f.tenantId) { res.status(404).json({ message: "No approved purchase in this workspace." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const overlay = await buildMfLiveNavOverlay();
      const nav = overlay.lookup({ isin: f.isin, quantity: f.afterQuantity });
      if (!nav) throw new Error("The exact fund NAV is unavailable. Nothing was changed.");
      res.json(await withTenantDbContext((req.user as any).id, tenantId, tx =>
        applyApprovedFlexiOctoberPurchase(tx, tenantId, (req.user as any).id, nav)));
    } catch (error) {
      res.status(409).json({ message: error instanceof Error ? error.message : "The purchase failed. Nothing was changed." });
    }
  });
}
