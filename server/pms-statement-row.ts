import { canonicalSnapshotBaseValue } from "./current-value-aggregation";

/** Keep a source headline's residual while applying explicit value corrections. */
export function pmsEffectiveStatementValue(entry: {
  latest: { totalValue?: number | null };
  holdings: Array<{
    currentValue?: number | null;
    correction?: { correctedFields?: string[]; sourceValues?: { currentValue?: number | null } };
  }>;
  partial?: boolean;
  authoritativeValue?: number;
}) {
  const base = canonicalSnapshotBaseValue(entry);
  if (entry.partial || entry.authoritativeValue != null) return base;
  const delta = entry.holdings.reduce((sum, holding) => {
    if (!holding.correction?.correctedFields?.includes("currentValue")) return sum;
    const before = holding.correction.sourceValues?.currentValue;
    const after = holding.currentValue;
    return before != null && after != null && Number.isFinite(before) && Number.isFinite(after)
      ? sum + after - before : sum;
  }, 0);
  return base + delta;
}

/** A holdings report's security cost is not the mandate's contributed capital. */
export function pmsStatementCostAndGain(
  rawRowJson: unknown,
  invested: number | null,
  currentValue: number | null,
  isPms: boolean,
) {
  const reportedCost = (rawRowJson as { capitalEvidence?: { holdingsCost?: unknown } } | null)
    ?.capitalEvidence?.holdingsCost;
  const holdingsCost = isPms && typeof reportedCost === "number"
    && Number.isFinite(reportedCost) && reportedCost >= 0 ? reportedCost : null;
  const basis = holdingsCost ?? invested;
  const gainValue = basis != null && currentValue != null ? currentValue - basis : null;
  const gainPct = basis != null && basis > 0 && gainValue != null
    ? (gainValue / basis) * 100 : null;
  return { holdingsCost, gainValue, gainPct };
}