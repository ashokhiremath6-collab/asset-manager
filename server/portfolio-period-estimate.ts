import { calculateXIRR } from "../shared/xirr";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import { buildDatedInrBridge } from "./dated-inr-bridge";
import { portfolioRegisterEstimate } from "./portfolio-register-estimate";

const MONTHLY_EXPENSE = 3_000_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const previousDay = (date: string) => iso(new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000));

export function statementReportingMonthEnd(source: string) {
  const date = new Date(`${source}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source) || !Number.isFinite(date.getTime()) || iso(date) !== source)
    return source;
  // This working estimate treats first-week issue dates as prior month-end.
  return date.getUTCDate() <= 7
    ? iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0))) : source;
}

export function portfolioMonthWindow(startDate: string, endDate: string, today: string) {
  const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && iso(new Date(`${date}T00:00:00Z`)) === date;
  if (!valid(startDate) || !startDate.endsWith("-01") || !valid(endDate) || startDate >= endDate || endDate > today)
    throw Object.assign(new Error("Choose the first of two months, or a first-of-month opening and any later closing date not in the future."), { status: 400 });
  // Preserve the approved month-boundary convention; other closing dates
  // explicitly request that day's end-of-day position.
  const closingDate = endDate.endsWith("-01") ? previousDay(endDate) : endDate;
  const withdrawals: { date: string; amount: number }[] = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  while (true) {
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const expenseDate = previousDay(iso(cursor));
    if (expenseDate > closingDate) break;
    withdrawals.push({ date: expenseDate, amount: MONTHLY_EXPENSE });
    if (withdrawals.length > 120) throw Object.assign(new Error("Choose a period of at most ten years."), { status: 400 });
  }
  return { startDate, endDate, openingDate: previousDay(startDate), closingDate,
    monthlyWithdrawal: MONTHLY_EXPENSE, withdrawals,
    withdrawalTotal: withdrawals.length * MONTHLY_EXPENSE };
}

/** Early-next-month reporting is an explicit estimate, not a source-date edit. */
export function monthlyMarkSupported(source: string | null, boundary: string, estimated = false) {
  if (!source || !/^\d{4}-\d{2}-\d{2}$/.test(source)) return false;
  const days = (Date.parse(`${source}T00:00:00Z`) - Date.parse(`${boundary}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(days)) return false;
  if (days === 0) return true;
  if (days > 0 && days <= 7 && source.slice(0, 7) !== boundary.slice(0, 7)) return true;
  // Market holidays / supported older close policy retain their source date.
  return days < 0 && (estimated || (days >= -7 && source.slice(0, 7) === boundary.slice(0, 7)));
}

/** Independent balance-sheet marks only; this does not establish cash-flow history. */
export function projectPortfolioValuations(
  report: DashboardBridgeInput,
  window: { openingDate: string; closingDate: string },
): DashboardBridgeInput {
  return {
    ...report,
    investments: report.investments.map(original => {
      const row = portfolioRegisterEstimate(original, window.openingDate, window.closingDate);
      const independent = row.status === "ok" || row.boundaryValuesIndependent === true;
      const dated = (source: string | null) => !!source &&
        /^\d{4}-\d{2}-\d{2}$/.test(source) &&
        Number.isFinite(Date.parse(`${source}T00:00:00Z`)) &&
        iso(new Date(`${source}T00:00:00Z`)) === source &&
        source <= new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const opening = independent && dated(row.startValuationDate);
      const closing = independent && dated(row.endValuationDate);
      return { ...row, boundaryValuesIndependent: true,
        startValue: opening ? row.startValue : null, endValue: closing ? row.endValue : null,
        startFxDate: window.openingDate, endFxDate: window.closingDate,
        status: opening && closing && row.startValue != null && row.endValue != null ? "ok" : "unavailable",
      };
    }),
  };
}

