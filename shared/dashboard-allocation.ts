import { toLrsDisplayInvestmentType } from "./lrs-entry";

export type AllocationBucket = "Equity" | "Debt" | "Others" | "Real Estate";
export type LrsAllocation = { equity: number; debt: number; eln: number };

/** Use the exact current, scoped INR rows already summed into the Dashboard. */
export function splitLrsAllocation(rows: readonly {
  investmentType?: string | null; name?: string | null; currentValueInr?: number | null;
}[]): LrsAllocation {
  const result: LrsAllocation = { equity: 0, debt: 0, eln: 0 };
  for (const row of rows) {
    // Missing INR marks are also excluded from the canonical known-value headline.
    if (row.currentValueInr == null) continue;
    const value = Number(row.currentValueInr);
    if (!Number.isFinite(value)) throw new Error("LRS allocation values are unavailable.");
    const type = toLrsDisplayInvestmentType(row.investmentType, row.name)?.toUpperCase().trim();
    if (type?.startsWith("ELN")) result.eln += value;
    else if (type === "BONDS & DEBENTURES" || type === "BONDS AND DEBENTURES" || type === "BONDS") result.debt += value;
    else result.equity += value; // User-approved rule: the remainder of LRS is equity.
  }
  return result;
}

// These are Dashboard reporting classes, not a guessed look-through of mixed funds.
export function dashboardAllocationBucket(assetClass: string): AllocationBucket {
  const key = assetClass.toLowerCase().replace(/[_–—-]/g, " ").replace(/\s+/g, " ").trim();
  if (key === "real estate") return "Real Estate";
  if (["direct equity", "equity etfs", "mutual funds", "pms", "private equity", "promoter investments", "iifl", "private investments"].includes(key)) {
    return "Equity";
  }
  if (["debt funds", "fixed income", "short term funds", "alternatives debentures"].includes(key)) return "Debt";
  return "Others";
}

export function buildDashboardAllocation(typeBreakdown: Record<string, number>, dashboardTotal: number, lrsAllocation?: LrsAllocation) {
  const buckets: Record<AllocationBucket, number> = { Equity: 0, Debt: 0, Others: 0, "Real Estate": 0 };
  const othersClasses: string[] = [];
  for (const [assetClass, value] of Object.entries(typeBreakdown)) {
    if (!Number.isFinite(value)) throw new Error("Allocation values are unavailable.");
    if (assetClass.toUpperCase() === "LRS" && value !== 0) {
      if (!lrsAllocation || !Object.values(lrsAllocation).every(Number.isFinite) ||
          Math.abs(lrsAllocation.equity + lrsAllocation.debt + lrsAllocation.eln - value) > 0.02) {
        throw new Error("LRS equity, bonds and ELNs are not available on the same Dashboard valuation basis.");
      }
      buckets.Equity += lrsAllocation.equity;
      buckets.Debt += lrsAllocation.debt;
      buckets.Others += lrsAllocation.eln;
      if (lrsAllocation.eln !== 0) othersClasses.push("LRS — ELNs");
    } else {
      const bucket = dashboardAllocationBucket(assetClass);
      buckets[bucket] += value;
      if (bucket === "Others" && value !== 0) othersClasses.push(assetClass);
    }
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
    othersClasses: othersClasses.sort(),
  };
}
