import type { Express } from "express";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { entities, equityHoldings, equityLineHoldings, holdingCorrections, portfolios,
  snapshots, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { investmentIdentityWriteLockKey } from "./mf-reconciliation";
import { buildMfLiveNavOverlay, isAmfiNavDateStale } from "./mfLiveNav";
import { overnightRepair as f, approvedOvernightPlan } from "./approved-overnight-repair";

const receiptKey = "approvedOvernightRepair";
export async function loadApprovedOvernightState(tx: TenantDbTx, tenantId: string) {
  if (tenantId !== f.tenantId) return { applicable: false } as const;
  // Durable audit receipt prevents a repeat even if the repaired position is later edited/removed.
  const receipts = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_line"),
    sql`${holdingCorrections.afterValues}->${receiptKey}->>'repairId' = ${f.id}`));
  if (receipts.length > 1) throw new Error("Multiple repair receipts exist. Nothing was changed.");
  if (receipts.length === 1) return { applicable: true, applied: true,
    appliedAt: receipts[0].createdAt,
    holdingId: receipts[0].holdingId } as const;
  const [owner] = await tx.select().from(entities).where(and(
    eq(entities.tenantId, tenantId), eq(entities.id, f.entityId)));
  if (!owner) throw new Error("The approved owner no longer exists. Nothing was changed.");
  const rows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, f.entityId),
    ilike(tradeTransactions.name, "%HDFC Overnight%")));
  const plan = approvedOvernightPlan(rows);
  const children = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), or(
      inArray(tradeTransactions.correctionOfTransactionId, rows.map(r => r.id)),
      inArray(tradeTransactions.reversalOfTransactionId, rows.map(r => r.id)))));
  if (children.some(r => !rows.some(original => original.id === r.id)))
    throw new Error("A reviewed entry has a newer correction. Nothing was changed.");
  const audit = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_line"),
    eq(holdingCorrections.holdingId, f.removedHoldingId)));
  const source = (audit[0]?.beforeValues as any)?.sourceHolding;
  if (audit.length !== 1 || audit[0].version !== 1 ||
    !(audit[0].afterValues as any)?.removedFromCurrentHoldings ||
    source?.id !== f.removedHoldingId || source?.bucket !== "STF" ||
    source?.entityName !== owner.name || Math.fround(Number(source?.quantity)) !== Math.fround(9035.45))
    throw new Error("The approved removal evidence changed. Nothing was changed.");
  const lineRows = await tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF")));
  if (lineRows.some(h => h.id === f.removedHoldingId ||
    (h.entityName === owner.name && (h.isin === f.isin || /HDFC\s+Overnight/i.test(h.name)))))
    throw new Error("A matching short-term fund entry already exists. Nothing was changed.");
  const [book] = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), eq(portfolios.id, f.sourcePortfolioId)));
  const [latest] = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, f.sourcePortfolioId))
    .orderBy(desc(snapshots.createdAt), desc(snapshots.id)).limit(1);
  const [zero] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, f.zeroHoldingId));
  if (book?.entityId !== f.entityId || latest?.id !== f.sourceSnapshotId ||
    zero?.snapshotId !== f.sourceSnapshotId || zero.isin !== f.isin || zero.accountId !== f.accountId ||
    zero.quantity !== 0 || zero.currentValue !== 0 || zero.purchaseValue !== 0)
    throw new Error("The reviewed statement/register state changed. Nothing was changed.");
  // Older snapshots are evidence, not duplicate live positions. Check latest snapshots only.
  const matches = await tx.select({ holding: equityHoldings, book: portfolios })
    .from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId)).where(and(
      eq(portfolios.tenantId, tenantId), eq(equityHoldings.isin, f.isin),
      eq(equityHoldings.accountId, f.accountId),
      or(eq(equityHoldings.entityId, f.entityId), eq(portfolios.entityId, f.entityId)),
      sql`${snapshots.id} = (SELECT s.id FROM snapshots s WHERE s.portfolio_id = ${portfolios.id}
        ORDER BY s.created_at DESC, s.id DESC LIMIT 1)`));
  if (matches.some(r => r.holding.quantity !== 0 || r.holding.currentValue !== 0))
    throw new Error("A matching current statement position already exists. Nothing was changed.");
  return { applicable: true, applied: false, owner, rows, plan } as const;
}

