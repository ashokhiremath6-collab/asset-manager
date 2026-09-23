import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  assetValuationObservations,
  equityHoldings,
  fixedIncomeHoldings,
  manualAssetCashFlows,
  pmsCashFlows,
  portfolios,
  snapshots,
  tradeTransactions,
} from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import type { TenantDbTx } from "./tenantContext";
import { activeCashFlows, buildPmsFundGroupKey } from "./pms-cash-flow-xirr";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";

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
  const [sourceFlows, sourceValuations, candidateTrades] = pendingIds.length ? await Promise.all([
      tx.select().from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.tenantId, input.tenantId), eq(manualAssetCashFlows.assetClass, "FIXED_INCOME"),
        inArray(manualAssetCashFlows.assetId, pendingIds),
      )),
      tx.select().from(assetValuationObservations).where(and(
        eq(assetValuationObservations.tenantId, input.tenantId), eq(assetValuationObservations.assetClass, "FIXED_INCOME"),
        inArray(assetValuationObservations.assetId, pendingIds),
      )),
      tx.select().from(tradeTransactions).where(and(
        eq(tradeTransactions.tenantId, input.tenantId),
        or(inArray(tradeTransactions.appliedHoldingId, pendingIds),
          eq(tradeTransactions.portfolioType, "FIXED_INCOME"),
          eq(tradeTransactions.assetType, "fixed_income")),
      )),
    ]) : [[], [], []] as any;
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
    const flows = sourceFlows.filter((row: any) => row.assetId === source.id);
    const valuationSelection = selectLatestActiveManualValuation(
      sourceValuations.filter((row: any) => row.assetId === source.id));
    if (valuationSelection.malformed) {
      throw new FixedIncomeTransferError(`"${source.instrumentName}" has an invalid dated valuation. Correct it before moving.`);
    }
    const valuationsByDate = new Map<string, any[]>();
    for (const row of valuationSelection.active as any[]) {
      const sameDay = valuationsByDate.get(row.valuationDate) || [];
      sameDay.push(row); valuationsByDate.set(row.valuationDate, sameDay);
    }
    for (const [date, rows] of valuationsByDate) {
      if (new Set(rows.map(row => Number(row.amount))).size > 1) {
        throw new FixedIncomeTransferError(`"${source.instrumentName}" has conflicting valuations on ${date}. Correct or reverse the superseded evidence.`);
      }
    }
    const matchedTrades = candidateTrades.filter((trade: any) =>
      trade.appliedHoldingId === source.id || (!trade.appliedHoldingId &&
        (trade.entityId || null) === (source.entityId || null) &&
        ((trade.isin && source.isin && trade.isin === source.isin) ||
          String(trade.name || "").trim().toUpperCase() === String(source.instrumentName).trim().toUpperCase())));
    for (const trade of matchedTrades) {
      const matches = (effective as any[]).filter(other =>
        trade.appliedHoldingId === other.id || (!trade.appliedHoldingId &&
          (trade.entityId || null) === (other.entityId || null) &&
          ((trade.isin && other.isin && trade.isin === other.isin) ||
            String(trade.name || "").trim().toUpperCase() === String(other.instrumentName).trim().toUpperCase())));
      if (matches.length !== 1) {
        throw new FixedIncomeTransferError(`Trade history for "${source.instrumentName}" matches more than one selected entry. Reconcile its holding link before moving.`);
      }
    }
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
    const quantity = Number(source.quantity);
    const currentValue = Number(source.currentValue);
    const activeValuations = [...valuationsByDate.entries()].map(([date, rows]) => ({
      date, amount: Number(rows[0].amount), sourceValuationIds: rows.map(row => row.id),
    }));
    const transferDateMark = activeValuations.find(mark => mark.date === input.valuationDate);
    if (transferDateMark && Math.abs(transferDateMark.amount - currentValue) > 0.01) {
      throw new FixedIncomeTransferError(`"${source.instrumentName}" has a ${input.valuationDate} valuation that does not match its current value.`);
    }
    if (!transferDateMark) activeValuations.push({
      date: input.valuationDate, amount: currentValue, sourceValuationIds: [],
    });
    for (const mark of activeValuations.sort((a, b) => a.date.localeCompare(b.date))) {
      const [snapshot] = await tx.insert(snapshots).values({
        portfolioId: portfolio.id, asOfDate: mark.date,
        sourceName: mark.sourceValuationIds.length ? "Fixed Income valuation history" : "Fixed Income transfer",
        evidenceKind: mark.sourceValuationIds.length ? "MIGRATED_VALUATION" : "RECLASSIFICATION",
        totalValue: mark.amount,
      }).returning();
      await tx.insert(equityHoldings).values({
        snapshotId: snapshot.id, entityId: source.entityId || null, companyName: source.instrumentName,
        isin: source.isin || null, market: "India", currency: "INR",
        quantity, avgCost: invested != null && quantity > 0 ? invested / quantity : null,
        purchaseValue: invested, marketPrice: quantity > 0 ? mark.amount / quantity : null,
        currentValue: mark.amount, gainValue: invested == null ? null : mark.amount - invested,
        gainPct: invested && invested > 0 ? (mark.amount - invested) / invested * 100 : null,
        purchaseDate: source.purchaseDate || null,
        rawRowJson: { movedFrom: "FIXED_INCOME", sourceRecordId: source.id,
          sourceValuationIds: mark.sourceValuationIds, source },
      });
    }
    const fundGroupKey = buildPmsFundGroupKey({
      name: source.instrumentName, entityId: source.entityId || null, currency: "INR",
    });
    // Production may retain an older immutable-ledger trigger that rejects a
    // null entity even when both source and destination are intentionally
    // unassigned. In that case the original append-only Fixed Income ledger
    // remains authoritative and is projected through the destination portfolio
    // at read time. Never assign a fabricated owner just to satisfy that trigger.
    const projectSourceLedger = !source.entityId && flows.length > 0;
    const pendingFlows = projectSourceLedger ? [] : [...flows];
    const destinationFlowIds = new Map<string, string>();
    while (pendingFlows.length) {
      const index = pendingFlows.findIndex((row: any) =>
        row.entryKind === "ORIGINAL" || (row.supersedesId && destinationFlowIds.has(row.supersedesId)));
      if (index < 0) throw new FixedIncomeTransferError(`Cash-flow correction history for "${source.instrumentName}" is incomplete.`);
      const [row] = pendingFlows.splice(index, 1);
      const [createdFlow] = await tx.insert(pmsCashFlows).values({
        portfolioId: portfolio.id, tenantId: input.tenantId, entityId: row.entityId || null,
        date: row.date, amount: Number(row.amount), grossAmount: row.grossAmount == null ? null : Number(row.grossAmount),
        withholdingTax: row.withholdingTax == null ? null : Number(row.withholdingTax),
        type: row.type, description: row.description, currency: row.currency, sourceType: row.sourceType,
        evidenceReference: row.evidenceReference, fundGroupKey,
        evidenceIdentity: row.entryKind === "ORIGINAL" ? `fixed_income:cash_flow:${row.id}` : null,
        evidenceMetadata: { movedFrom: "FIXED_INCOME", sourceAssetId: source.id, sourceCashFlowId: row.id },
        entryKind: row.entryKind, supersedesId: row.supersedesId ? destinationFlowIds.get(row.supersedesId)! : null,
        actorUserId: row.actorUserId,
      }).returning({ id: pmsCashFlows.id });
      destinationFlowIds.set(row.id, createdFlow.id);
    }
    if (!projectSourceLedger && activeCashFlows(flows).length && !destinationFlowIds.size) {
      throw new FixedIncomeTransferError(`Cash-flow history for "${source.instrumentName}" could not be migrated.`);
    }
    if (matchedTrades.length) {
      await tx.update(tradeTransactions).set({
        portfolioId: portfolio.id, portfolioName: portfolio.name,
        portfolioType: "ALTERNATIVES", assetType: "alternatives",
      }).where(inArray(tradeTransactions.id, matchedTrades.map((trade: any) => trade.id)));
    }
    await tx.update(fixedIncomeHoldings).set({
      reclassifiedToPortfolioId: portfolio.id, reclassifiedAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(fixedIncomeHoldings.tenantId, input.tenantId), eq(fixedIncomeHoldings.id, source.id)));
    created.push(portfolio);
  }
  return { moved: effective.length, alreadyMoved: existingDestinations.length, portfolios: created };
}