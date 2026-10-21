import { and, eq, or } from "drizzle-orm";
import { debtFunds, entities, holdingCorrections, manualAssetCashFlows, assetValuationObservations, tradeTransactions } from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import { buildDatedDebtHistory } from "./debt-dated-history";
import { buildMfLiveNavOverlay } from "./mfLiveNav";
import { withTenantDbContext } from "./tenantContext";

export async function loadDatedDebtHistory(userId: string, tenantId: string, from: string, to: string, today: string) {
  const input = await withTenantDbContext(userId, tenantId, async tx => {
  const [raw, owners, transactions, cashFlows, valuations, corrections] = await Promise.all([
    tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId)),
    tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
    tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
      or(eq(tradeTransactions.portfolioType, "DEBT_FUND"), eq(tradeTransactions.assetType, "debt_fund")))),
    tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId), eq(manualAssetCashFlows.assetClass, "DEBT_FUND"))),
    tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
      eq(assetValuationObservations.assetClass, "DEBT_FUND"), eq(assetValuationObservations.sourceType, "MANUAL"))),
    tx.select().from(holdingCorrections).where(and(eq(holdingCorrections.tenantId, tenantId),
      eq(holdingCorrections.holdingFamily, "debt_fund"))),
  ]);
  const funds = await overlayHoldingRows(tx, tenantId, "debt_fund", raw);
  return { from, to, today, funds, transactions, cashFlows, valuations, corrections,
    ownerNames: new Map(owners.map(owner => [owner.id, owner.name])) };
  });
  // Release the database connection before bounded upstream NAV requests.
  return buildDatedDebtHistory({ ...input, navOverlay: await buildMfLiveNavOverlay() });
}