export async function applyApprovedOvernightRepair(tx: TenantDbTx, tenantId: string, userId: string,
  nav: { nav: number; date: string }) {
  if (tenantId !== f.tenantId) throw new Error("This repair is not approved for this workspace.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await acquirePortfolioWriteLock(tx, tenantId, f.sourcePortfolioId);
  // Lock the exact reviewed evidence rows against simultaneous transaction edits.
  await tx.execute(sql`SELECT id FROM trade_transactions WHERE tenant_id = ${tenantId}
    AND entity_id = ${f.entityId} AND name ILIKE '%HDFC Overnight%' FOR UPDATE`);
  const state = await loadApprovedOvernightState(tx, tenantId);
  if (!state.applicable || state.applied) return state;
  const navDate = assetDateToIso(nav.date);
  if (!navDate || !Number.isFinite(nav.nav) || nav.nav <= 0 || isAmfiNavDateStale(nav.date))
    throw new Error("A fresh dated NAV for the exact ISIN is required. Nothing was changed.");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const averageCost = f.cashPaid / f.purchaseUnits;
  const remainingCost = averageCost * f.quantity; // One verified purchase lot, not a saved snapshot cost.
  const receipt = { repairId: f.id, sourceHistoryHash: f.historyHash, workbookHash: f.workbookHash,
    folio: f.accountId, entityId: f.entityId, originalHoldingId: f.removedHoldingId,
    appliedOn: today, appliedBy: userId, purchaseCashPaid: f.cashPaid,
    purchaseAllocation: f.allocation, costMethod: "single_purchase_cash_paid_per_unit",
    remainingCost, sourceQuantity: f.quantity, switches: 40, switchAmount: 36000000,
    destinationLinksVerified: false };
  const [holding] = await tx.insert(equityLineHoldings).values({
    tenantId, userId, bucket: "STF", name: f.name, entityName: state.owner.name, isin: f.isin,
    quantity: f.quantity, avgCost: averageCost, purchaseValue: remainingCost, purchaseDate: f.purchaseDate,
    marketPrice: nav.nav, currentValue: f.quantity * nav.nav, irrPct: null,
    source: "APPROVED_WORKBOOK_REPAIR",
    rawRowJson: { accountId: f.accountId, entityId: f.entityId, sourceKind: "manual",
      valuationDate: navDate, quantityAsOfDate: today, [receiptKey]: receipt },
  }).returning();
  const reversals: (typeof tradeTransactions.$inferInsert)[] = [];
  const replacements: (typeof tradeTransactions.$inferInsert)[] = [];
  for (const item of state.plan) {
    const old = item.original;
    // Evidence-only inverses: do not invoke normal trade handlers, which would change balances.
    reversals.push({
      ...old, id: undefined, createdAt: undefined,
      action: old.action === "BUY" ? "SELL" : old.action === "SELL" ? "BUY" : "SWITCH_IN",
      amount: old.amount == null ? null : -Number(old.amount),
      reversalOfTransactionId: old.id, correctionOfTransactionId: null,
      reversalReason: "Individually approved HDFC Overnight workbook replacement; history-only inverse.",
      entryMode: "HISTORY_ONLY", correctedByUserId: userId, sourceReference: f.id,
      rowFingerprint: null, destinationKey: null, switchPairId: null,
      switchLinkState: "NOT_APPLICABLE",
    });
    const sourceRow = { scheme: f.name, description: item.installment == null ? "Purchase Physical" :
      `Switch Out - To HDFC Balanced Advantage Fund-DIR-Gr - Instalment ${item.installment}/40`,
      date: item.tradeDate, nav: item.price, units: item.quantity,
      amount: item.installment == null ? f.allocation : -item.amount };
    replacements.push({
      tenantId, entityId: f.entityId, entityName: state.owner.name,
      portfolioId: null, portfolioName: "Short Term Funds", portfolioType: "SHORT_TERM_FUNDS",
      assetType: "mutual_fund", name: f.name, isin: f.isin, accountId: f.accountId, currency: "INR",
      action: item.action, tradeDate: item.tradeDate, quantity: item.quantity, price: item.price,
      amount: item.amount, grossAmount: item.installment == null ? f.cashPaid : null,
      avgCostAtSale: item.installment == null ? null : averageCost,
      realizedGain: item.installment == null ? null : item.amount - item.quantity * averageCost,
      appliedHoldingId: holding.id, entryMode: "HISTORY_ONLY",
      correctionOfTransactionId: old.id, correctedByUserId: userId,
      switchPairId: null, switchLinkState: item.installment == null ? "NOT_APPLICABLE" : "UNLINKED",
      sourceReference: `${f.id}:${item.installment ?? "purchase"}`, parserVersion: f.id,
      sourceFileHash: f.workbookHash, rawSourceText: JSON.stringify(sourceRow),
      rawIdentifiers: { isin: f.isin, folio: f.accountId, statementUnits: item.quantity,
        statementAmount: sourceRow.amount, statementNav: item.price, repairId: f.id,
        ...(item.installment == null ? { cashPaid: f.cashPaid, netAllocation: f.allocation } :
          { destinationScheme: "HDFC Balanced Advantage Fund-DIR-Gr", installment: item.installment }) },
    });
  }
  const reversalIds = (await tx.insert(tradeTransactions).values(reversals)
    .returning({ id: tradeTransactions.id })).map(r => r.id);
  const replacementIds = (await tx.insert(tradeTransactions).values(replacements)
    .returning({ id: tradeTransactions.id })).map(r => r.id);
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: "equity_line", holdingId: holding.id, correctionMode: "DIRECT", version: 1,
    beforeValues: { missing: true, originalHoldingId: f.removedHoldingId },
    afterValues: { quantity: f.quantity, isin: f.isin, accountId: f.accountId,
      [receiptKey]: { ...receipt, replacementIds, reversalIds } },
    reason: "Approved workbook history replacement and residual-only restoration. Other positions unchanged.",
    actorUserId: userId,
  });
  return { applicable: true, applied: true, holdingId: holding.id };
}

export function registerApprovedOvernightRepairRoutes(app: Express) {
  const endpoint = "/api/portfolio-integrity/hdfc-overnight-repair";
  app.get(endpoint, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const userId = (req.user as any).id;
      const state = await withTenantDbContext(userId, tenantId, tx => loadApprovedOvernightState(tx, tenantId));
      res.json({ applicable: state.applicable, applied: state.applicable && state.applied,
        canApply: await hasRole(userId, tenantId, "analyst") });
    } catch {
      res.status(409).json({ applicable: tenantId === f.tenantId,
        message: "The reviewed evidence changed or a matching position exists. Nothing was changed." });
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
      if (!nav) throw new Error("The exact fund NAV is unavailable. Nothing was changed.");
      res.json(await withTenantDbContext((req.user as any).id, tenantId, tx =>
        applyApprovedOvernightRepair(tx, tenantId, (req.user as any).id, nav)));
    } catch (error) {
      res.status(409).json({ message: error instanceof Error ? error.message : "The repair failed. Nothing was changed." });
    }
  });
}
