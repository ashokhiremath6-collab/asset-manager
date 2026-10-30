import { calculateXIRR } from "./xirr";

/** Missing transaction history must not hide an independently reported return. */
export function selectPmsDisplayReturn(row: {
  irr?: number | null; calculatedXirrPct?: number | null; calculationStatus?: string;
  calculationAsOfDate?: string | null; asOfDate?: string | null;
  latestReported?: { valuePct: number; date: string | null; label: string } | null;
}) {
  const calculated = row.calculatedXirrPct ?? (row.calculationStatus === "ok" ? row.irr : null);
  if (typeof calculated === "number" && Number.isFinite(calculated) && row.calculationStatus !== "incomplete")
    return { value: calculated, label: "Calculated XIRR", date: row.calculationAsOfDate ?? null };
  if (row.latestReported && Number.isFinite(row.latestReported.valuePct))
    return { value: row.latestReported.valuePct, label: row.latestReported.label, date: row.latestReported.date };
  if (row.calculationStatus === undefined && typeof row.irr === "number" && Number.isFinite(row.irr))
    return { value: row.irr, label: "Recorded XIRR", date: row.asOfDate ?? null };
  return { value: null, label: "Return unavailable", date: null };
}

export function isPmsAwaitingFirstStatement(row: { setupRequired?: boolean; contributionOnly?: boolean }) {
  return row.setupRequired === true || row.contributionOnly === true;
}

export function summarizePmsReturns(rows: Array<Parameters<typeof calculateCombinedPmsXirr>[0][number] & Parameters<typeof selectPmsDisplayReturn>[0] & {
  latestValue: number | null; setupRequired?: boolean; contributionOnly?: boolean;
  name?: string; entityName?: string | null;
}>) {
  // Only explicitly pre-statement mandates are excluded. Other history gaps still block calculation.
  const eligible = rows.filter(row => !isPmsAwaitingFirstStatement(row));
  const excluded = rows.filter(isPmsAwaitingFirstStatement);
  const combined = calculateCombinedPmsXirr(eligible);
  if (!eligible.length && excluded.length) combined.reason = "No PMS has a first statement yet; Gains and combined XIRR are unavailable.";
  const exclusionNote = excluded.length
    ? `Gains and combined XIRR exclude ${excluded.map(row => `${row.name || "Unnamed PMS"}${row.entityName ? ` (${row.entityName})` : ""}`).join("; ")} while awaiting the first statement. Recorded contributions remain in AUM where available.`
    : null;
  const coverage = { excludedPortfolios: excluded.length, exclusionNote };
  const label = excluded.length ? "Partial combined calculated XIRR" : "Combined calculated XIRR";
  const dates = [...new Set(eligible.map(row => row.calculationAsOfDate).filter((date): date is string => !!date))].sort();
  const valuationBasis = dates.length === 1 ? `as of ${dates[0]}`
    : `using each portfolio's latest month-end valuation (${dates[0]} to ${dates[dates.length - 1]}); values are not carried forward to one common date`;
  if (combined.xirr != null) return { ...combined, ...coverage, label,
    description: `Combined dated cash flows across ${eligible.length} portfolios ${valuationBasis}; not an average of returns.` };
  return { ...combined, ...coverage, label,
    description: "No weighted-average or partial-portfolio return is substituted." };
}

export function calculateCombinedPmsXirr(rows: Array<{
  calculationStatus?: string; calculationCurrency?: string;
  calculationAsOfDate?: string | null;
  xirrCashFlows?: Array<{ date: string; amount: number }>;
}>) {
  const includedPortfolios = rows.filter(row => row.calculationStatus === "ok" && row.xirrCashFlows?.length).length;
  const currencies = new Set(rows.map(row => row.calculationCurrency));
  const dates = new Set(rows.map(row => row.calculationAsOfDate));
  const reason = !rows.length ? "No portfolios in this view."
    : includedPortfolios !== rows.length ? "Complete cash-flow history is required for every portfolio in this view."
    : currencies.size !== 1 || currencies.has(undefined) ? "Different calculation currencies cannot be combined."
    : dates.has(undefined) || dates.has(null) || dates.has("") ? "A dated terminal statement valuation is required for every portfolio."
    : null;
  // Each validated portfolio contributes its terminal value on its own date.
  // Different reporting month-ends do not require guessed common-date values.
  const xirr = reason ? null : calculateXIRR(rows.flatMap(row => row.xirrCashFlows!.map(flow => ({
    date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount,
  }))));
  return { xirr: xirr == null ? null : xirr * 100, includedPortfolios, reason };
}

export interface PmsXirrInput {
  latestValue: number | null | undefined;
  irr: number | null | undefined;
}

export interface BlendedPmsXirr {
  xirr: number | null;
  includedPortfolios: number;
  coveredValue: number;
}

export function calculateBlendedPmsXirr(rows: PmsXirrInput[]): BlendedPmsXirr {
  let weightedXirr = 0;
  let coveredValue = 0;
  let includedPortfolios = 0;

  for (const row of rows) {
    if (typeof row.latestValue !== "number" || typeof row.irr !== "number") continue;
    const value = row.latestValue;
    const xirr = row.irr;
    if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(xirr)) continue;
    weightedXirr += xirr * value;
    coveredValue += value;
    includedPortfolios += 1;
  }

  return {
    xirr: coveredValue > 0 ? weightedXirr / coveredValue : null,
    includedPortfolios,
    coveredValue,
  };
}