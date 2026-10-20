import { and, eq } from "drizzle-orm";
import { assetValuationObservations, entities, equityLineHoldings, manualAssetCashFlows } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { storage } from "./storage";
import { reviewedPromoterCashFlows } from "./reviewed-full-stock-histories";
import { overlayHoldingRows } from "./holding-corrections";
import { buildEquityLineHistory, type EquityLineHistoryClass } from "./promoter-dated-history";
import { aggregatePeriodRows, aggregateStatementPeriodRows } from "@shared/period-report";
import { matchesIdentitySafeEntityScope, uniqueNamesForSelectedEntities } from "@shared/entity-scope";
import { nearestRecordedHistory } from "./nearest-recorded-history";
import { loadIiflPortfolioStatements, readIiflStatementPositions } from "./iifl-portfolio-estimate";
type IiflScope = { entityIds: string[] | null; includeUnassigned: boolean };
export function scopeIiflHistory(history: ReturnType<typeof buildEquityLineHistory>,
  owners: { id: string; name: string }[], scope: IiflScope, nearestStatements = false) {
  const selected = scope.entityIds === null ? null : new Set(scope.entityIds);
  if (selected && [...selected].some(id => !owners.some(owner => owner.id === id)))
    throw Object.assign(new Error("One or more selected entities are not in this workspace"), { status: 400 });
  const entityScope = { entityIds: selected,
    uniqueEntityNames: uniqueNamesForSelectedEntities(owners, selected),
    includeUnassigned: scope.includeUnassigned };
  const investments = history.investments.filter(row => matchesIdentitySafeEntityScope(row, entityScope));
  return { ...history, investments,
    totals: [(nearestStatements ? aggregateStatementPeriodRows : aggregatePeriodRows)(
      investments, "IIFL", "INR", history.from, history.to)] };
}
async function loadEquityLineHistory(userId: string, tenantId: string, from: string, to: string, today: string,
  assetClass: EquityLineHistoryClass, scope?: IiflScope, bridgeAsOf = false, nearestStatements = false,
  priceCurrent?: (rows: any[]) => Promise<any[]>, statementPositions = false) {
  const data = await withTenantDbContext(userId, tenantId, async tx => {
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
    const savedReports = assetClass === "IIFL" && statementPositions
      ? await loadIiflPortfolioStatements(tx, tenantId) : [];
    return { holdings, owners, effectiveCashFlows, valuations, savedReports };
  });
  // Release the tenant DB connection before quote/resolver IO.
  const holdings = priceCurrent && bridgeAsOf && !nearestStatements
    ? (await priceCurrent(data.holdings)).map(row => ({ ...row,
      currentValuationDate: row.valuation?.source === "market-close" ? row.valuation.asOfDate : undefined }))
    : data.holdings;
  const { owners, effectiveCashFlows, valuations } = data;
  const build = (from: string, to: string) => buildEquityLineHistory({
    from, to, today, holdings, cashFlows: effectiveCashFlows, valuations, bridgeAsOf: nearestStatements ? false : bridgeAsOf,
  }, assetClass);
  const history = nearestStatements ? nearestRecordedHistory({ from, to, today, valuations, build }) : build(from, to);
  const scoped = scope ? scopeIiflHistory(history, owners, scope, nearestStatements) : history;
  if (!statementPositions || assetClass !== "IIFL") return scoped;
  const accounts = readIiflStatementPositions(data.savedReports, tenantId, today,
    new Map(owners.map(owner => [owner.id, owner.name])), from, to,
    id => !scope || scope.entityIds === null || (!!id && scope.entityIds.includes(id)));
  if (!accounts.length) return scoped;
  const accountOwners = new Set(accounts.map(row => row.entityId));
  const investments = [...scoped.investments.filter(row => !accountOwners.has(row.entityId)), ...accounts];
  return { ...scoped, investments,
    totals: [{ ...aggregatePeriodRows(investments, "IIFL", "INR", from, to), irrPct: null }],
    basis: "Uses the nearest saved IIFL monthly account report for each boundary (earlier on a tie). Actual report dates are shown. Account totals replace, rather than add to, that owner's individual holdings. This is valuation movement, not investment gain or XIRR.",
  };
}
export const loadPromoterHistory = (userId: string, tenantId: string, from: string, to: string, today: string,
  bridgeAsOf = false, nearestStatements = false, priceCurrent?: (rows: any[]) => Promise<any[]>) =>
  loadEquityLineHistory(userId, tenantId, from, to, today, "PROMOTER", undefined, bridgeAsOf, nearestStatements, priceCurrent);
export const loadIiflHistory = (userId: string, tenantId: string, from: string, to: string, today: string,
  scope?: IiflScope, bridgeAsOf = false, nearestStatements = false, statementPositions = false) =>
  loadEquityLineHistory(userId, tenantId, from, to, today, "IIFL", scope, bridgeAsOf, nearestStatements, undefined, statementPositions);