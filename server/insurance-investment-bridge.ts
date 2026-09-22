import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildInsuranceInvestmentHistory } from "./insurance-investment-dated-history";

export function connectInsuranceInvestmentBridge(
  report: DashboardBridgeInput,
  history: ReturnType<typeof buildInsuranceInvestmentHistory>,
  matches: (id?: string | null, name?: string | null) => boolean,
) {
  if (report.openingDate !== history.from || report.endDate !== history.to) {
    throw new Error("Insurance Investments bridge boundaries do not match.");
  }
  const rows = history.investments.filter(row => matches(row.entityId, row.entityName));
  report.investments = [
    ...report.investments.filter(row => row.assetClass !== "INSURANCE_INVESTMENT"),
    ...rows,
  ];
  report.excludedAssetClasses = report.excludedAssetClasses
    .filter(row => row.assetClass !== "INSURANCE_INVESTMENT");
  if (rows.length) report.warnings.push(`Insurance Investments: ${history.basis}`);
  if (rows.some(row => row.status !== "ok")) {
    report.warnings.push("Insurance Investments: unresolved valuations or cash flows are excluded from the known subtotal. Open the row for details.");
  }
  const currencies = [...new Set(report.investments.map(row => row.currency))];
  report.assetClasses = [...new Set(report.investments.map(row => row.assetClass))].flatMap(assetClass =>
    currencies.flatMap(currency => {
      const members = report.investments.filter(row =>
        row.assetClass === assetClass && row.currency === currency);
      return members.length
        ? [aggregatePeriodRows(members, assetClass, currency, report.openingDate, report.endDate)]
        : [];
    }));
  report.totals = currencies.map(currency => aggregatePeriodRows(
    report.investments.filter(row => row.currency === currency),
    "ALL",
    currency,
    report.openingDate,
    report.endDate,
  ));
  for (const row of report.assetClasses) if (row.assetClass === "BANK_CASH") row.irrPct = null;
  for (const total of report.totals) {
    if (report.investments.some(row => row.assetClass === "BANK_CASH" && row.currency === total.currency)) {
      total.irrPct = null;
    }
  }
}