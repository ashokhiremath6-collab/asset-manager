export const DASHBOARD_TALLY_TOLERANCE_INR = 0.5;

/** Current FX is not admissible evidence for a historical snapshot. */
export function resolveDashboardFxRate(
  currency: string,
  historical: boolean,
  currentRate?: number | null,
  datedRate?: number | null,
): number | null {
  if (currency.toUpperCase() === "INR") return 1;
  const candidate = historical ? datedRate : currentRate;
  return typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : null;
}

export type DashboardTallyStatus = "tallied" | "adjusted" | "review";

export interface DashboardValuationContribution {
  id: string;
  name: string;
  assetClass: string;
  sourceFamily: "statement" | "source_rows";
  currency: string;
  fxRate: number;
  statementDate: string | null;
  /** Statement header total, only when it covers every selected row. */
  statementTotal: number | null;
  /** Sum of the effective rows selected from that statement/source. */
  rowTotal: number;
  /** Header total when comparable, otherwise the selected row total. */
  sourceTotal: number;
  /** Permitted price/NAV movement since the source statement. */
  marketAdjustment: number;
  finalValue: number;
  rowCount: number;
  /** Historical coverage is explicit; unavailable rows never contribute zero. */
  availability?: "available" | "stale" | "unavailable";
  unavailableReason?: string | null;
  notes?: string[];
  /** Final INR values allocated to owners; must sum to finalValue * fxRate. */
  entityValuesInr?: Record<string, number>;
  portfolioGroup?: {
    key: string;
    name: string;
    type: string;
    snapshotDate: string | null;
    currency: string;
    market: string;
    fxRate: number;
    valuationSource?: "cached" | "statement" | "mixed";
    priceDate?: string | null;
    valuationStale?: boolean;
  };
}

export interface DashboardAccountTally extends DashboardValuationContribution {
  sourceValueInr: number;
  rowValueInr: number;
  adjustmentInr: number;
  dashboardValueInr: number;
  statementRowVarianceInr: number | null;
  equationVarianceInr: number;
  status: DashboardTallyStatus;
}

export interface DashboardClassTally {
  assetClass: string;
  sourceValueInr: number;
  rowValueInr: number;
  adjustmentInr: number;
  dashboardValueInr: number;
  statementRowVarianceInr: number;
  accountCount: number;
  rowCount: number;
  status: DashboardTallyStatus;
  accounts: DashboardAccountTally[];
}

export interface DashboardPortfolioTally {
  id: string;
  name: string;
  type: string;
  value: number;
  valueInr: number;
  snapshotDate: string | null;
  currency: string;
  market: string;
  fxRate: number;
  valuationSource?: "cached" | "statement" | "mixed";
  priceDate?: string | null;
  valuationStale?: boolean;
  availability?: "available" | "stale" | "unavailable";
  unavailableReason?: string | null;
}

export function dashboardTypeLabel(type: string, category?: string | null): string {
  if (type === "DIRECT_EQUITY") return "Direct Equity";
  if (type === "PMS") return "PMS";
  if (type === "MUTUAL_FUND") return "Mutual Funds";
  if (type === "PRIVATE_INVESTMENT") return "Private Investments";
  if (type === "PRIVATE_EQUITY") return "Private Equity";
  if (type === "FOREIGN_STOCKS") return "LRS";
  if (type === "INSURANCE_INVESTMENT") return "Insurance Investments";
  if (type === "DEBT_FUND") return "Debt Funds";
  if (type === "REAL_ESTATE") return "Real Estate";
  if (type === "FIXED_INCOME") return "Fixed Income";
  if (type === "PROMOTER") return "Promoter Investments";
  if (type === "IIFL") return "IIFL";
  if (type === "CASH") return "Bank Cash";
  if (type === "STF") return "Short Term Funds";
  if (type === "ALTERNATIVES") {
    const normalized = (category || "").trim();
    return normalized ? `Alternatives — ${normalized}` : "Alternatives (uncategorized)";
  }
  return type;
}

