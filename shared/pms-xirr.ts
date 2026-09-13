import { calculateXIRR } from "./xirr";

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