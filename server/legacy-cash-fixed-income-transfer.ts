import { and, eq, sql } from "drizzle-orm";
import {
  assetValuationObservations, bankCashAccounts, entities, equityLineHoldings,
  fixedIncomeHoldings, manualAssetCashFlows, tradeTransactions,
} from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import type { TenantDbTx } from "./tenantContext";

export class LegacyCashTransferError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

const normalized = (value: string | null | undefined) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

async function sourceForReview(tx: TenantDbTx, tenantId: string, id: string, lock = false) {
  const query = tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "CASH"), eq(equityLineHoldings.id, id),
  ));
  const [source] = lock ? await query.for("update") : await query;
  if (!source) throw new LegacyCashTransferError("This legacy cash row is not available in this workspace.", 404);
  if (source.reclassifiedToFixedIncomeId) throw new LegacyCashTransferError("This row was already moved to Fixed Income.");
  const [bankLink] = await tx.select({ id: bankCashAccounts.id }).from(bankCashAccounts).where(and(
    eq(bankCashAccounts.tenantId, tenantId), eq(bankCashAccounts.legacyHoldingId, id),
  )).limit(1);
  if (bankLink) throw new LegacyCashTransferError("This legacy row is already linked to a bank account. Review that account instead.");
  const [effective] = await overlayHoldingRows(tx, tenantId, "equity_line", [source]);
  const owners = await tx.select({ id: entities.id, name: entities.name }).from(entities)
    .where(eq(entities.tenantId, tenantId));
  const matches = owners.filter(owner => normalized(owner.name) === normalized(effective.entityName));
  if (matches.length !== 1) {
    throw new LegacyCashTransferError("The legacy owner is missing or ambiguous. Correct its owner before transferring.");
  }
  const currency = String((effective.rawRowJson as any)?.currency || "INR").trim().toUpperCase();
  if (currency !== "INR") throw new LegacyCashTransferError("This transfer supports INR deposits only. Review the currency first.");
  const rawValue = Number(effective.currentValue);
  const amount = Math.round(rawValue * 100) / 100;
  if (!Number.isFinite(rawValue) || rawValue <= 0 || Math.abs(rawValue - amount) > 0.005) {
    throw new LegacyCashTransferError("The cash value is missing or cannot be preserved to the paise. Review its source before transferring.");
  }
  return { source, effective, owner: matches[0], amount, currency };
}

export async function previewLegacyCashFixedDeposit(tx: TenantDbTx, tenantId: string, id: string) {
  const { effective, owner, amount, currency } = await sourceForReview(tx, tenantId, id);
  return {
    sourceId: id, name: effective.name, ownerId: owner.id, ownerName: owner.name,
    amount, currency, source: effective.source, sourceDate: effective.purchaseDate || null,
  };
}

export async function transferLegacyCashFixedDeposit(tx: TenantDbTx, input: {
  tenantId: string; userId: string; sourceId: string; ownerId: string;
  expectedAmount: number; instrumentName: string; depositSuffix: string; valuationDate: string;
}) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`legacy-cash-to-fd:${input.tenantId}:${input.sourceId}`}))`);
  const { source, effective, owner, amount } = await sourceForReview(tx, input.tenantId, input.sourceId, true);
  if (owner.id !== input.ownerId || amount !== input.expectedAmount) {
    throw new LegacyCashTransferError("The owner or value changed since review. Refresh the row and review it again.");
  }
  const [flows, valuations, trades] = await Promise.all([
    tx.select({ id: manualAssetCashFlows.id }).from(manualAssetCashFlows).where(and(
      eq(manualAssetCashFlows.tenantId, input.tenantId), eq(manualAssetCashFlows.assetClass, "CASH"),
      eq(manualAssetCashFlows.assetId, source.id),
    )).limit(1),
    tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, input.tenantId), eq(assetValuationObservations.assetClass, "CASH"),
      eq(assetValuationObservations.assetId, source.id),
    )).limit(1),
    tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, input.tenantId), eq(tradeTransactions.appliedHoldingId, source.id),
    )).limit(1),
  ]);
  if (flows.length || valuations.length || trades.length) {
    throw new LegacyCashTransferError("This row has linked dated history. Reconcile that history before transferring; nothing was moved.");
  }
  const existing = await tx.select({ id: fixedIncomeHoldings.id, name: fixedIncomeHoldings.instrumentName,
    notes: fixedIncomeHoldings.notes }).from(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.tenantId, input.tenantId), eq(fixedIncomeHoldings.entityId, owner.id),
    ));
  if (existing.some(row => normalized(row.name) === normalized(input.instrumentName)
    && row.notes?.includes(`Deposit reference ending ${input.depositSuffix}.`))) {
    throw new LegacyCashTransferError("A Fixed Income deposit with this name and reference already exists for this owner.");
  }
  const notes = [
    effective.notes?.trim(),
    `Moved from a legacy Bank & Cash row. Original label: ${source.name}.`,
    `Original source: ${source.source || "legacy CASH"}. Source record: ${source.id}.`,
    `Deposit reference ending ${input.depositSuffix}.`,
    "The source did not establish original principal, opening date, interest or maturity; these were not inferred.",
  ].filter(Boolean).join("\n");
  const [created] = await tx.insert(fixedIncomeHoldings).values({
    tenantId: input.tenantId, userId: input.userId, entityId: owner.id,
    instrumentName: input.instrumentName, instrumentType: "FIXED_DEPOSIT",
    quantity: 1, currentValue: amount, notes,
  }).returning();
  await tx.insert(assetValuationObservations).values({
    tenantId: input.tenantId, entityId: owner.id, assetClass: "FIXED_INCOME",
    assetId: created.id, assetName: input.instrumentName, valuationDate: input.valuationDate,
    amount: amount.toFixed(2), currency: "INR", sourceType: "MANUAL",
    evidenceReference: `legacy-cash:${source.id}`,
    evidenceMetadata: { sourceRecordId: source.id, originalSource: source.source,
      reviewerConfirmedDate: input.valuationDate },
    sourceFingerprint: `legacy-cash-to-fixed-income:${source.id}`,
    actorUserId: input.userId,
  });
  await tx.update(equityLineHoldings).set({
    reclassifiedToFixedIncomeId: created.id, reclassifiedAt: new Date(), updatedAt: new Date(),
  }).where(and(eq(equityLineHoldings.tenantId, input.tenantId), eq(equityLineHoldings.id, source.id)));
  return { id: created.id, sourceId: source.id, amount };
}