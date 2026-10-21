export type AllocationBucket = "Equity" | "Debt" | "Others" | "Real Estate";

// These are Dashboard reporting classes, not a guessed look-through of mixed funds.
export function dashboardAllocationBucket(assetClass: string): AllocationBucket {
  const key = assetClass.toLowerCase().replace(/[_–—-]/g, " ").replace(/\s+/g, " ").trim();
  if (key === "real estate") return "Real Estate";
  if (["direct equity", "equity etfs", "mutual funds", "pms", "private equity", "promoter investments"].includes(key)) {
    return "Equity";
  }
  if (["debt funds", "fixed income", "short term funds", "alternatives debentures"].includes(key)) return "Debt";
  return "Others";
}

export function buildDashboardAllocation(typeBreakdown: Record<string, number>, dashboardTotal: number) {
  const buckets: Record<AllocationBucket, number> = { Equity: 0, Debt: 0, Others: 0, "Real Estate": 0 };
  for (const [assetClass, value] of Object.entries(typeBreakdown)) {
    if (!Number.isFinite(value)) throw new Error("Allocation values are unavailable.");
    buckets[dashboardAllocationBucket(assetClass)] += value;
  }
  const total = Object.values(buckets).reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(dashboardTotal) || Math.abs(total - dashboardTotal) > 0.02) {
    throw new Error("Allocation values do not match the Dashboard total.");
  }
  if (Object.values(buckets).some(value => value < 0)) {
    throw new Error("A pie chart cannot represent negative asset-class balances.");
  }
  const included = Object.entries(buckets).map(([name, value]) => ({ name, value }));
  return {
    included,
    excluded: included.filter(row => row.name !== "Real Estate"),
    total,
    excludingRealEstateTotal: total - buckets["Real Estate"],
  };
}
