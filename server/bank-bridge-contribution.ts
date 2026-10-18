import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import type { bankCashSnapshot } from "./bank-cash-snapshot";
import { latestBankBalancesByAccount, type BankBalanceRecord } from "./bank-cash-domain";
import { validBankDate } from "@shared/bank-statement-history";
import type { BankDatedBalance } from "@shared/bank-running-statement";

function boundaryMark(original: BankDatedBalance, balances: BankBalanceRecord[],
  accountId: string, date: string, enabled: boolean) {
  if (original.available) return { available: true, balance: Number(original.balance), date: original.date, estimated: false };
  // Never turn inconsistent/invalid statement evidence into an estimate.
  if (!enabled || !original.reason.startsWith("No complete statement coverage for this date."))
    return { available: false, balance: null, date: null, estimated: false };
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const eligible = balances.filter(row => row.accountId === accountId && validBankDate(row.balanceDate) &&
    row.balanceDate <= today && row.latestBalance != null && String(row.latestBalance).trim() !== "" &&
    Number.isFinite(Number(row.latestBalance)));
  const prior = eligible.filter(row => row.balanceDate <= date);
  const firstAfter = eligible.filter(row => row.balanceDate > date).map(row => row.balanceDate).sort()[0];
  const selected = latestBankBalancesByAccount(prior.length ? prior :
    eligible.filter(row => row.balanceDate === firstAfter)).get(accountId);
  return selected
    ? { available: true, balance: Number(selected.latestBalance), date: selected.balanceDate, estimated: true }
    : { available: false, balance: null, date: null, estimated: false };
}

/** Same statement-covered closing balances as the bank page; no persisted writes. */
export function connectBankBridge(
  report: DashboardBridgeInput,
  snapshot: Awaited<ReturnType<typeof bankCashSnapshot>>,
  matches: (entityId?: string | null, entityName?: string | null) => boolean,
  ownerNames: Map<string, string>,
  boundariesOnly = false,
  balanceEstimates: BankBalanceRecord[] = [],
) {
  if (snapshot.from !== report.openingDate || snapshot.to !== report.endDate)
    throw new Error("Bank cash bridge boundaries do not match the requested dates.");
  const rows: PeriodInvestmentRow[] = snapshot.accounts
    .filter(account => matches(account.entityId, ownerNames.get(account.entityId)))
    .map(account => {
      const b = account.bridge;
      const opening = boundaryMark(account.openingBalance, balanceEstimates, account.accountId, snapshot.from, boundariesOnly);
      const closing = boundaryMark(account.closingBalance, balanceEstimates, account.accountId, snapshot.to, boundariesOnly);
      const endpointsAvailable = opening.available && closing.available;
      const available = (boundariesOnly || b.available) && endpointsAvailable;
      const reasons = boundariesOnly || b.available ? [] : [b.reason];
      if (!b.available || !endpointsAvailable) {
        reasons.push(...account.gaps
          .filter(gap => gap.startDate <= snapshot.to && gap.endDate >= snapshot.from)
          .map(gap => `Statement coverage gap: ${gap.startDate} through ${gap.endDate}.`));
      }
      if (b.available && !endpointsAvailable) reasons.push("A verified opening or closing balance is missing for a bridge boundary.");
      if (opening.estimated || closing.estimated) reasons.push(
        `Unchanged recorded bank-balance estimate: opening source ${opening.date || "unavailable"}; closing source ${closing.date || "unavailable"}. No statement coverage or transactions have been invented.`);
      return {
        key: `bank:${account.accountId}`, accountId: account.accountId, accountName: account.name,
        name: account.name, entityId: account.entityId, entityName: ownerNames.get(account.entityId) || null,
        assetClass: "BANK_CASH", currency: account.currency,
        status: available ? "ok" : "unavailable", reasons,
        boundaryValuesIndependent: boundariesOnly,
        valuationEstimated: opening.estimated || closing.estimated,
        startValue: (available || boundariesOnly) && opening.available ? opening.balance : null,
        endValue: (available || boundariesOnly) && closing.available ? closing.balance : null,
        startValuationDate: (available || boundariesOnly) && opening.available ? opening.date : null,
        endValuationDate: (available || boundariesOnly) && closing.available ? closing.date : null,
        // Credits/debits explain cash movement, not income or investment return.
        invested: available && b.available ? Number(b.credits) : 0,
        withdrawn: available && b.available ? Number(b.debits) : 0,
        gain: available ? 0 : null, irrPct: null, flows: [],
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