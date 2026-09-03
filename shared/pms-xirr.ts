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