import { and, eq, inArray, sql } from "drizzle-orm";
import {
  assetValuationObservations,
  equityHoldings,
  fixedIncomeHoldings,
  manualAssetCashFlows,
  portfolios,
  snapshots,
  tradeTransactions,
} from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import type { TenantDbTx } from "./tenantContext";

export class FixedIncomeTransferError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

function purchaseValue(row: any): number | null {
  const price = Number(row.purchasePrice), quantity = Number(row.quantity), current = Number(row.currentValue);
  if (!Number.isFinite(price) || price < 0) return null;
  if (!Number.isFinite(quantity) || quantity <= 1 || !Number.isFinite(current) || current <= 0) return price;
  const total = price * quantity;
  return Math.abs(Math.log(total / current)) < Math.abs(Math.log(price / current)) ? total : price;
}

function category(type: string) {
  if (type === "SGB") return "Commodity";
  if (["CORPORATE_BOND", "NCD", "ZERO_COUPON", "SECURITISED", "PREFERENCE_SHARE"].includes(type)) return "Debentures";
  return "Other";
}

export async function transferFixedIncomeToAlternatives(
  tx: TenantDbTx,
  input: { tenantId: string; userId: string; ids: string[]; valuationDate: string },
) {
  const ids = [...new Set(input.ids)];
  if (!ids.length || ids.length > 50 || ids.some(id => typeof id !== "string" || !id)) {
    throw new FixedIncomeTransferError("Choose between 1 and 50 Fixed Income entries.", 400);
  }
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fixed-income-to-alternatives:${input.tenantId}`}))`);
  const existingDestinations = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, input.tenantId), eq(portfolios.type, "ALTERNATIVES"),
    inArray(portfolios.provenance, ids.map(id => `fixed_income:${id}`)),
  ));
  const existingBySource = new Map(existingDestinations.map(row => [row.provenance, row]));
  const pendingIds = ids.filter(id => !existingBySource.has(`fixed_income:${id}`));
  const sources = pendingIds.length
    ? await tx.select().from(fixedIncomeHoldings).where(and(
        eq(fixedIncomeHoldings.tenantId, input.tenantId), inArray(fixedIncomeHoldings.id, pendingIds),
      )).for("update")
    : [];
  if (sources.length !== pendingIds.length) {
    throw new FixedIncomeTransferError("One or more Fixed Income entries changed or no longer exist. Refresh and try again.", 404);
  }
  const effective = await overlayHoldingRows(tx, input.tenantId, "fixed_income", sources);
  if (pendingIds.length) {
    const [flows, valuations, trades] = await Promise.all([
      tx.select({ id: manualAssetCashFlows.id }).from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.tenantId, input.tenantId), eq(manualAssetCashFlows.assetClass, "FIXED_INCOME"),
        inArray(manualAssetCashFlows.assetId, pendingIds),
      )).limit(1),
      tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(and(
        eq(assetValuationObservations.tenantId, input.tenantId), eq(assetValuationObservations.assetClass, "FIXED_INCOME"),
        inArray(assetValuationObservations.assetId, pendingIds),
      )).limit(1),
      tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
        eq(tradeTransactions.tenantId, input.tenantId), inArray(tradeTransactions.appliedHoldingId, pendingIds),
      )).limit(1),
    ]);
    if (flows.length || valuations.length || trades.length) {
      throw new FixedIncomeTransferError(
        "A selected entry has dated cash-flow, valuation, or transaction history. It cannot be moved until that history has an Alternatives equivalent.",
      );
    }
  }
  const allAlternatives = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, input.tenantId), eq(portfolios.type, "ALTERNATIVES"),
  ));
  for (const source of effective as any[]) {
    if (allAlternatives.some(destination =>
      (destination.entityId || null) === (source.entityId || null) &&
      destination.name.trim().toLocaleLowerCase("en") === source.instrumentName.trim().toLocaleLowerCase("en"))) {
      throw new FixedIncomeTransferError(`An Alternatives portfolio named "${source.instrumentName}" already exists for this owner.`);
    }
  }
  const created = [...existingDestinations];
  for (const source of effective as any[]) {
    const invested = purchaseValue(source);
    const description = [
      source.notes?.trim(),
      `Moved from Fixed Income. Original type: ${source.instrumentType}.`,
      source.isin ? `ISIN: ${source.isin}.` : null,
      source.maturityDate ? `Maturity date: ${source.maturityDate}.` : null,
      source.couponRate ? `Coupon: ${source.couponRate}.` : null,
      `Source record: fixed_income:${source.id}.`,
    ].filter(Boolean).join("\n");
    const [portfolio] = await tx.insert(portfolios).values({
      tenantId: input.tenantId, userId: input.userId, entityId: source.entityId || null,
      name: source.instrumentName, type: "ALTERNATIVES", category: category(source.instrumentType),
      manager: source.issuer || null, description, market: "India", currency: "INR",
      purchaseDate: source.purchaseDate || null, acquisitionDate: source.purchaseDate || null,
      acquisitionCost: invested, provenance: `fixed_income:${source.id}`,
    }).returning();
    const [snapshot] = await tx.insert(snapshots).values({
      portfolioId: portfolio.id, asOfDate: input.valuationDate,
      sourceName: "Fixed Income transfer", evidenceKind: "RECLASSIFICATION",
      totalValue: Number(source.currentValue),
    }).returning();
    const quantity = Number(source.quantity);
    const currentValue = Number(source.currentValue);
    await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id, entityId: source.entityId || null, companyName: source.instrumentName,
      isin: source.isin || null, market: "India", currency: "INR",
      quantity, avgCost: invested != null && quantity > 0 ? invested / quantity : null,
      purchaseValue: invested, marketPrice: quantity > 0 ? currentValue / quantity : null,
      currentValue, gainValue: invested == null ? null : currentValue - invested,
      gainPct: invested && invested > 0 ? (currentValue - invested) / invested * 100 : null,
      purchaseDate: source.purchaseDate || null,
      rawRowJson: { movedFrom: "FIXED_INCOME", sourceRecordId: source.id, source },
    });
    await tx.delete(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.tenantId, input.tenantId), eq(fixedIncomeHoldings.id, source.id),
    ));
    created.push(portfolio);
  }
  return { moved: effective.length, alreadyMoved: existingDestinations.length, portfolios: created };
}