import { and, eq } from "drizzle-orm";
import {
  assetValuationObservations,
  entities,
  insurancePolicies,
  manualAssetCashFlows,
} from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { buildInsuranceInvestmentHistory } from "./insurance-investment-dated-history";

export async function loadInsuranceInvestmentHistory(
  userId: string,
  tenantId: string,
  from: string,
  to: string,
  today: string,
  bridgeAsOf = false,
) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [policies, owners, cashFlows, valuations] = await Promise.all([
      tx.select().from(insurancePolicies).where(eq(insurancePolicies.tenantId, tenantId)),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, "INSURANCE_INVESTMENT"),
      )),
      tx.select().from(assetValuationObservations).where(and(
        eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, "INSURANCE_INVESTMENT"),
      )),
    ]);
    return buildInsuranceInvestmentHistory({
      from,
      to,
      today,
      bridgeAsOf,
      policies,
      cashFlows,
      valuations,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])),
    });
  });
}