import { and, eq } from "drizzle-orm";
import {
  assetValuationObservations,
  entities,
  manualAssetCashFlows,
  propertyCapitalImprovements,
  realEstateProperties,
} from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { buildRealEstateHistory } from "./real-estate-dated-history";
import { attachCurrentRealEstateXirr } from "./real-estate-xirr";

export async function loadRealEstateXirr(userId: string, tenantId: string, properties: any[]) {
  if (properties.some(property => property.tenantId !== tenantId))
    throw new Error("Property XIRR workspace does not match.");
  return attachCurrentRealEstateXirr(properties,
    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
}

export async function loadRealEstateHistory(
  userId: string,
  tenantId: string,
  from: string,
  to: string,
  today: string,
  bridgeAsOf = false,
) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [rawProperties, owners, cashFlows, valuations, improvements] = await Promise.all([
      tx.select().from(realEstateProperties).where(eq(realEstateProperties.tenantId, tenantId)),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "REAL_ESTATE"),
      )),
      tx.select().from(assetValuationObservations).where(and(
        eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "REAL_ESTATE"),
      )),
      tx.select().from(propertyCapitalImprovements).where(
        eq(propertyCapitalImprovements.tenantId, tenantId)),
    ]);
    const properties = await overlayHoldingRows(tx, tenantId, "real_estate", rawProperties);
    return buildRealEstateHistory({
      from,
      to,
      today,
      bridgeAsOf,
      properties,
      cashFlows,
      valuations,
      improvements,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])),
    });
  });
}