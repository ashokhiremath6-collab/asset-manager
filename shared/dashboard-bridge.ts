import type { PeriodAggregateRow, PeriodInvestmentRow } from "./period-report";

export const DASHBOARD_ASSET_CLASS_LABELS: Record<string, string> = {
  DIRECT_EQUITY: "Direct Equity",
  MUTUAL_FUND: "Mutual Funds",
  EQUITY_ETF: "Equity ETFs",
  BANK_CASH: "Bank Cash",
  BROKER_CASH: "Kotak Securities",
  DEBT_FUND: "Debt Funds",
  FIXED_INCOME: "Fixed Income",
  PRIVATE_EQUITY: "Private Equity",
  REAL_ESTATE: "Real Estate",
  INSURANCE_INVESTMENT: "Insurance Investments",
  PRIVATE_INVESTMENT: "Private Investments",
  SHORT_TERM_FUNDS: "Short-Term Funds",
  FOREIGN_STOCKS: "LRS",
  PMS: "PMS",
  ALTERNATIVES: "Alternatives",
  PROMOTER: "Promoter Investments",
  IIFL: "IIFL",
};

export const dashboardAssetClassLabel = (assetClass: string): string =>
  assetClass === "Short Term Funds" ? DASHBOARD_ASSET_CLASS_LABELS.SHORT_TERM_FUNDS :
    DASHBOARD_ASSET_CLASS_LABELS[assetClass] || assetClass;

export type DashboardBridgeInput = {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: PeriodInvestmentRow[];
  assetClasses: PeriodAggregateRow[];
  totals: PeriodAggregateRow[];
  excludedAssetClasses: Array<{ assetClass: string; reason: string }>;
  warnings: string[];
};

export function buildDashboardBridge(report: DashboardBridgeInput) {
  const currencyTotals = report.totals.map((row) => ({
    ...row,
    totalDelta: row.endValue - row.startValue,
  }));
  const primaryTotal = currencyTotals.find((row) => row.currency === "INR")
    ?? (currencyTotals.length === 1 ? currencyTotals[0] : null);
  const warnings = [...report.warnings];
  if (currencyTotals.length > 1) {
    warnings.push("Currency groups are not added together. Each asset-class row remains in its native currency.");
  }

  const assetClasses: Array<Record<string, any>> = report.assetClasses.map((aggregate) => ({
    ...aggregate,
    assetClass: dashboardAssetClassLabel(aggregate.assetClass),
    totalDelta: aggregate.endValue - aggregate.startValue,
    details: report.investments
      .filter((row) => row.assetClass === aggregate.assetClass && row.currency === aggregate.currency)
      .map((row) => ({
        ...row,
        assetClass: dashboardAssetClassLabel(row.assetClass),
      })),
  }));

  for (const excluded of report.excludedAssetClasses) {
    assetClasses.push({
      assetClass: dashboardAssetClassLabel(excluded.assetClass),
      currency: "INR",
      startValue: null,
      endValue: null,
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
    startDate: report.startDate,
    endDate: report.endDate,
    openingDate: report.openingDate,
    assetClasses,
    totals: primaryTotal,
    currencyTotals,
    complete: report.assetClasses.length > 0 && report.totals.length > 0 &&
      report.excludedAssetClasses.length === 0 &&
      report.assetClasses.every(row => row.complete) && report.totals.every(row => row.complete),
    warnings,
    excludedAssetClasses: report.excludedAssetClasses,
    storagePolicy: "computed-on-demand" as const,
  };
}