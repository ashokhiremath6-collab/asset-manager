import type { PmsStatementParseResult } from "./screenshot-parser";
import { assetDateToIso } from "@shared/asset-date";

export const ALTERNATIVE_VALUATION_PROMPT = `Read this alternative investment statement for an existing investment's VALUATION REVIEW, not a PMS import.
Fund/account statement, SOA, AIF, credit fund and NAV report are valid layouts; a different heading or abbreviation is not a reason to discard readable figures.
Return strict JSON: {fundName, asOfDate, currentValue, holdingsCost, holdingsCostLabel, irrPct, rSI, errors}.
Read field labels and all available identity clues together. Preserve the printed fund/scheme/class name; do not invent a match to a selected investment.
currentValue is the investor's TOTAL NAV / Net Asset Value / market value, not closing capital, contributed capital, commitment, distribution total or NAV per unit.
For Investec Emerging India statements, inspect the separate NAV summary box, including the lower-left box. Its explicit NAV date owns asOfDate, even if the statement heading is later.
If only remaining units and NAV per unit are printed, multiply ONLY when they clearly belong to this investor, share class and date; explain the calculation in errors.
Convert explicit lakh/crore scales to absolute amounts; commas alone are grouping separators. Preserve full digits. Return zero only when explicitly supported.
holdingsCost is the remaining investment's explicitly stated purchase/book/acquisition cost, never cumulative contributions, commitment, remaining principal, or closing capital balance. Copy its exact printed cost heading to holdingsCostLabel; if no explicit cost heading exists return null for both. Missing optional cost/returns must not prevent reading valuation.
irrPct is explicitly reported XIRR; annualized yield belongs in rSI, never label it XIRR. Percentages are percentage points.
Use null for unsupported or genuinely ambiguous fields. Preserve every independently readable field and explain exactly which conflicting figures or missing labels need user clarification in errors.
No cash flows are to be extracted or invented. Dates YYYY-MM-DD. errors is an array of short user-facing review notes.`;

function number(value: unknown): number | null {
  if (value == null || value === "") return null;
  const text = String(value).trim().replace(/,/g, "").replace(/^[₹$€£]\s*/, "").replace(/%$/, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Classification is a review clue, never permission to erase readable data. */
export function alternativeValuationResult(parsed: any): PmsStatementParseResult {
  const value = number(parsed?.currentValue);
  const cost = number(parsed?.holdingsCost);
  const costLabel = typeof parsed?.holdingsCostLabel === "string" ? parsed.holdingsCostLabel : "";
  const explicitCost = /\bcost\b/i.test(costLabel) && !/\b(capital|principal|commitment)\b/i.test(costLabel);
  const date = typeof parsed?.asOfDate === "string" ? assetDateToIso(parsed.asOfDate) : null;
  const errors: string[] = Array.isArray(parsed?.errors)
    ? parsed.errors.filter((entry: unknown): entry is string => typeof entry === "string") : [];
  if (!date) errors.push("Which date does the statement's NAV apply to? Confirm the valuation date below.");
  if (value == null || value < 0) errors.push("The total investment value is unclear. Check the NAV summary, not capital balance or NAV per unit, and confirm the value below.");
  return {
    fundName: typeof parsed?.fundName === "string" ? parsed.fundName : null,
    asOfDate: date,
    currentValue: value != null && value >= 0 ? value : null,
    invested: explicitCost && cost != null && cost >= 0 ? cost : null,
    irrPct: number(parsed?.irrPct), rSI: number(parsed?.rSI),
    r1m: null, r3m: null, r1y: null, r3y: null, r5y: null,
    documentType: "alternative_account_statement",
    capitalFlows: [], errors,
  };
}

export function mergeAlternativeValuation(text: any, visual: any) {
  // Preserve text evidence; vision fills gaps, never silently resolves a conflict.
  const merged = { ...text, errors: [...(Array.isArray(text?.errors) ? text.errors : []),
    ...(Array.isArray(visual?.errors) ? visual.errors : [])] };
  for (const key of ["fundName", "asOfDate", "currentValue", "holdingsCost", "irrPct", "rSI"]) {
    const normalize = (value: any) => key === "fundName" ? value
      : key === "asOfDate" ? (typeof value === "string" ? assetDateToIso(value) : null) : number(value);
    const fromText = normalize(merged[key]);
    const fromVisual = normalize(visual?.[key]);
    if (fromText == null || fromText === "") {
      merged[key] = fromVisual ?? null;
      if (key === "holdingsCost") merged.holdingsCostLabel = visual?.holdingsCostLabel ?? null;
    }
    else if (fromVisual != null && key !== "fundName" && fromText !== fromVisual) {
      merged.errors.push(`Text and visual readings differ for ${key}: ${merged[key]} versus ${visual[key]}. Confirm against the source.`);
      merged[key] = null;
    }
  }
  return merged;
}
