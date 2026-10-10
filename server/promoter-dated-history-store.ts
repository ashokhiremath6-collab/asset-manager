import { and, eq } from "drizzle-orm";
import { assetValuationObservations, entities, equityLineHoldings, manualAssetCashFlows } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { storage } from "./storage";
import { reviewedPromoterCashFlows } from "./reviewed-full-stock-histories";
import { overlayHoldingRows } from "./holding-corrections";
import { buildEquityLineHistory, type EquityLineHistoryClass } from "./promoter-dated-history";
import { aggregatePeriodRows } from "@shared/period-report";
import { matchesIdentitySafeEntityScope, uniqueNamesForSelectedEntities } from "@shared/entity-scope";
type IiflScope = { entityIds: string[] | null; includeUnassigned: boolean };
export function scopeIiflHistory(history: ReturnType<typeof buildEquityLineHistory>,
  owners: { id: string; name: string }[], scope: IiflScope) {
  const selected = scope.entityIds === null ? null : new Set(scope.entityIds);
  if (selected && [...selected].some(id => !owners.some(owner => owner.id === id)))
    throw Object.assign(new Error("One or more selected entities are not in this workspace"), { status: 400 });
  const entityScope = { entityIds: selected,
    uniqueEntityNames: uniqueNamesForSelectedEntities(owners, selected),
    includeUnassigned: scope.includeUnassigned };
  const investments = history.investments.filter(row => matchesIdentitySafeEntityScope(row, entityScope));
  return { ...history, investments,
    totals: [aggregatePeriodRows(investments, "IIFL", "INR", history.from, history.to)] };
}
async function loadEquityLineHistory(userId: string, tenantId: string, from: string, to: string, today: string,
  assetClass: EquityLineHistoryClass, scope?: IiflScope, bridgeAsOf = false) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [raw, owners, cashFlows, valuations] = await Promise.all([
      tx.select().from(equityLineHoldings).where(and(eq(equityLineHoldings.tenantId, tenantId),
        eq(equityLineHoldings.bucket, assetClass))),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
      tx.select().from(manualAssetCashFlows).where(and(eq(manualAssetCashFlows.tenantId, tenantId),
        eq(manualAssetCashFlows.assetClass, assetClass))),
      tx.select().from(assetValuationObservations).where(and(eq(assetValuationObservations.tenantId, tenantId),
        eq(assetValuationObservations.assetClass, assetClass))),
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
      .map(row => ({ ...row, entityId: ownerId(row.entityName),
        ownerAmbiguous: !!row.entityName && nameCounts.get(String(row.entityName).trim().toUpperCase()) !== 1 }));
    const effectiveCashFlows = assetClass === "PROMOTER"
      ? reviewedPromoterCashFlows(await storage.getTradeTransactions(tenantId, tx), cashFlows, tenantId) : cashFlows;
    const history = buildEquityLineHistory({ from, to, today, holdings, cashFlows: effectiveCashFlows, valuations, bridgeAsOf }, assetClass);
    return scope ? scopeIiflHistory(history, owners, scope) : history;
  });
}
export const loadPromoterHistory = (userId: string, tenantId: string, from: string, to: string, today: string,
  bridgeAsOf = false) =>
  loadEquityLineHistory(userId, tenantId, from, to, today, "PROMOTER", undefined, bridgeAsOf);
export const loadIiflHistory = (userId: string, tenantId: string, from: string, to: string, today: string,
  scope?: IiflScope, bridgeAsOf = false) =>
  loadEquityLineHistory(userId, tenantId, from, to, today, "IIFL", scope, bridgeAsOf);