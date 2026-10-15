import { calculateXIRR } from "../shared/xirr";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import { buildDatedInrBridge } from "./dated-inr-bridge";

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
  const valid = (date: string) => /^\d{4}-\d{2}-01$/.test(date) &&
    Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && iso(new Date(`${date}T00:00:00Z`)) === date;
  if (!valid(startDate) || !valid(endDate) || startDate >= endDate || endDate > today)
    throw Object.assign(new Error("Choose the first of two months, with the end after the start and not in the future."), { status: 400 });
  const withdrawals: { date: string; amount: number }[] = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  while (iso(cursor) < endDate) {
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    withdrawals.push({ date: previousDay(iso(cursor)), amount: MONTHLY_EXPENSE });
    if (withdrawals.length > 120) throw Object.assign(new Error("Choose a period of at most ten years."), { status: 400 });
  }
  return { startDate, endDate, openingDate: previousDay(startDate), closingDate: previousDay(endDate),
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
  const projection: DashboardBridgeInput = {
    ...report,
    investments: report.investments.map(row => {
      const independent = row.status === "ok" || row.boundaryValuesIndependent === true;
      const opening = independent && monthlyMarkSupported(row.startValuationDate, window.openingDate, row.valuationEstimated);
      const closing = independent && monthlyMarkSupported(row.endValuationDate, window.closingDate, row.valuationEstimated);
      return { ...row, boundaryValuesIndependent: true,
        startValue: opening ? row.startValue : null, endValue: closing ? row.endValue : null,
        startFxDate: window.openingDate, endFxDate: window.closingDate,
        status: opening && closing && row.startValue != null && row.endValue != null ? "ok" : "unavailable",
      };
    }),
  };
  const sheet = await buildDatedInrBridge(projection, getFx);
  const openingOverride = approvedOpening && Number.isFinite(approvedOpening.total) &&
    approvedOpening.total > 0 ? approvedOpening : null;
  const openingValue = openingOverride?.total ?? (sheet.total.startComplete ? sheet.total.startValue : null);
  const closingValue = sheet.total.endComplete ? sheet.total.endValue : null;
  const complete = openingValue != null && openingValue > 0 && closingValue != null && closingValue >= 0;
  const flows = [
    { date: new Date(`${window.openingDate}T00:00:00Z`), amount: -(openingValue ?? 0) },
    ...window.withdrawals.map(row => ({ date: new Date(`${row.date}T00:00:00Z`), amount: row.amount })),
    { date: new Date(`${window.closingDate}T00:00:00Z`), amount: closingValue ?? 0 },
  ];
  const rate = complete ? calculateXIRR(flows) : null;
  const issues: string[] = [];
  if (openingValue == null) issues.push("Complete opening valuation unavailable. Known opening amounts are a subtotal, not total wealth.");
  if (openingValue != null && openingValue <= 0) issues.push("A positive opening portfolio value is required for this no-additions estimate.");
  if (closingValue == null) issues.push("Complete closing valuation unavailable. Known closing amounts are a subtotal, not total wealth.");
  if (complete && rate == null) issues.push("The supplied values do not produce a solvable XIRR.");
  for (const row of sheet.classes) {
    issues.push(...row.reasons.map(reason => `${row.assetClass}: ${reason}`));
    for (const mark of row.rows) {
      const missing = [!openingOverride && mark.startValue == null ? "opening" : "",
        mark.endValue == null ? "closing" : ""].filter(Boolean);
      if (missing.length) issues.push(`${mark.name}: missing supported ${missing.join(" and ")} value. ${mark.reasons.join(" ")}`.trim());
    }
  }
  return { ...window, openingValue, closingValue,
    knownOpeningSubtotal: sheet.total.startValue, knownClosingSubtotal: sheet.total.endValue,
    gain: complete ? closingValue! - openingValue! + window.withdrawalTotal : null,
    irrPct: rate == null ? null : rate * 100, complete,
    openingSource: openingOverride ? `${openingOverride.source} (source ${openingOverride.sourceDate}; estimated month-end opening)` : null,
    issues: [...new Set(issues)],
    classes: sheet.classes.map(({ assetClass, startValue, endValue, startComplete, endComplete }) =>
      ({ assetClass, startValue, endValue, startComplete, endComplete })),
    valuationRows: sheet.classes.flatMap(group => group.rows),
  };
}
