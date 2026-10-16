import type { PeriodInvestmentRow } from "../shared/period-report";
import { strictManualLedgerIsoDate } from "./manual-asset-ledger";

const classes = new Set(["REAL_ESTATE", "PRIVATE_INVESTMENT", "PRIVATE_EQUITY",
  "FIXED_INCOME", "INSURANCE_INVESTMENT", "PROMOTER", "IIFL", "ALTERNATIVES", "FOREIGN_STOCKS"]);

/** Read-time black-box approximation only. Strict historical reports stay unchanged. */
export function portfolioRegisterEstimate(row: PeriodInvestmentRow, opening: string, closing: string) {
  const fallback = row.registerEstimate;
  if (!classes.has(row.assetClass) || !fallback ||
    !strictManualLedgerIsoDate(fallback.sourceDate) ||
    fallback.sourceDate > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) ||
    !Number.isFinite(fallback.amount) || fallback.amount < 0) return row;
  const valid = (value: number | null, date: string | null) =>
    value != null && Number.isFinite(value) && value >= 0 && !!strictManualLedgerIsoDate(date);
  const hasStart = valid(row.startValue, row.startValuationDate);
  const hasEnd = valid(row.endValue, row.endValuationDate);
  if (hasStart && hasEnd) return row;
  // Prefer an existing dated boundary over an undated current register total.
  const amount = hasStart ? row.startValue! : hasEnd ? row.endValue! : fallback.amount;
  const source = hasStart ? row.startValuationDate! : hasEnd ? row.endValuationDate! : fallback.sourceDate;
  const acquisition = fallback.acquisitionDate;
  const valueAt = (date: string) => acquisition && acquisition > date ? 0 : amount;
  return { ...row, boundaryValuesIndependent: true, valuationEstimated: true, registerEstimateApplied: true,
    startValue: hasStart ? row.startValue : valueAt(opening),
    endValue: hasEnd ? row.endValue : valueAt(closing),
    startValuationDate: hasStart ? row.startValuationDate : source,
    endValuationDate: hasEnd ? row.endValuationDate : source,
    reasons: [...row.reasons, `${row.name}: unchanged-value assumption for missing ${
      [!hasStart ? "opening" : "", !hasEnd ? "closing" : ""].filter(Boolean).join(" and ")
    } valuation; ${hasStart || hasEnd ? "dated mark" : "corrected register value observed"} ${source}. ${
      acquisition ? `Zero before recorded acquisition ${acquisition}. ` : ""
    }This is an estimate, not a recorded historical valuation.`],
  };
}
