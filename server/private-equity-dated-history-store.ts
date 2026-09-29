import { and, eq } from "drizzle-orm";
import { assetValuationObservations, entities, manualAssetCashFlows, privateEquityFunds } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildPrivateEquityHistory } from "./private-equity-dated-history";

export async function loadPrivateEquityHistory(
  userId: string,
  tenantId: string,
  from: string,
  to: string,
  today: string,
  bridgeAsOf = false,
) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [rawFunds, owners, cashFlows, valuations] = await Promise.all([
      tx.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenantId)),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "PRIVATE_EQUITY"),
      )),
      tx.select().from(assetValuationObservations).where(and(
        eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "PRIVATE_EQUITY"),
      )),
    ]);
    const funds = await overlayHoldingRows(tx, tenantId, "private_equity", rawFunds);
    return buildPrivateEquityHistory({
      from,
      to,
      today,
      bridgeAsOf,
      funds,
      cashFlows,
      valuations,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])),
    });
  });
}