import { and, eq, or } from "drizzle-orm";
import { equityLineHoldings, entities, tradeTransactions, holdingCorrections, manualAssetCashFlows, assetValuationObservations } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildDatedStfHistory } from "./stf-dated-history";
import { attachStfHoldingPerformance } from "./stf-holding-performance";
import { buildMfLiveNavOverlay } from "./mfLiveNav";

export async function loadStfHoldingPerformance(userId: string, tenantId: string, holdings: any[]) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [owners, transactions, valuations, cashFlows] = await Promise.all([
      tx.select({ id: entities.id, name: entities.name }).from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
        or(eq(tradeTransactions.portfolioType, "SHORT_TERM_FUNDS"), eq(tradeTransactions.assetType, "short_term_fund")))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "SHORT_TERM_FUNDS"), eq(assetValuationObservations.sourceType, "MANUAL"))),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "SHORT_TERM_FUNDS"))),
    ]);
    return attachStfHoldingPerformance(holdings, transactions, owners, valuations, cashFlows,
      new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  });
}

export async function loadDatedStfHistory(userId: string, tenantId: string, from: string, to: string, today: string) {
  const data = await withTenantDbContext(userId, tenantId, async tx => {
    const [rows, owners, transactions, corrections, cashFlows, valuations] = await Promise.all([
      tx.select().from(equityLineHoldings).where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"))),
      tx.select({ id: entities.id, name: entities.name }).from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
        or(eq(tradeTransactions.portfolioType, "SHORT_TERM_FUNDS"), eq(tradeTransactions.assetType, "short_term_fund")))),
      tx.select().from(holdingCorrections).where(and(eq(holdingCorrections.tenantId, tenantId),
        eq(holdingCorrections.holdingFamily, "equity_line"))),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId), eq(manualAssetCashFlows.assetClass, "SHORT_TERM_FUNDS"))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "SHORT_TERM_FUNDS"), eq(assetValuationObservations.sourceType, "MANUAL"))),
    ]);
    const removed = corrections.filter(r => r.correctionMode === "REMOVAL").flatMap(r => {
      const source = (r.beforeValues as any)?.sourceHolding;
      return source?.bucket === "STF" ? [{ ...source, removedFromCurrentHoldings: true }] : [];
    });
    const holdings = await overlayHoldingRows(tx, tenantId, "equity_line", rows);
    return { holdings, removed, owners, transactions, corrections, cashFlows, valuations };
  });
  // Carry the strict AMFI match into historical NAV requests, including
  // legacy ETF rows whose saved ISIN/code is blank. No source row is edited.
  return buildDatedStfHistory({ ...data, from, to, today, navOverlay: await buildMfLiveNavOverlay() });
}