export async function buildPortfolioPeriodEstimate(
  report: DashboardBridgeInput,
  window: ReturnType<typeof portfolioMonthWindow>,
  getFx: Parameters<typeof buildDatedInrBridge>[1],
  approvedOpening?: { total: number; source: string; sourceDate: string } | null,
) {
  if (report.openingDate !== window.openingDate || report.endDate !== window.closingDate)
    throw new Error("Portfolio estimate valuation boundaries do not match.");
  // Existing adapters own identity, quantity, correction and provenance checks.
  // Only independent balance-sheet evidence may bypass missing cash-flow history.
  // Older dated marks are permitted for this explicitly approximate scenario.
  const projection = projectPortfolioValuations(report, window);
  const sheet = await buildDatedInrBridge(projection, getFx);
  const openingOverride = approvedOpening && Number.isFinite(approvedOpening.total) &&
    approvedOpening.total > 0 ? approvedOpening : null;
  // In partial estimates use the SAME investment set at both ends. Summing
  // unrelated one-sided subtotals would invent a gain from coverage changes.
  const paired = sheet.classes.flatMap(group => group.rows).filter(row =>
    row.startValue != null && row.endValue != null);
  const fullClosing = sheet.total.endComplete;
  const useOpeningOverride = !!openingOverride && fullClosing;
  const openingValue = useOpeningOverride ? openingOverride!.total :
    paired.length ? paired.reduce((sum, row) => sum + row.startValue!, 0) : null;
  const closingValue = useOpeningOverride ? sheet.total.endValue :
    paired.length ? paired.reduce((sum, row) => sum + row.endValue!, 0) : null;
  const complete = openingValue != null && openingValue > 0 && closingValue != null && closingValue >= 0;
  const flows = [
    { date: new Date(`${window.openingDate}T00:00:00Z`), amount: -(openingValue ?? 0) },
    ...window.withdrawals.map(row => ({ date: new Date(`${row.date}T00:00:00Z`), amount: row.amount })),
    { date: new Date(`${window.closingDate}T00:00:00Z`), amount: closingValue ?? 0 },
  ];
  const coverageComplete = complete && (useOpeningOverride || sheet.total.startComplete) && fullClosing;
  const rate = complete ? calculateXIRR(flows) : null;
  const issues: string[] = [];
  const ownersByKey = new Map(projection.investments.map(row => [row.key, row.entityName || row.entityId]));
  if (openingValue == null) issues.push("Complete opening valuation unavailable. Known opening amounts are a subtotal, not total wealth.");
  if (openingValue != null && openingValue <= 0) issues.push("A positive opening portfolio value is required for this no-additions estimate.");
  if (closingValue == null) issues.push("Complete closing valuation unavailable. Known closing amounts are a subtotal, not total wealth.");
  if (complete && rate == null) issues.push("The supplied values do not produce a solvable XIRR.");
  if (!coverageComplete && paired.length) issues.push("Partial portfolio estimate: only investments with usable opening AND closing values are included. The full selected-scope expense assumption is retained; this is not the whole-portfolio return.");
  for (const row of sheet.classes) {
    issues.push(...row.reasons.map(reason => `${row.assetClass}: ${reason}`));
    for (const mark of row.rows) {
      issues.push(...mark.reasons.filter(reason => /unchanged-value (assumption|estimate)/.test(reason)));
      const missing = [!useOpeningOverride && mark.startValue == null ? "opening" : "",
        mark.endValue == null ? "closing" : ""].filter(Boolean);
      if (missing.length) issues.push(`${mark.name}: missing supported ${missing.join(" and ")} value. ${mark.reasons.join(" ")}`.trim());
      if (mark.startValuationDate !== window.openingDate || mark.endValuationDate !== window.closingDate)
        issues.push(`${mark.name}: estimated boundaries use source dates ${mark.startValuationDate || "unavailable"} and ${mark.endValuationDate || "unavailable"}; values are carried to the selected boundaries without interpolation. Large date gaps can materially affect the estimate.`);
    }
  }
  return { ...window, openingValue, closingValue,
    registerEstimatedCount: projection.investments.filter(row => row.registerEstimateApplied).length,
    knownOpeningSubtotal: sheet.total.startValue, knownClosingSubtotal: sheet.total.endValue,
    gain: complete ? closingValue! - openingValue! + window.withdrawalTotal : null,
    irrPct: rate == null ? null : rate * 100, complete: coverageComplete,
    includedCount: useOpeningOverride ? sheet.classes.flatMap(group => group.rows).filter(row => row.endValue != null).length : paired.length,
    excludedCount: sheet.classes.flatMap(group => group.rows).length - (useOpeningOverride ? sheet.classes.flatMap(group => group.rows).filter(row => row.endValue != null).length : paired.length),
    openingSource: useOpeningOverride ? `${openingOverride!.source} (source ${openingOverride!.sourceDate}; estimated month-end opening)` : null,
    issues: [...new Set(issues)],
    classes: sheet.classes.map(({ assetClass, startValue, endValue, startComplete, endComplete }) =>
      ({ assetClass, startValue, endValue, startComplete, endComplete })),
    valuationRows: sheet.classes.flatMap(group => group.rows).map(row => ({
      ...row, entityName: ownersByKey.get(row.key) || null,
    })),
  };
}