const money = (value: number) => Number.isFinite(value) ? value : 0;
const within = (value: number, tolerance: number) => Math.abs(value) <= tolerance;

export function projectDashboardPortfolioBreakdown(
  contributions: DashboardValuationContribution[],
): DashboardPortfolioTally[] {
  const groups = new Map<string, DashboardPortfolioTally>();
  for (const contribution of contributions) {
    const meta = contribution.portfolioGroup || {
      key: contribution.id,
      name: contribution.name,
      type: contribution.assetClass,
      snapshotDate: contribution.statementDate,
      currency: contribution.currency,
      market: contribution.currency === "INR" ? "India" : "International",
      fxRate: contribution.fxRate,
    };
    const finalValueInr = money(contribution.finalValue) * money(contribution.fxRate);
    const existing = groups.get(meta.key);
    if (!existing) {
      groups.set(meta.key, {
        id: meta.key,
        name: meta.name,
        type: meta.type,
        value: meta.currency === contribution.currency
          ? money(contribution.finalValue)
          : finalValueInr,
        valueInr: finalValueInr,
        snapshotDate: meta.snapshotDate,
        currency: meta.currency,
        market: meta.market,
        fxRate: meta.fxRate,
        valuationSource: meta.valuationSource,
        priceDate: meta.priceDate,
        valuationStale: meta.valuationStale,
        availability: contribution.availability,
        unavailableReason: contribution.unavailableReason,
      });
      continue;
    }
    existing.valueInr += finalValueInr;
    existing.value += meta.currency === contribution.currency
      ? money(contribution.finalValue)
      : finalValueInr;
    if (!existing.snapshotDate && meta.snapshotDate) existing.snapshotDate = meta.snapshotDate;
    if (existing.valuationSource !== meta.valuationSource) existing.valuationSource = undefined;
    if (existing.priceDate !== meta.priceDate) existing.priceDate = null;
    existing.valuationStale = !!existing.valuationStale || !!meta.valuationStale;
    if (contribution.availability === "unavailable") {
      existing.availability = "unavailable";
      existing.unavailableReason = contribution.unavailableReason || existing.unavailableReason;
    } else if (contribution.availability === "stale" && existing.availability !== "unavailable") {
      existing.availability = "stale";
    }
  }
  return Array.from(groups.values());
}

