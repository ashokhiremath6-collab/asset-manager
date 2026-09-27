import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildEquityLineHistory, EquityLineHistoryClass } from "./promoter-dated-history";
export function connectEquityLineBridge(report: DashboardBridgeInput,
  history: ReturnType<typeof buildEquityLineHistory>,
  matches: (id?: string | null, name?: string | null) => boolean,
  assetClass: EquityLineHistoryClass) {
  const label = assetClass === "IIFL" ? "IIFL" : "Promoter Investments";
  if (report.openingDate !== history.from || report.endDate !== history.to)
    throw new Error(`${label} bridge boundaries do not match.`);
  const rows = history.investments.filter(row => matches(row.entityId, row.entityName));
  report.investments = [...report.investments.filter(row => row.assetClass !== assetClass), ...rows];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== assetClass);
  if (rows.length) report.warnings.push(`${label}: ${history.basis}`);
  if (rows.some(row => row.status !== "ok")) report.warnings.push(
    `${label}: unresolved valuations or cash flows are excluded from the known subtotal.`);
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
export const connectPromoterBridge = (report: DashboardBridgeInput,
  history: ReturnType<typeof buildEquityLineHistory>,
  matches: (id?: string | null, name?: string | null) => boolean) =>
  connectEquityLineBridge(report, history, matches, "PROMOTER");
export const connectIiflBridge = (report: DashboardBridgeInput,
  history: ReturnType<typeof buildEquityLineHistory>,
  matches: (id?: string | null, name?: string | null) => boolean) =>
  connectEquityLineBridge(report, history, matches, "IIFL");