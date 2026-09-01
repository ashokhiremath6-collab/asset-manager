import type { PeriodAggregateRow, PeriodInvestmentRow } from "./period-report";
import { sumMoney } from "./fixed-money";
import { buildCoverageIssues, type CoverageIssue } from "./coverage-issues";

export const DASHBOARD_ASSET_CLASS_LABELS: Record<string, string> = {
  DIRECT_EQUITY: "Direct Equity",
  MUTUAL_FUND: "Mutual Funds",
  FOREIGN_STOCKS: "LRS",
  PMS: "PMS",
  PROMOTER: "Promoter Investments",
  IIFL: "IIFL",
  PROMOTER_IIFL_EQUITY_LINES: "Promoter / IIFL",
  BANK_CASH: "Bank Cash",
  REAL_ESTATE: "Real Estate",
  PRIVATE_INVESTMENT: "Private Investments",
  PRIVATE_EQUITY: "Private Equity",
  INSURANCE_INVESTMENT: "Insurance Investments",
  DEBT_FUND: "Debt Funds",
  FIXED_INCOME: "Fixed Income",
  LEGACY_BANK_CASH: "Bank Cash — legacy records",
  SHORT_TERM_FUNDS: "Short Term Funds",
};

const ALTERNATIVE_CATEGORY_LABELS: Record<string, string> = {
  ART: "Art",
  COMMODITY: "Commodity",
  DEBENTURES: "Debentures",
  INVITS: "InvITs",
  JEWELLERY: "Jewellery",
  UNCATEGORIZED: "Uncategorized",
};

export function canonicalDashboardAssetClass(assetClass: string): string {
  if (!assetClass.startsWith("ALTERNATIVES::")) return assetClass;
  const category = assetClass.slice("ALTERNATIVES::".length).trim().replace(/\s+/g, " ").toUpperCase();
  return `ALTERNATIVES::${category || "UNCATEGORIZED"}`;
}

export function dashboardAssetClassLabel(assetClass: string): string {
  const canonical = canonicalDashboardAssetClass(assetClass);
  if (DASHBOARD_ASSET_CLASS_LABELS[canonical]) return DASHBOARD_ASSET_CLASS_LABELS[canonical];
  if (canonical.startsWith("ALTERNATIVES::")) {
    const category = canonical.slice("ALTERNATIVES::".length);
    const label = ALTERNATIVE_CATEGORY_LABELS[category]
      || category.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
    return `Alternatives — ${label}`;
  }
  return canonical;
}

export function unsupportedCurrentAssetClasses(
  sources: Array<{ assetClass: string; count: number }>,
): Array<{ assetClass: string; reason: string }> {
  return sources
    .filter((source) => source.count > 0)
    .map((source) => ({
      assetClass: source.assetClass,
      reason: `${source.count} current holding${source.count === 1 ? "" : "s"} exist, but no dated opening and closing valuation history is stored for this range.`,
    }));
}

export function unsupportedPortfolioClosingEvidence(
  closing: { totalValue: number | null; valuationDate: string | null } | null,
) {
  const hasDatedClosing = !!closing?.valuationDate
    && closing.totalValue != null
    && Number.isFinite(closing.totalValue);
  return {
    endValue: hasDatedClosing ? closing!.totalValue : null,
    endValuationDate: hasDatedClosing ? closing!.valuationDate : null,
    reason: hasDatedClosing
      ? "A dated closing value is available, but an exact dated opening valuation is not available for this range."
      : "No exact dated opening or closing valuation is available for this range.",
  };
}

export type DashboardBridgeInput = {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: PeriodInvestmentRow[];
  assetClasses: PeriodAggregateRow[];
  totals: PeriodAggregateRow[];
  excludedAssetClasses: Array<{ assetClass: string; reason: string }>;
  warnings: string[];
  issues?: CoverageIssue[];
  externalCashEvents?: DashboardCashEvent[];
  propertyImprovements?: DashboardPropertyImprovement[];
  supplementalRows?: PeriodInvestmentRow[];
};

