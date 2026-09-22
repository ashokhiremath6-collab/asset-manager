import { aggregatePeriodRows } from "@shared/period-report";
import { isEquityEtfHolding } from "@shared/equity-etf";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import type { DatedMfRow } from "./mf-dated-history";

/** Replace, never add to, the legacy MF contribution. Scope before aggregating. */
export function connectMfBridge(
  report: DashboardBridgeInput,
  history: { from: string; to: string; investments: DatedMfRow[] },
  holdings: any[],
  matches: (entityId?: string | null, entityName?: string | null) => boolean,
  etfHistory?: { from: string; to: string; investments: DatedMfRow[] },
) {
  if (history.from !== report.openingDate || history.to !== report.endDate) {
    throw new Error("Mutual fund bridge boundaries do not match the requested dates.");
  }
  const funds = history.investments.filter(row => matches(row.entityId, row.entityName));
  if (etfHistory && (etfHistory.from !== report.openingDate || etfHistory.to !== report.endDate)) {
    throw new Error("Equity ETF bridge boundaries do not match the requested dates.");
  }
  if (etfHistory) {
    const etfs = etfHistory.investments.filter(row => matches(row.entityId, row.entityName));
    report.investments = [...report.investments.filter(row => row.assetClass !== "EQUITY_ETF"), ...etfs];
    report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== "EQUITY_ETF");
    if (etfs.some(row => row.historyBasis === "saved_entries")) report.warnings.push(
      "Equity ETFs use the same saved-entry assumptions as the ETF section where no related transaction ledger exists. Values use exact-scheme historical NAVs, not exchange execution prices.",
    );
    if (etfs.some(row => row.status !== "ok")) report.warnings.push(
      "Equity ETFs: unresolved positions are excluded from the known subtotal. Open the ETF row for names and reasons.",
    );
  }
  report.investments = [...report.investments.filter(row => row.assetClass !== "MUTUAL_FUND"), ...funds];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== "MUTUAL_FUND");
  const assumed = funds.filter(row => row.historyBasis === "saved_entries").length;
  if (assumed) report.warnings.push(
    `Equity Mutual Funds: ${assumed} positions use saved units, purchase dates and values where no related transaction ledger exists, with no intervening purchases or redemptions assumed. This is the same basis as the fund section; no transactions were created.`,
  );
  const unresolved = funds.filter(row => row.status !== "ok");
  if (unresolved.length) report.warnings.push(
    `Equity Mutual Funds: ${unresolved.length} unresolved positions are excluded from the known subtotal. Open the fund row for names and reasons.`,
  );
  if (!etfHistory && holdings.some(row => isEquityEtfHolding(row) && matches(row.entityId, row.entityName))) {
    report.excludedAssetClasses.push({
      assetClass: "EQUITY_ETF",
      reason: "Equity ETFs are separate from the Equity Mutual Fund contribution and have not been connected to this dated bridge.",
    });
  }
  const classes = [...new Set(report.investments.map(row => `${row.assetClass}|${row.currency}`))];
  report.assetClasses = classes.map(key => {
    const [assetClass, currency] = key.split("|");
    return aggregatePeriodRows(report.investments.filter(row => row.assetClass === assetClass && row.currency === currency),
      assetClass, currency, report.openingDate, report.endDate);
  });
  report.totals = [...new Set(report.investments.map(row => row.currency))].map(currency =>
    aggregatePeriodRows(report.investments.filter(row => row.currency === currency), "ALL", currency, report.openingDate, report.endDate));
}