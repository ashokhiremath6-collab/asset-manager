import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import { projectPortfolioValuations } from "./portfolio-period-estimate";

/** Read-only valuation bridge; never uses assumed withdrawals or invents XIRR history. */
export function estimatedDashboardBridgeInput(
  report: DashboardBridgeInput,
  alternativeCategories: ReadonlyMap<string, string>,
): DashboardBridgeInput {
  const projection = projectPortfolioValuations(report, {
    openingDate: report.openingDate, closingDate: report.endDate,
  });
  const investments = projection.investments.map(row => ({
    ...row,
    assetClass: row.assetClass === "ALTERNATIVES" && row.accountId
      ? `Alternatives — ${alternativeCategories.get(row.accountId)?.trim() || "Uncategorized"}`
      : row.assetClass,
    // Independent valuations do not certify investment cash-flow completeness.
    irrPct: null,
  }));
  const aggregate = (members: typeof investments, assetClass: string, currency: string) => ({
    ...aggregatePeriodRows(members, assetClass, currency, report.openingDate, report.endDate),
    irrPct: null,
  });
  const currencies = [...new Set(investments.map(row => row.currency))];
  return {
    ...projection, investments,
    assetClasses: [...new Set(investments.map(row => JSON.stringify([row.assetClass, row.currency])))]
      .map(key => {
        const [assetClass, currency] = JSON.parse(key) as [string, string];
        return aggregate(investments.filter(row => row.assetClass === assetClass && row.currency === currency),
          assetClass, currency);
      }),
    totals: currencies.map(currency => aggregate(investments.filter(row => row.currency === currency), "ALL", currency)),
  };
}
