import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { auditLogs } from "@shared/schema";
import {
  compareDashboardReadings, compareDailyDashboardReadings, dashboardDailyWindow, dashboardReadingRegressionDetails, validateDashboardReading,
  type DashboardValuationReading, type DashboardReadingPosition, type LastVerifiedDashboard, type DashboardEvidenceRegression,
} from "@shared/dashboard-valuation-reading";
import { withTenantDbContext } from "./tenantContext";
import { assetDateToIso } from "@shared/asset-date";

const ACTION = "DASHBOARD_VALUATION_READING";
const ENTITY = "dashboard_valuation";
export class DashboardConsistencyError extends Error {
  status = 409;
  lastVerifiedDashboard?: LastVerifiedDashboard;
  constructor(message: string, previous?: DashboardValuationReading,
    public evidenceRegressions: DashboardEvidenceRegression[] = [],
    public retryable = false) {
    super(message); this.name = "DashboardConsistencyError";
    if (previous) {
      validateDashboardReading(previous);
      this.lastVerifiedDashboard = {
        calculatedAt: previous.calculatedAt, totalValue: previous.totalValue, classes: previous.classes,
      };
    }
  }
}

/** Retry only a read interrupted by a concurrent update, never a rejected valuation. */
export async function retryInterruptedDashboardRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof DashboardConsistencyError) || !error.retryable) throw error;
    return read();
  }
}

/** Retrieve evidence only for this tenant and the already-authorized exact scope. */
export async function loadLastVerifiedDashboardReading(tenantId: string, userId: string, scope: string) {
  const scopeId = createHash("sha256").update(scope).digest("hex");
  return withTenantDbContext(userId, tenantId, async tx => {
    const [row] = await tx.select({ reading: auditLogs.newValues }).from(auditLogs).where(and(
      eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityType, ENTITY),
      eq(auditLogs.entityId, scopeId), eq(auditLogs.action, ACTION),
    )).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(1);
    const reading = row?.reading as DashboardValuationReading | undefined;
    if (!reading || reading.scope !== scope) return undefined;
    validateDashboardReading(reading);
    return reading;
  });
}

const number = (value: unknown): number | null =>
  value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;

// PostgreSQL JSONB reorders object keys. Compare content rather than the
// serialization order, or an unchanged poll becomes a spurious new reading.
export function dashboardReadingSignature(value: DashboardValuationReading) {
  return JSON.stringify({
    total: value.totalValue, classes: value.classes, positions: value.positions, revision: value.workspaceRevision,
    valuationBasis: value.valuationBasis,
  }, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}

/** Copy only evidence required to explain a valuation, never whole source PDFs/raw rows. */
export function dashboardReadingPosition(
  row: Record<string, any>, assetClass: string, accountKey: string,
  owner: string, fxRate: number | null,
): DashboardReadingPosition {
  const mark = row.valuation;
  const currency = String(mark?.currency || row.investmentCurrency || row.rawRowJson?.nativeCurrency ||
    row.rawRowJson?.investmentCurrency || row.currency || "INR").toUpperCase();
  const nativeCurrent = number(row.nativeCurrentValue);
  const inrCurrent = number(row.currentValueInr);
  const observedRate = nativeCurrent && inrCurrent != null ? inrCurrent / nativeCurrent : null;
  const rate = currency === "INR" ? 1 : number(row.fxRateToInr ?? row.fxRateUsed ?? row.fxRate) ?? observedRate ?? fxRate;
  const quantity = number(row.quantity ?? row.units);
  const price = number(row.nativeMarketPrice ?? row.marketPrice ?? row.nav);
  const native = number(row.currentValue ?? row.currentValuation ?? row.nav);
  return {
    key: `${accountKey}:${row.id}`,
    name: String(row.companyName || row.fundName || row.name || row.propertyName || row.id),
    assetClass, owner,
    valueInr: number(row.currentValueInr) ?? (native != null && rate != null ? native * rate : 0),
    // An explicitly verified security-price correction is new source evidence,
    // not an older observation of the previously (incorrectly) priced security.
    // Keep the marker stable so subsequent genuine date regressions still fail.
    quantity, sourceRecord: String(row.snapshotId || row.sourceSnapshotId || row.id) +
      (mark?.source === "market-close" && row.pricingIdentityCorrection
        ? `::quote-identity:${row.pricingIdentityCorrection}` : ""),
    price, priceDate: assetDateToIso(mark?.asOfDate || row.navAsOfDate ||
      row.priceDate || row.sourceAsOfDate || row.__snapshotAsOfDate),
    fxRate: rate, fxDate: assetDateToIso(row.fxDate || row.fxRateDate || mark?.fx?.asOfDate),
    source: mark?.source || row.valuationSource || null,
  };
}

export async function saveDashboardValuationReading(
  tenantId: string, userId: string, reading: DashboardValuationReading,
) {
  validateDashboardReading(reading);
  const scopeId = createHash("sha256").update(reading.scope).digest("hex");
  return withTenantDbContext(userId, tenantId, async tx => {
    // Serializes receipts across autoscale instances; never locks holdings or
    // changes any financial records.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId}), hashtext(${scopeId}))`);
    const previousRows = await tx.select({ reading: auditLogs.newValues })
      .from(auditLogs).where(and(
        eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityType, ENTITY),
        eq(auditLogs.entityId, scopeId), eq(auditLogs.action, ACTION),
      )).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(2);
    const latest = previousRows[0]?.reading as DashboardValuationReading | undefined;
    if (latest && latest.calculatedAt > reading.calculatedAt) {
      throw new DashboardConsistencyError("A newer dashboard reading is available. Refresh to load it.", latest);
    }
    const regressions = latest ? dashboardReadingRegressionDetails(reading, latest) : [];
    if (regressions.length) {
      throw new DashboardConsistencyError("A valuation reverted to older evidence. The new dashboard total has not been accepted.", latest, regressions);
    }
    const window = dashboardDailyWindow(reading.calculatedAt);
    const yesterdayRows = await tx.select({ reading: auditLogs.newValues }).from(auditLogs).where(and(
      eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityType, ENTITY),
      eq(auditLogs.entityId, scopeId), eq(auditLogs.action, ACTION),
      sql`(${auditLogs.newValues}->>'calculatedAt')::timestamptz >= ${window.from}::timestamptz`,
      sql`(${auditLogs.newValues}->>'calculatedAt')::timestamptz < ${window.to}::timestamptz`,
    )).orderBy(desc(sql`(${auditLogs.newValues}->>'calculatedAt')::timestamptz`), desc(auditLogs.id)).limit(1);
    const dailyBridge = compareDailyDashboardReadings(reading,
      (yesterdayRows[0]?.reading as DashboardValuationReading) || null);
    const unchanged = latest && dashboardDailyWindow(latest.calculatedAt).closingDate === window.closingDate &&
      dashboardReadingSignature(latest) === dashboardReadingSignature(reading);
    if (unchanged) {
      // Keep the last actual change visible across ordinary polls and restarts.
      return { ...compareDashboardReadings(latest, (previousRows[1]?.reading as DashboardValuationReading) || null), dailyBridge };
    }
    await tx.insert(auditLogs).values({
      tenantId, actorUserId: userId, action: ACTION, entityType: ENTITY, entityId: scopeId, newValues: reading,
    });
    return { ...compareDashboardReadings(reading, latest || null), dailyBridge };
  });
}
