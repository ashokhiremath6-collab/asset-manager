import { dashboardAssetClassLabel } from "./dashboard-bridge";

type Boundary = {
  startValue: number | null;
  endValue: number | null;
  change: number | null;
  knownChange?: number | null;
  complete: boolean;
  startComplete?: boolean;
  endComplete?: boolean;
};
type Sheet = {
  endDate: string;
  classes: Array<Boundary & { assetClass: string }>;
  total: Boundary;
};
type Dashboard = {
  totalValue: number;
  grandTotal?: number;
  typeBreakdown: Record<string, number>;
  valuationComplete?: boolean;
};

/** Current-boundary projection only. Never backdate current marks or change XIRR evidence. */
export function withDashboardBridgeClosing<T extends Sheet>(sheet: T, dashboard: Dashboard, today: string): T & {
  closingBasis?: "dashboard";
} {
  if (sheet.endDate !== today) return sheet;
  const closing = dashboard.grandTotal ?? dashboard.totalValue;
  const amounts = new Map<string, number>();
  for (const [type, amount] of Object.entries(dashboard.typeBreakdown || {})) {
    if (typeof amount !== "number" || !Number.isFinite(amount)) return sheet;
    const label = dashboardAssetClassLabel(type);
    amounts.set(label, (amounts.get(label) || 0) + amount);
  }
  // No balancing class or residual is invented if the source itself disagrees.
  if (!Number.isFinite(closing) || !amounts.size ||
    Math.abs([...amounts.values()].reduce((sum, value) => sum + value, 0) - closing) > 0.02) return sheet;
  const prior = new Map(sheet.classes.map(row => [dashboardAssetClassLabel(row.assetClass), row]));
  const labels = [...new Set([...prior.keys(), ...amounts.keys()])];
  const classes = labels.filter(label => !(label === "Alternatives" &&
    !amounts.has(label) && prior.get(label)?.startValue == null &&
    labels.some(other => other.startsWith("Alternatives — ")))).map(label => {
    const original = prior.get(label);
    const openingComplete = original?.startComplete ?? original?.complete ?? false;
    const endValue = amounts.get(label) ?? (dashboard.valuationComplete === false ? null : 0);
    const change = openingComplete && original?.startValue != null && endValue != null ? endValue - original.startValue : null;
    return {
      ...(original || { startValue: null, startComplete: false, rows: [], reasons: ["No dated opening available"],
        availableCount: 0, excludedCount: 1, estimatedCount: 0 }),
      assetClass: original?.assetClass || label,
      startComplete: openingComplete,
      endValue, endComplete: dashboard.valuationComplete !== false,
      change, knownChange: change, complete: openingComplete && dashboard.valuationComplete !== false,
      closingSource: "dashboard" as const,
    };
  });
  const supported = classes.filter(row => row.change != null);
  const allOpenings = classes.every(row => row.startComplete ?? row.complete);
  return {
    ...sheet, classes, closingBasis: "dashboard",
    total: {
      ...sheet.total, endValue: closing, endComplete: dashboard.valuationComplete !== false,
      complete: allOpenings && dashboard.valuationComplete !== false,
      change: allOpenings && sheet.total.startValue != null ? closing - sheet.total.startValue : null,
      knownChange: supported.length ? supported.reduce((sum, row) => sum + row.change!, 0) : null,
    },
  } as T & { closingBasis: "dashboard" };
}
