import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import type { bankCashSnapshot } from "./bank-cash-snapshot";

/** Same statement-covered closing balances as the bank page; no persisted writes. */
export function connectBankBridge(
  report: DashboardBridgeInput,
  snapshot: Awaited<ReturnType<typeof bankCashSnapshot>>,
  matches: (entityId?: string | null, entityName?: string | null) => boolean,
  ownerNames: Map<string, string>,
) {
  if (snapshot.from !== report.openingDate || snapshot.to !== report.endDate)
    throw new Error("Bank cash bridge boundaries do not match the requested dates.");
  const rows: PeriodInvestmentRow[] = snapshot.accounts
    .filter(account => matches(account.entityId, ownerNames.get(account.entityId)))
    .map(account => {
      const b = account.bridge;
      return {
        key: `bank:${account.accountId}`, accountId: account.accountId, accountName: account.name,
        name: account.name, entityId: account.entityId, entityName: ownerNames.get(account.entityId) || null,
        assetClass: "BANK_CASH", currency: account.currency,
        status: b.available ? "ok" : "unavailable", reasons: b.available ? [] : [b.reason],
        startValue: b.available ? Number(b.opening) : null,
        endValue: b.available ? Number(b.closing) : null,
        startValuationDate: b.available ? snapshot.from : null,
        endValuationDate: b.available ? snapshot.to : null,
        // Credits/debits explain cash movement, not income or investment return.
        invested: b.available ? Number(b.credits) : 0,
        withdrawn: b.available ? Number(b.debits) : 0,
        gain: b.available ? 0 : null, irrPct: null, flows: [],
      };
    });
  report.investments = [...report.investments.filter(row => row.assetClass !== "BANK_CASH"), ...rows];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== "BANK_CASH");
  if (rows.length) report.warnings.push(
    "Bank Cash uses the same statement-covered end-of-day balances as the bank section. Inflows are bank credits and outflows are bank debits, not investment income or profit. Internal transfers remain on both sides; missing account coverage is excluded, not treated as zero. No combined XIRR is calculated with bank cash.",
  );
  const currencies = [...new Set(report.investments.map(row => row.currency))];
  report.assetClasses = [...new Set(report.investments.map(row => row.assetClass))].flatMap(assetClass =>
    currencies.flatMap(currency => {
      const members = report.investments.filter(row => row.assetClass === assetClass && row.currency === currency);
      if (!members.length) return [];
      const aggregate = aggregatePeriodRows(members, assetClass, currency, report.openingDate, report.endDate);
      if (assetClass === "BANK_CASH") aggregate.irrPct = null;
      return [aggregate];
    }));
  report.totals = currencies.map(currency => {
    const members = report.investments.filter(row => row.currency === currency);
    const aggregate = aggregatePeriodRows(members, "ALL", currency, report.openingDate, report.endDate);
    if (members.some(row => row.assetClass === "BANK_CASH")) aggregate.irrPct = null;
    return aggregate;
  });
}