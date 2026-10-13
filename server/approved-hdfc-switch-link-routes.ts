import type { Express } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { tradeTransactions } from "@shared/schema";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { investmentIdentityWriteLockKey } from "./mf-reconciliation";
import { balancedRepair } from "./approved-balanced-advantage-repair";
import { overnightRepair } from "./approved-overnight-repair";
import { hdfcSwitchLinkRepair as repair, planHdfcSwitchLinks } from "./approved-hdfc-switch-links";

export async function loadHdfcSwitchLinks(tx: TenantDbTx, tenantId: string) {
  if (tenantId !== repair.tenantId) return { applicable: false } as const;
  const rows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, repair.entityId),
    inArray(tradeTransactions.isin, [balancedRepair.isin, overnightRepair.isin])));
  return { applicable: true, ...planHdfcSwitchLinks(rows) } as const;
}

export async function applyHdfcSwitchLinks(tx: TenantDbTx, tenantId: string, userId: string) {
  if (tenantId !== repair.tenantId) throw new Error("These links are not approved for this workspace.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await acquirePortfolioWriteLock(tx, tenantId, balancedRepair.portfolioId);
  const initial = await loadHdfcSwitchLinks(tx, tenantId);
  if (!initial.applicable) throw new Error("These links are not applicable.");
  const ids = initial.pairs.flatMap(p => [p.incoming.id!, p.outgoing.id!]).sort();
  // Use the same per-row advisory lock as the normal correction operation.
  for (const id of ids)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`trade-correction:${tenantId}:${id}`}))`);
  await tx.execute(sql`SELECT id FROM trade_transactions WHERE tenant_id = ${tenantId}
    AND entity_id = ${repair.entityId} AND isin IN (${balancedRepair.isin}, ${overnightRepair.isin}) FOR UPDATE`);
  const state = await loadHdfcSwitchLinks(tx, tenantId);
  if (!state.applicable) throw new Error("These links are not applicable.");
  if (state.applied) return { applicable: true, applied: true, pairs: 40, difference: state.difference };
  // Append audited link-only replacements. Never call a balance-changing trade handler.
  await tx.insert(tradeTransactions).values(state.pairs.flatMap(pair =>
    [pair.outgoing, pair.incoming].map(row => ({
      ...row, id: undefined, createdAt: undefined,
      correctionOfTransactionId: row.id, correctedByUserId: userId,
      sourceReference: repair.id, switchPairId: pair.pairId, switchLinkState: "LINKED",
      destinationKey: null, rowFingerprint: null,
      evidenceJson: { originalEvidence: row.evidenceJson, originalSourceReference: row.sourceReference,
        approvedHdfcSwitchLink: { repairId: repair.id, installment: pair.installment,
          outgoingId: pair.outgoing.id, incomingId: pair.incoming.id,
          sourceDate: pair.outgoing.tradeDate, destinationDate: pair.incoming.tradeDate,
          sourceAmount: pair.outgoing.amount, destinationAmount: pair.incoming.amount,
          difference: Number(pair.outgoing.amount) - Number(pair.incoming.amount) } },
    }))));
  const verified = await loadHdfcSwitchLinks(tx, tenantId);
  if (!verified.applicable || !verified.applied) throw new Error("Link verification failed. No links were saved.");
  return { applicable: true, applied: true, pairs: 40, difference: verified.difference };
}

export function registerApprovedHdfcSwitchLinks(app: Express) {
  const path = "/api/portfolio-integrity/hdfc-switch-links";
  app.get(path, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const state = await withTenantDbContext((req.user as any).id, tenantId,
        tx => loadHdfcSwitchLinks(tx, tenantId));
      res.json({ applicable: state.applicable, applied: state.applicable && state.applied,
        canApply: await hasRole((req.user as any).id, tenantId, "analyst") });
    } catch (error) {
      res.status(409).json({ applicable: tenantId === repair.tenantId,
        message: error instanceof Error ? error.message : "Could not check the reviewed links." });
    }
  });
  app.post(path, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    if (tenantId !== repair.tenantId) { res.status(404).json({ message: "No approved links in this workspace." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    try {
      res.json(await withTenantDbContext((req.user as any).id, tenantId,
        tx => applyHdfcSwitchLinks(tx, tenantId, (req.user as any).id)));
    } catch (error) {
      res.status(409).json({ message: error instanceof Error ? error.message : "No links were saved." });
    }
  });
}
