import { and, eq } from "drizzle-orm";
import { assetValuationObservations, entities, equityLineHoldings, manualAssetCashFlows } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildPromoterHistory } from "./promoter-dated-history";
export async function loadPromoterHistory(userId: string, tenantId: string, from: string, to: string, today: string) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [raw, owners, cashFlows, valuations] = await Promise.all([
      tx.select().from(equityLineHoldings).where(and(eq(equityLineHoldings.tenantId, tenantId),
        eq(equityLineHoldings.bucket, "PROMOTER"))),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "PROMOTER"))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "PROMOTER"))),
    ]);
    const nameCounts = new Map<string, number>();
    for (const owner of owners) {
      const key = owner.name.trim().toUpperCase();
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }
    const ownerId = (name: unknown) => {
      const key = String(name || "").trim().toUpperCase();
      return key && nameCounts.get(key) === 1
        ? owners.find(owner => owner.name.trim().toUpperCase() === key)?.id || null : null;
    };
    const holdings = (await overlayHoldingRows(tx, tenantId, "equity_line", raw))
      .map(row => ({ ...row, entityId: ownerId(row.entityName) }));
    return buildPromoterHistory({ from, to, today, holdings, cashFlows, valuations });
  });
}