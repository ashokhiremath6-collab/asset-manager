import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildPromoterHistory } from "./promoter-dated-history";
export function connectPromoterBridge(report: DashboardBridgeInput,
  history: ReturnType<typeof buildPromoterHistory>,
  matches: (id?: string | null, name?: string | null) => boolean) {
  if (report.openingDate !== history.from || report.endDate !== history.to)
    throw new Error("Promoter bridge boundaries do not match.");
  const rows = history.investments.filter(row => matches(row.entityId, row.entityName));
  report.investments = [...report.investments.filter(row => row.assetClass !== "PROMOTER"), ...rows];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== "PROMOTER");
  if (rows.length) report.warnings.push(`Promoter Investments: ${history.basis}`);
  if (rows.some(row => row.status !== "ok")) report.warnings.push(
    "Promoter Investments: unresolved valuations or cash flows are excluded from the known subtotal.");
  const currencies = [...new Set(report.investments.map(row => row.currency))];
  report.assetClasses = [...new Set(report.investments.map(row => row.assetClass))].flatMap(assetClass =>
    currencies.flatMap(currency => {
      const members = report.investments.filter(row => row.assetClass === assetClass && row.currency === currency);
      return members.length ? [aggregatePeriodRows(members, assetClass, currency,
        report.openingDate, report.endDate)] : [];
    }));
  report.totals = currencies.map(currency => aggregatePeriodRows(
    report.investments.filter(row => row.currency === currency), "ALL", currency,
    report.openingDate, report.endDate));
}