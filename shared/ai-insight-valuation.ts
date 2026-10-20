export type InsightValuationBasis = {
  source: "dashboard";
  asOf: string;
  scope: string;
  totalValueInr: number;
  valuationComplete: boolean;
  assetClasses: { name: string; valueInr: number; allocationPct: number | null }[];
};

export type InsightDashboard = {
  totalValue: number;
  valuationComplete?: boolean;
  typeBreakdown: Record<string, number>;
  portfolioBreakdown?: unknown[];
  topPositions?: unknown[];
};

/** Validate the canonical values, rather than inventing a balancing amount. */
export function buildInsightValuationBasis(dashboard: InsightDashboard, asOf: string, scope: string): InsightValuationBasis {
  const total = dashboard.totalValue;
  const entries = Object.entries(dashboard.typeBreakdown);
  if (!Number.isFinite(total) || entries.some(([, value]) => !Number.isFinite(value))) {
    throw new Error("Dashboard valuation contains unavailable amounts. Analysis was not generated.");
  }
  const sum = entries.reduce((amount, [, value]) => amount + value, 0);
  if (Math.abs(sum - total) > 0.02) {
    throw new Error("Dashboard asset-class values do not reconcile to its total. Analysis was not generated.");
  }
  return {
    source: "dashboard", asOf, scope, totalValueInr: total,
    valuationComplete: dashboard.valuationComplete !== false,
    assetClasses: entries.map(([name, valueInr]) => ({
      name, valueInr, allocationPct: total > 0 ? valueInr / total * 100 : null,
    })),
  };
}

export function insightValuationContext(basis: InsightValuationBasis, dashboard: InsightDashboard): string {
  return [
    "=== CANONICAL DASHBOARD VALUATION — BASIS AMOUNTS ALREADY INR ===",
    JSON.stringify(basis),
    "Use totalValueInr as the only portfolio-total denominator. Asset classes are components, not additional wealth.",
    "Portfolio/account details and top positions below are subsets of this same total. Never sum them into another total or convert them again.",
    "Do not claim complete look-through coverage. Use only the engine-owned exposure report when supplied; do not invent stock/sector overlap amounts or infer underlying exposure from names or mandates.",
    "Without an agreed target allocation, do not declare an allocation overweight or prescribe target percentages or trades.",
    "=== DASHBOARD ACCOUNT DETAILS (NOT ADDITIONAL ASSETS) ===",
    JSON.stringify((dashboard.portfolioBreakdown || []).map((raw: any) => ({
      name: raw.name, type: raw.type,
      valueInr: Number.isFinite(raw.valueInr) ? raw.valueInr : null,
      snapshotDate: raw.snapshotDate, priceDate: raw.priceDate,
      valuationSource: raw.valuationSource,
    }))),
    "=== DASHBOARD TOP POSITIONS (INCOMPLETE SUBSET, NOT LOOK-THROUGH HOLDINGS) ===",
    JSON.stringify((dashboard.topPositions || []).map((raw: any) => ({
      name: raw.companyName || raw.name, portfolioName: raw.portfolioName,
      valueInr: Number.isFinite(raw.currentValueInr) ? raw.currentValueInr : null,
      note: "Partial list; missing INR amounts are unavailable, not zero.",
    }))),
  ].join("\n");
}