export type DashboardCashEvent = {
  id: string;
  entityId: string;
  eventType: "FRESH_INFUSION" | "HOUSEHOLD_SPENDING" | "TAX" | "OTHER_INFLOW" | "OTHER_OUTFLOW";
  eventDate: string;
  amount: number;
  currency: string;
  notes?: string | null;
};

export type DashboardPropertyImprovement = {
  id: string;
  entityId: string;
  propertyId: string;
  improvementDate: string;
  amount: number;
  currency: string;
  description: string;
};

export type LiveReconciliationProjectionInput = {
  liveClosing: number;
  dashboardSourceOpening?: number | null;
  coveredOpening?: number | null;
  coveredCurrent?: number | null;
  invested?: number | null;
  withdrawn?: number | null;
};

/**
 * Project a full opening from partial dated evidence without hiding the
 * uncovered dashboard balance. Covered rows keep their evidenced opening;
 * only the uncovered live balance is carried unchanged. Recorded security
 * activity remains explicit and the residual is valuation gain/loss.
 */
export function projectLiveReconciliationClass(input: LiveReconciliationProjectionInput) {
  const requiredMoney = (value: unknown, field: string) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new RangeError(`${field} must be a finite number`);
    }
    return value;
  };
  const optionalMoney = (value: unknown, field: string) =>
    value == null ? 0 : requiredMoney(value, field);
  const liveClosing = requiredMoney(input.liveClosing, "liveClosing");
  const invested = optionalMoney(input.invested, "invested");
  const withdrawn = optionalMoney(input.withdrawn, "withdrawn");
  const coveredOpening = input.coveredOpening == null
    ? null
    : requiredMoney(input.coveredOpening, "coveredOpening");
  const coveredCurrent = input.coveredCurrent == null
    ? null
    : requiredMoney(input.coveredCurrent, "coveredCurrent");
  const dashboardSourceOpening = input.dashboardSourceOpening == null
    ? null
    : requiredMoney(input.dashboardSourceOpening, "dashboardSourceOpening");
  const hasCoveredOpening = coveredOpening != null;
  const hasCoveredCurrent = coveredCurrent != null;
  const carriedUnchanged = hasCoveredOpening
    ? liveClosing - (hasCoveredCurrent ? coveredCurrent : liveClosing)
    : 0;
  // The canonical scoped dashboard contribution is authoritative when
  // independent dated evidence is incomplete. This is a disclosed carry, not
  // a claim that the current source is independent historical evidence.
  const opening = hasCoveredOpening
    ? coveredOpening + carriedUnchanged
    : dashboardSourceOpening;
  const gain = opening == null ? null : liveClosing - opening - invested + withdrawn;
  const method: "dated-plus-uncovered-carry" | "dated-opening" | "dashboard-source" | "unavailable" =
    hasCoveredOpening
      ? (hasCoveredCurrent ? "dated-plus-uncovered-carry" : "dated-opening")
      : dashboardSourceOpening != null ? "dashboard-source" : "unavailable";
  return {
    opening,
    closing: liveClosing,
    invested,
    withdrawn,
    gain,
    totalDelta: opening == null ? null : liveClosing - opening,
    carriedUnchanged,
    method,
  } as const;
}

/** Return only live leaves from an immutable correction/reversal chain. */
export function effectiveAppendOnlyRows<T extends { id: string; supersedesId: string | null; entryKind: string }>(rows: T[]): T[] {
  const superseded = new Set(rows.map((row) => row.supersedesId).filter((id): id is string => !!id));
  return rows.filter((row) => !superseded.has(row.id) && row.entryKind !== "REVERSAL");
}

