/**
 * Dashboard boundary: inputs are already valued, scoped INR contributions.
 * No records, market feeds, FX rates, snapshot selection or XIRR percentages
 * belong here. Asset readers retain ownership of those processes.
 */
export function aggregateDashboardAssetClasses(
  values: Readonly<Record<string, number>>,
): { totalValue: number; typeBreakdown: Record<string, number> } {
  const typeBreakdown: Record<string, number> = {};
  let totalValue = 0;
  for (const [assetClass, value] of Object.entries(values)) {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Asset reader returned an invalid INR contribution: ${assetClass}`);
    }
    typeBreakdown[assetClass] = value;
    totalValue += value;
  }
  return { totalValue, typeBreakdown };
}