export function buildDashboardTally(
  contributions: DashboardValuationContribution[],
  displayedPortfolioTotalInr: number,
  toleranceInr = DASHBOARD_TALLY_TOLERANCE_INR,
) {
  const duplicateIds = Array.from(
    contributions.reduce((counts, row) => counts.set(row.id, (counts.get(row.id) || 0) + 1), new Map<string, number>()),
  ).filter(([, count]) => count > 1).map(([id]) => id);

  const accounts: DashboardAccountTally[] = contributions.map((row) => {
    // Zero is meaningful for an unavailable historical foreign-currency row.
    // Never turn it into an implicit 1:1 INR conversion.
    const fxRate = money(row.fxRate);
    const sourceValueInr = money(row.sourceTotal) * fxRate;
    const rowValueInr = money(row.rowTotal) * fxRate;
    const adjustmentInr = money(row.marketAdjustment) * fxRate;
    const dashboardValueInr = money(row.finalValue) * fxRate;
    const statementRowVarianceInr = row.statementTotal == null
      ? null
      : (money(row.rowTotal) - money(row.statementTotal)) * fxRate;
    const equationVarianceInr = dashboardValueInr - sourceValueInr - adjustmentInr;
    const hasStatementMismatch = statementRowVarianceInr != null
      && !within(statementRowVarianceInr, toleranceInr);
    const status: DashboardTallyStatus = hasStatementMismatch || !within(equationVarianceInr, toleranceInr)
      ? "review"
      : within(adjustmentInr, toleranceInr) ? "tallied" : "adjusted";
    return {
      ...row,
      sourceValueInr,
      rowValueInr,
      adjustmentInr,
      dashboardValueInr,
      statementRowVarianceInr,
      equationVarianceInr,
      status,
    };
  });

  const byClass = new Map<string, DashboardAccountTally[]>();
  for (const account of accounts) {
    if (!byClass.has(account.assetClass)) byClass.set(account.assetClass, []);
    byClass.get(account.assetClass)!.push(account);
  }
  const assetClasses: DashboardClassTally[] = Array.from(byClass, ([assetClass, rows]) => {
    const sourceValueInr = rows.reduce((sum, row) => sum + row.sourceValueInr, 0);
    const rowValueInr = rows.reduce((sum, row) => sum + row.rowValueInr, 0);
    const adjustmentInr = rows.reduce((sum, row) => sum + row.adjustmentInr, 0);
    const dashboardValueInr = rows.reduce((sum, row) => sum + row.dashboardValueInr, 0);
    const statementRowVarianceInr = rows.reduce((sum, row) => sum + (row.statementRowVarianceInr || 0), 0);
    const status: DashboardTallyStatus = rows.some((row) => row.status === "review")
      ? "review"
      : rows.some((row) => row.status === "adjusted") ? "adjusted" : "tallied";
    return {
      assetClass,
      sourceValueInr,
      rowValueInr,
      adjustmentInr,
      dashboardValueInr,
      statementRowVarianceInr,
      accountCount: rows.length,
      rowCount: rows.reduce((sum, row) => sum + row.rowCount, 0),
      status,
      accounts: rows,
    };
  }).sort((a, b) => b.dashboardValueInr - a.dashboardValueInr);

  const totalValue = accounts.reduce((sum, row) => sum + row.dashboardValueInr, 0);
  const typeBreakdown = Object.fromEntries(assetClasses.map((row) => [row.assetClass, row.dashboardValueInr]));
  const classTotal = Object.values(typeBreakdown).reduce((sum, value) => sum + value, 0);
  const classVarianceInr = totalValue - classTotal;
  const portfolioVarianceInr = totalValue - money(displayedPortfolioTotalInr);
  const entityBreakdown: Record<string, number> = {};
  for (const row of contributions) {
    for (const [entity, value] of Object.entries(row.entityValuesInr || {})) {
      entityBreakdown[entity] = (entityBreakdown[entity] || 0) + money(value);
    }
  }
  const entityTotal = Object.values(entityBreakdown).reduce((sum, value) => sum + value, 0);
  const entityVarianceInr = totalValue - entityTotal;
  const allTallied = duplicateIds.length === 0
    && accounts.every((row) => row.status !== "review")
    && within(classVarianceInr, toleranceInr)
    && within(portfolioVarianceInr, toleranceInr)
    && within(entityVarianceInr, toleranceInr);
  const reviewReasons: string[] = [];
  if (duplicateIds.length > 0) {
    reviewReasons.push(`${duplicateIds.length} duplicate valuation source${duplicateIds.length === 1 ? "" : "s"} detected.`);
  }
  const accountReviews = accounts.filter((row) => row.status === "review");
  if (accountReviews.length > 0) {
    reviewReasons.push(`${accountReviews.length} account${accountReviews.length === 1 ? "" : "s"} have a statement/row or source equation variance.`);
  }
  if (!within(classVarianceInr, toleranceInr)) {
    reviewReasons.push(`Asset-class total differs from the canonical total by ${classVarianceInr.toFixed(2)} INR.`);
  }
  if (!within(portfolioVarianceInr, toleranceInr)) {
    reviewReasons.push(`Portfolio breakdown differs from the canonical total by ${portfolioVarianceInr.toFixed(2)} INR.`);
  }
  if (!within(entityVarianceInr, toleranceInr)) {
    reviewReasons.push(`Entity breakdown differs from the canonical total by ${entityVarianceInr.toFixed(2)} INR.`);
  }

  return {
    status: allTallied ? "tallied" as const : "review" as const,
    toleranceInr,
    totalValue,
    typeBreakdown,
    entityBreakdown,
    classVarianceInr,
    portfolioVarianceInr,
    entityVarianceInr,
    duplicateIds,
    reviewReasons,
    assetClasses,
  };
}