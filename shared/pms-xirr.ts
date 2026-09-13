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

export function summarizePmsReturns(rows: Array<Parameters<typeof calculateCombinedPmsXirr>[0][number] & Parameters<typeof selectPmsDisplayReturn>[0] & { latestValue: number }>) {
  const combined = calculateCombinedPmsXirr(rows);
  if (combined.xirr != null) return { ...combined, label: "Combined calculated XIRR",
    description: `Combined dated cash flows across ${rows.length} portfolios; not an average of returns.` };
  const blended = calculateBlendedPmsXirr(rows.map(row => ({ latestValue: row.latestValue, irr: selectPmsDisplayReturn(row).value })));
  return { ...blended, label: "Value-weighted return", reason: blended.xirr == null ? "No recorded returns available." : null,
    description: `${blended.includedPortfolios} of ${rows.length} portfolios; value-weighted displayed returns, not a calculated portfolio XIRR. Statement dates may differ.` };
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
    : dates.size !== 1 || dates.has(undefined) || dates.has(null) ? "Matching terminal statement dates are required for a combined portfolio XIRR."
    : null;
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