export function buildDashboardBridge(report: DashboardBridgeInput) {
  const investments = [...report.investments, ...(report.supplementalRows || [])]
    .map((row) => ({ ...row, assetClass: canonicalDashboardAssetClass(row.assetClass) }));
  const supplemented = (report.supplementalRows || []).length > 0;
  const aggregateBy = (rows: PeriodInvestmentRow[], assetClass: string, currency: string): PeriodAggregateRow => {
    const ok = rows.filter((row) => row.status === "ok");
    const knownOpeningRows = rows.filter((row) => row.startValue != null);
    const knownClosingRows = rows.filter((row) => row.endValue != null);
    const knownCurrentRows = rows.filter((row) => row.knownCurrentValue != null);
    return {
      assetClass, currency,
      startValue: sumMoney(ok.map((row) => row.startValue)),
      endValue: sumMoney(ok.map((row) => row.endValue)),
      invested: sumMoney(ok.map((row) => row.invested)),
      withdrawn: sumMoney(ok.map((row) => row.withdrawn)),
      gain: sumMoney(ok.map((row) => row.gain)),
      irrPct: null, investmentCount: ok.length,
      excludedCount: rows.length - ok.length,
      complete: rows.length > 0 && ok.length === rows.length,
      recordCount: rows.length,
      knownOpening: knownOpeningRows.length
        ? sumMoney(knownOpeningRows.map((row) => row.startValue))
        : null,
      knownClosing: knownClosingRows.length
        ? sumMoney(knownClosingRows.map((row) => row.endValue))
        : null,
      knownCurrentValue: knownCurrentRows.length
        ? sumMoney(knownCurrentRows.map((row) => row.knownCurrentValue))
        : null,
    };
  };
  const supplementedAssetClasses = supplemented
    ? Array.from(new Set(investments.map((row) => `${row.assetClass}\u0000${row.currency}`)))
      .map((key) => {
        const [assetClass, currency] = key.split("\u0000");
        return aggregateBy(investments.filter((row) => row.assetClass === assetClass && row.currency === currency), assetClass, currency);
      })
    : report.assetClasses;
  const supplementedTotals = supplemented
    ? Array.from(new Set(investments.map((row) => row.currency)))
      .map((currency) => aggregateBy(investments.filter((row) => row.currency === currency), "ALL", currency))
    : report.totals;
  const currencies = new Set([
    ...supplementedTotals.map((row) => row.currency),
    ...(report.externalCashEvents || []).map((row) => row.currency),
    ...(report.excludedAssetClasses.length > 0 ? ["INR"] : []),
  ]);
  const currencyTotals = Array.from(currencies).map((currency) => {
    const row = supplementedTotals.find((total) => total.currency === currency);
    const hasUnavailableRow = investments.some((investment) =>
      investment.currency === currency && investment.status !== "ok");
    // Excluded supported classes have no valuation rows, but are still a
    // coverage failure. They are currently INR-denominated in the bridge.
    const hasExcludedSupportedClass = currency === "INR" && report.excludedAssetClasses.length > 0;
    const complete = !!row && row.complete && !hasUnavailableRow && !hasExcludedSupportedClass;
    const cashEvents = (report.externalCashEvents || []).filter((event) => event.currency === currency);
    const opening = complete ? row!.startValue : null;
    const closing = complete ? row!.endValue : null;
    const freshInfusions = sumEventType(cashEvents, "FRESH_INFUSION");
    const householdSpending = sumEventType(cashEvents, "HOUSEHOLD_SPENDING");
    const taxes = sumEventType(cashEvents, "TAX");
    const otherInflows = sumEventType(cashEvents, "OTHER_INFLOW");
    const otherOutflows = sumEventType(cashEvents, "OTHER_OUTFLOW");
    const coveredOpening = row?.startValue ?? null;
    const coveredClosing = row?.endValue ?? null;
    return {
      ...(row || {
        assetClass: "ALL", currency, startValue: null, endValue: null,
        invested: 0, withdrawn: 0, gain: null, irrPct: null,
        investmentCount: 0, excludedCount: 0, complete: false,
      }),
      complete,
      startValue: opening,
      endValue: closing,
      gain: complete ? row!.gain : null,
      opening,
      freshInfusions,
      householdSpending,
      taxes,
      otherInflows,
      otherOutflows,
      // Keep auditable known subtotals available even when another holding
      // makes the full currency reconciliation incomplete. Consumers must
      // label these as covered/partial, never as complete net worth.
      coveredOpening,
      coveredClosing,
      coveredNetChange: coveredOpening != null && coveredClosing != null
        ? coveredClosing - coveredOpening
        : null,
      coveredInformationalPurchases: row?.invested ?? 0,
      coveredInformationalSales: row?.withdrawn ?? 0,
      // External ledgers, rather than security trades, define the aggregate
      // bridge. This residual guarantees the disclosed accounting identity.
      changeInValue: complete
        ? closing! - opening! - freshInfusions - otherInflows + householdSpending + taxes + otherOutflows
        : null,
      closing,
      totalDelta: complete ? closing! - opening! : null,
      informationalPurchases: row?.invested ?? 0,
      informationalSales: row?.withdrawn ?? 0,
    };
  });
  const primaryTotal = currencyTotals.find((row) => row.currency === "INR")
    ?? (currencyTotals.length === 1 ? currencyTotals[0] : null);
  const warnings = [...report.warnings];
  if (currencyTotals.length > 1) {
    warnings.push("Currency groups are not added together. Each asset-class row remains in its native currency.");
  }

  const assetClasses: Array<Record<string, any>> = supplementedAssetClasses.map((aggregate) => ({
    ...aggregate,
    assetClassKey: aggregate.assetClass,
    assetClass: dashboardAssetClassLabel(aggregate.assetClass),
    opening: aggregate.startValue,
    closing: aggregate.endValue,
    totalDelta: aggregate.complete ? aggregate.endValue - aggregate.startValue : null,
      recordCount: aggregate.recordCount ?? aggregate.investmentCount + aggregate.excludedCount,
      knownOpening: aggregate.knownOpening !== undefined ? aggregate.knownOpening : aggregate.startValue,
      knownClosing: aggregate.knownClosing !== undefined ? aggregate.knownClosing : aggregate.endValue,
      knownCurrentValue: aggregate.knownCurrentValue ?? null,
    details: investments
      .filter((row) => row.assetClass === aggregate.assetClass && row.currency === aggregate.currency)
      .map((row) => ({
        ...row,
        assetClassKey: row.assetClass,
        assetClass: dashboardAssetClassLabel(row.assetClass),
        opening: row.startValue,
        closing: row.endValue,
      })),
  }));

  for (const excluded of report.excludedAssetClasses) {
    assetClasses.push({
      assetClass: dashboardAssetClassLabel(excluded.assetClass),
      currency: "INR",
      startValue: null,
      endValue: null,
      opening: null,
      closing: null,
      invested: null,
      withdrawn: null,
      gain: null,
      irrPct: null,
      totalDelta: null,
      investmentCount: 0,
      excludedCount: 1,
      complete: false,
      details: [{
        key: `excluded:${excluded.assetClass}`,
        name: "Historical bridge unavailable",
        assetClass: dashboardAssetClassLabel(excluded.assetClass),
        currency: "INR",
        entityId: null,
        entityName: null,
        accountId: null,
        accountName: null,
        status: "unavailable" as const,
        reasons: [excluded.reason],
        startValue: null,
        endValue: null,
        startValuationDate: null,
        endValuationDate: null,
        invested: 0,
        withdrawn: 0,
        gain: null,
        irrPct: null,
        flows: [],
      }],
    });
  }

  return {
    asOf: report.endDate,
    startDate: report.startDate,
    endDate: report.endDate,
    openingDate: report.openingDate,
    assetClasses,
    totals: primaryTotal,
    currencyTotals,
    externalCashEvents: report.externalCashEvents || [],
    propertyImprovements: report.propertyImprovements || [],
    informationalActivity: {
      purchases: currencyTotals.map((row) => ({ currency: row.currency, amount: row.informationalPurchases })),
      salesAndRedemptions: currencyTotals.map((row) => ({ currency: row.currency, amount: row.informationalSales })),
      propertyImprovements: report.propertyImprovements || [],
    },
    accountingEquation: "opening + freshInfusions + otherInflows - householdSpending - taxes - otherOutflows + changeInValue = closing" as const,
    warnings,
    issues: buildCoverageIssues(investments, report.excludedAssetClasses),
    excludedAssetClasses: report.excludedAssetClasses,
    storagePolicy: "computed-on-demand" as const,
  };
}

function sumEventType(events: DashboardCashEvent[], type: DashboardCashEvent["eventType"]): number {
  return events
    .filter((event) => event.eventType === type)
    .reduce((sum, event) => sum + event.amount, 0);
}