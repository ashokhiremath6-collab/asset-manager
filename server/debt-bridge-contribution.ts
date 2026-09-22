import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import type { DatedMfRow } from "./mf-dated-history";

export function connectDebtBridge(report: DashboardBridgeInput,
  history: { from: string; to: string; investments: DatedMfRow[] },
  matches: (entityId?: string | null, entityName?: string | null) => boolean,
  assetClass: "DEBT_FUND" | "SHORT_TERM_FUNDS" = "DEBT_FUND") {
  const label = assetClass === "DEBT_FUND" ? "Debt Funds" : "Short-Term Funds";
  if (history.from !== report.openingDate || history.to !== report.endDate)
    throw new Error(`${label} bridge boundaries do not match the requested dates.`);
  const rows = history.investments.filter(r => matches(r.entityId, r.entityName));
  report.investments = [...report.investments.filter(r => r.assetClass !== assetClass), ...rows];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(r => r.assetClass !== assetClass);
  if (rows.some(r => r.historyBasis === "saved_entries")) report.warnings.push(
    `${label} use the same disclosed saved-unit, purchase-date and cost assumptions as their register section where no related ledger exists. Historical values require exact-scheme NAVs within seven days before the selected date.`);
  if (rows.some(r => r.status !== "ok")) report.warnings.push(
    `${label}: unresolved dates, units, cash-flow history or valuations are excluded from the known subtotal. Open the ${label} row for names and reasons.`);
  const currencies = [...new Set(report.investments.map(r => r.currency))];
  report.assetClasses = [...new Set(report.investments.map(r => r.assetClass))].flatMap(asset =>
    currencies.flatMap(currency => {
      const members = report.investments.filter(r => r.assetClass === asset && r.currency === currency);
      return members.length ? [aggregatePeriodRows(members, asset, currency, report.openingDate, report.endDate)] : [];
    }));
  report.totals = currencies.map(currency =>
    aggregatePeriodRows(report.investments.filter(r => r.currency === currency), "ALL", currency, report.openingDate, report.endDate));
  // Cash movement cannot establish investment XIRR, regardless of adapter order.
  for (const total of report.totals) if (report.investments.some(r => r.assetClass === "BANK_CASH" && r.currency === total.currency))
    total.irrPct = null;
  for (const row of report.assetClasses) if (row.assetClass === "BANK_CASH") row.irrPct = null;
}