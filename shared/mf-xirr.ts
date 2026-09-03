export type MfXirrInput = {
  irr?: number | null;
  currentValue?: number | null;
};

export type BlendedMfXirr = {
  xirr: number | null;
  includedHoldings: number;
};

export function calculateBlendedMfXirr(rows: MfXirrInput[]): BlendedMfXirr {
  let weightedTotal = 0;
  let currentValueTotal = 0;
  let includedHoldings = 0;

  for (const row of rows) {
    if (row.irr == null || row.currentValue == null) continue;
    const xirr = Number(row.irr);
    const currentValue = Number(row.currentValue);
    if (!Number.isFinite(xirr) || !Number.isFinite(currentValue) || currentValue <= 0) continue;
    weightedTotal += xirr * currentValue;
    currentValueTotal += currentValue;
    includedHoldings++;
  }

  return {
    xirr: currentValueTotal > 0 ? weightedTotal / currentValueTotal : null,
    includedHoldings,
  };
}