import { and, eq } from "drizzle-orm";
import { assetValuationObservations, entities, manualAssetCashFlows, privateInvestments } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildPrivateInvestmentHistory } from "./private-investment-dated-history";
export async function loadPrivateInvestmentHistory(userId: string, tenantId: string,
  from: string, to: string, today: string, bridgeAsOf = false) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [raw, owners, cashFlows, valuations] = await Promise.all([
      tx.select().from(privateInvestments).where(eq(privateInvestments.tenantId, tenantId)),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "PRIVATE_INVESTMENT"))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "PRIVATE_INVESTMENT"))),
    ]);
    return buildPrivateInvestmentHistory({ from, to, today, bridgeAsOf,
      investments: await overlayHoldingRows(tx, tenantId, "private_investment", raw),
      cashFlows, valuations, ownerNames: new Map(owners.map(owner => [owner.id, owner.name])) });
  });
}