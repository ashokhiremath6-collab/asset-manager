import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildFixedIncomeHistory } from "./fixed-income-dated-history";

export function connectFixedIncomeBridge(report: DashboardBridgeInput, history: ReturnType<typeof buildFixedIncomeHistory>,
  matches: (id?: string | null, name?: string | null) => boolean) {
  if (report.openingDate !== history.from || report.endDate !== history.to) throw new Error("Fixed Income bridge boundaries do not match.");
  const rows = history.investments.filter(r => matches(r.entityId, r.entityName));
  report.investments = [...report.investments.filter(r => r.assetClass !== "FIXED_INCOME"), ...rows];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(r => r.assetClass !== "FIXED_INCOME");
  if (rows.length) report.warnings.push(`Fixed Income: ${history.basis}`);
  if (rows.some(r => r.status !== "ok")) report.warnings.push("Fixed Income: unresolved valuations or cash flows are excluded from the known subtotal. Open the row for details.");
  const currencies = [...new Set(report.investments.map(r => r.currency))];
  report.assetClasses = [...new Set(report.investments.map(r => r.assetClass))].flatMap(asset =>
    currencies.flatMap(currency => {
      const members = report.investments.filter(r => r.assetClass === asset && r.currency === currency);
      return members.length ? [aggregatePeriodRows(members, asset, currency, report.openingDate, report.endDate)] : [];
    }));
  report.totals = currencies.map(currency => aggregatePeriodRows(report.investments.filter(r => r.currency === currency),
    "ALL", currency, report.openingDate, report.endDate));
  for (const r of report.assetClasses) if (r.assetClass === "BANK_CASH") r.irrPct = null;
  for (const total of report.totals) if (report.investments.some(r => r.assetClass === "BANK_CASH" && r.currency === total.currency)) total.irrPct = null;
}