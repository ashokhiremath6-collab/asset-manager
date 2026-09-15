import { and, eq, sql } from "drizzle-orm";
import { assetDateToIso } from "@shared/asset-date";
import { debtFunds, entities, equityLineHoldings, holdingCorrections, mfReconciliationEvents, mfReconciliationItems, tradeTransactions,
  type MfReconciliationItem, type MfReconciliationRun } from "@shared/schema";
import type { TenantDbTx } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { holdingKey, investmentIdentityWriteLockKey, positionIdentityLockKey, type CurrentHolding } from "./mf-reconciliation";
import { stfTradeIdentityLockKey } from "./stf-trade";

const reject = (message: string): never => { throw Object.assign(new Error(message), { code: "APPLY_CONFLICT" }); };
export async function applyMfShortTermRegister(tx: TenantDbTx, tenantId: string, actor: string,
  run: MfReconciliationRun, item: MfReconciliationItem, targetId: string | undefined,
  loadCurrent: () => Promise<CurrentHolding[]>) {
  if (item.tenantId !== tenantId || run.tenantId !== tenantId || item.runId !== run.id ||
    !item.assignedEntityId || ["APPLIED", "IGNORED"].includes(item.resolution || "") || item.matchStatus === "SOURCE_DUPLICATE")
    reject("This reconciliation item cannot be applied. Refresh and review it.");
  if ((item.sourceRawJson as any)?.publicIdentity?.register !== "STF")
    reject("Confirm Short Term Funds as the destination before applying.");
  if (!targetId && item.matchStatus !== "MISSING") reject("Only a missing holding can be added. Review existing candidates.");
  const date = assetDateToIso(run.sourceAsOfDate);
  if (!date || date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
    reject("A valid, non-future statement date is required.");
  if (item.sourceUnits == null || item.sourceValue == null || !Number.isFinite(item.sourceUnits) ||
    !Number.isFinite(item.sourceValue) || item.sourceUnits < 0 || item.sourceValue < 0)
    reject("Statement units and current value are required.");
  const [owner] = await tx.select().from(entities).where(and(eq(entities.id, item.assignedEntityId!), eq(entities.tenantId, tenantId)));
  if (!owner) reject("The owner is not in this workspace.");
  const [initial] = targetId ? await tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.id, targetId), eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"),
  )) : [];
  if (targetId && !initial) reject("Short Term Fund not found.");
  if (targetId) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_line:" + targetId}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${stfTradeIdentityLockKey({
    tenantId, holding: initial || null, requestedName: item.sourceSchemeName, requestedEntityName: owner.name,
  })}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${positionIdentityLockKey(tenantId, item.sourceIsin, item.sourceFolio)}))`);
  const rows = await overlayHoldingRows(tx, tenantId, "equity_line", await tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"),
  )));
  const target = targetId ? rows.find(row => row.id === targetId) : undefined;
  if (targetId && (!target || target.entityName !== owner.name)) reject("The selected fund belongs to another owner.");
  const key = holdingKey(item.sourceIsin, item.sourceFolio);
  const folio = (row: any) => row.accountId || row.rawRowJson?.accountId || row.rawRowJson?.folioNo || "";
  if (rows.some(row => row.id !== targetId && holdingKey(row.isin, folio(row)) === key))
    reject("This ISIN and folio already exist in Short Term Funds. Link the existing fund instead.");
  const debts = await tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId));
  if (debts.some(row => holdingKey(row.sourceIsin, row.sourceFolio) === key) ||
      (await loadCurrent()).some(row => holdingKey(row.isin, row.accountId) === key))
    reject("This ISIN and folio already exist in another destination. Do not create a duplicate holding.");
  if (target) {
    if ((target.isin && target.isin.trim().toUpperCase() !== item.sourceIsin?.trim().toUpperCase()) ||
      (folio(target) && String(folio(target)).trim().toUpperCase() !== item.sourceFolio?.trim().toUpperCase()))
      reject("The selected fund has a different ISIN or folio.");
    const priorDate = assetDateToIso((target.rawRowJson as any)?.asOfDate);
    if (priorDate && priorDate > date!) reject("This statement is older than the current valuation.");
    const later = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.appliedHoldingId, target.id),
      sql`${tradeTransactions.tradeDate} > ${date}`,
    )).limit(1);
    if (later.length) reject("Later transactions exist. Use a newer statement.");
  }
  const purchaseValue = target?.purchaseValue ?? item.sourceTotalCost ??
    (item.sourceAvgCost != null ? item.sourceAvgCost * item.sourceUnits! : null);
  const values = {
    isin: item.sourceIsin, quantity: item.sourceUnits, currentValue: item.sourceValue,
    marketPrice: item.sourceNav ?? (item.sourceUnits! > 0 ? item.sourceValue! / item.sourceUnits! : 0),
    purchaseValue, avgCost: target?.avgCost ?? (purchaseValue != null && item.sourceUnits! > 0 ? purchaseValue / item.sourceUnits! : null),
    rawRowJson: { ...((target?.rawRowJson as object) || {}), accountId: item.sourceFolio, asOfDate: date,
      entityId: owner.id, reconciliationItemId: item.id, reconciliationRunId: run.id },
    updatedAt: new Date(),
  };
  let saved;
  if (target) {
    const history = await tx.select().from(holdingCorrections).where(and(eq(holdingCorrections.tenantId, tenantId),
      eq(holdingCorrections.holdingFamily, "equity_line"), eq(holdingCorrections.holdingId, target.id))).orderBy(holdingCorrections.version);
    await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor, holdingFamily: "equity_line",
      holdingId: target.id, version: (history.at(-1)?.version || 0) + 1, correctionMode: "DIRECT",
      beforeValues: target, afterValues: { ...values, accountId: item.sourceFolio, asOfDate: date }, reason: "User linked a verified MF Central statement to Short Term Funds." });
    [saved] = await tx.update(equityLineHoldings).set(values).where(and(eq(equityLineHoldings.id, target.id), eq(equityLineHoldings.tenantId, tenantId))).returning();
  } else {
    [saved] = await tx.insert(equityLineHoldings).values({ tenantId, userId: actor, bucket: "STF",
      name: item.sourceSchemeName || item.sourceIsin!, entityName: owner.name, source: "MF Central reconciliation", ...values }).returning();
  }
  await tx.update(mfReconciliationItems).set({ resolution: "APPLIED", appliedAt: new Date(), appliedByUserId: actor,
    reviewedAt: new Date(), reviewedByUserId: actor }).where(and(eq(mfReconciliationItems.id, item.id), eq(mfReconciliationItems.tenantId, tenantId)));
  await tx.insert(mfReconciliationEvents).values({ tenantId, runId: run.id, itemId: item.id,
    action: target ? "LINK_EXISTING" : "ADD_NEW", actorUserId: actor,
    beforeStateJson: { resolution: item.resolution, shortTermFund: target || null },
    afterStateJson: { resolution: "APPLIED", destination: "SHORT_TERM_FUND", register: "STF", shortTermFund: saved },
    evidenceJson: { shortTermFund: { before: target || null, after: saved } },
  });
  return saved;
}