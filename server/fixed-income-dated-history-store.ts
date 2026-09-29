import { and, eq, isNull, or } from "drizzle-orm";
import { fixedIncomeHoldings, entities, manualAssetCashFlows, assetValuationObservations, tradeTransactions } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildFixedIncomeHistory } from "./fixed-income-dated-history";

export async function loadFixedIncomeHistory(userId: string, tenantId: string, from: string, to: string, today: string,
  bridgeAsOf = false) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [raw, owners, cashFlows, valuations, transactions] = await Promise.all([
      tx.select().from(fixedIncomeHoldings).where(and(
        eq(fixedIncomeHoldings.tenantId, tenantId), isNull(fixedIncomeHoldings.reclassifiedAt),
      )),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId), eq(manualAssetCashFlows.assetClass, "FIXED_INCOME"))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId), eq(assetValuationObservations.assetClass, "FIXED_INCOME"))),
      tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
        or(eq(tradeTransactions.portfolioType, "FIXED_INCOME"), eq(tradeTransactions.assetType, "fixed_income")))),
    ]);
    const holdings = await overlayHoldingRows(tx, tenantId, "fixed_income", raw);
    const activeIds = new Set(raw.map(row => row.id));
    return buildFixedIncomeHistory({ from, to, today, bridgeAsOf, holdings,
      cashFlows: cashFlows.filter(row => activeIds.has(row.assetId)),
      valuations: valuations.filter(row => activeIds.has(row.assetId)),
      transactions,
      ownerNames: new Map(owners.map(o => [o.id, o.name])) });
  });
}