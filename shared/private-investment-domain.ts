export const PRIVATE_INVESTMENT_PRICING_FIELDS = [
  "quantity",
  "avgCost",
  "marketPrice",
  "amountInvested",
  "currentValuation",
  "exitAmount",
] as const;

export type PrivateInvestmentPricingField = typeof PRIVATE_INVESTMENT_PRICING_FIELDS[number];

export const PRIVATE_INVESTMENT_METRIC_CHANGE_FIELDS = new Set([
  "quantity", "avgCost", "marketPrice", "amountInvested", "currentValuation",
  "investmentDate", "status", "exitDate", "exitAmount",
]);

/**
 * Normalizes an optional numeric form/API value. Missing values stay missing,
 * explicit blanks become null, and zero is a valid value.
 */
export function normalizeNonnegativeFiniteNumber(
  value: unknown,
  label: string,
): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const cleaned = typeof value === "string" ? value.replace(/,/g, "").trim() : value;
  if (cleaned === "") return null;
  const normalized = typeof cleaned === "string" ? Number(cleaned) : cleaned;
  if (typeof normalized !== "number" || !Number.isFinite(normalized)) {
    throw new Error(`${label} must be a finite number`);
  }
  if (normalized < 0) throw new Error(`${label} must not be negative`);
  return normalized;
}

/**
 * Derives totals whenever a complete unit pair exists. If either operand is
 * absent, an explicit legacy total is retained instead.
 */
export function normalizePrivateInvestmentPricing<T extends Record<string, unknown>>(values: T): T {
  const result: Record<string, unknown> = { ...values };
  for (const field of PRIVATE_INVESTMENT_PRICING_FIELDS) {
    if (field in values) result[field] = normalizeNonnegativeFiniteNumber(values[field], field);
  }

  const quantity = result.quantity;
  const avgCost = result.avgCost;
  const marketPrice = result.marketPrice;
  if (typeof quantity === "number" && typeof avgCost === "number") {
    result.amountInvested = quantity * avgCost;
  }
  if (typeof quantity === "number" && typeof marketPrice === "number") {
    result.currentValuation = quantity * marketPrice;
  }
  return result as T;
}

/** Calculates the established private-investment MOIC and annualized IRR. */
export function calculatePrivateInvestmentMetrics(
  values: Record<string, unknown>,
  now = new Date(),
): { moic: number | null; irr: number | null } {
  const invested = typeof values.amountInvested === "number" ? values.amountInvested : null;
  const current = typeof values.currentValuation === "number" ? values.currentValuation : null;
  const exitAmount = typeof values.exitAmount === "number" ? values.exitAmount : null;
  const status = values.status;
  // An exited record uses realized proceeds whenever they are explicitly
  // present. In particular, zero is a real total loss, not a signal to use a
  // stale mark-to-market valuation. Missing proceeds intentionally fall back
  // to current valuation for legacy exited records.
  const endValue = status === "Exited" && exitAmount !== null ? exitAmount : current;
  const moic = invested != null && endValue != null && invested > 0 ? endValue / invested : null;
  if (!invested || invested <= 0 || endValue == null || endValue < 0 || typeof values.investmentDate !== "string") {
    return { moic, irr: null };
  }
  const startDate = new Date(values.investmentDate);
  const endDate = status === "Exited" && typeof values.exitDate === "string" && values.exitDate
    ? new Date(values.exitDate)
    : now;
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) return { moic, irr: null };
  const years = (endDate.getTime() - startDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (years <= 0.01) return { moic, irr: null };
  return { moic, irr: endValue === 0 ? -100 : Math.round((Math.pow(endValue / invested, 1 / years) - 1) * 10000) / 100 };
}

export function privateInvestmentMetricsAreInvalidated(corrections: Array<{ afterValues: unknown }>): boolean {
  return corrections.some(({ afterValues }) =>
    !!afterValues && typeof afterValues === "object" &&
    Object.keys(afterValues as Record<string, unknown>).some(key => PRIVATE_INVESTMENT_METRIC_CHANGE_FIELDS.has(key)),
  );
}

/** Null/unknown legacy provenance is deliberately not considered manual. */
export function isManualPrivateInvestmentSource(source: unknown): boolean {
  return typeof source === "string" && source.trim().toLowerCase() === "manual";
}