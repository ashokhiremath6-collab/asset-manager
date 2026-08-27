export const INSURANCE_PURPOSES = ["PROTECTION", "INVESTMENT"] as const;
export type InsurancePurpose = typeof INSURANCE_PURPOSES[number];
export const INSURANCE_CATEGORIES = ["CARS", "HOME", "MEDICLAIM", "TRAVEL", "OTHER"] as const;
export type InsuranceCategory = typeof INSURANCE_CATEGORIES[number];

type InsurancePurposeRecord = {
  purpose?: string | null;
  fundValue?: number | null;
  currentValue?: number | null;
};

type InsuranceCategoryRecord = {
  category?: string | null;
  policyType?: string | null;
  policyName?: string | null;
  description?: string | null;
  notes?: string | null;
};

function usableValue(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function resolvedInsurancePurpose(policy: InsurancePurposeRecord): InsurancePurpose {
  if (policy.purpose === "INVESTMENT") return "INVESTMENT";
  if (policy.purpose === "PROTECTION") return "PROTECTION";
  return (usableValue(policy.fundValue) || 0) > 0 || (usableValue(policy.currentValue) || 0) > 0
    ? "INVESTMENT"
    : "PROTECTION";
}

export function insuranceInvestmentValue(policy: InsurancePurposeRecord): number {
  if (resolvedInsurancePurpose(policy) !== "INVESTMENT") return 0;
  const fundValue = usableValue(policy.fundValue);
  const currentValue = usableValue(policy.currentValue);
  if (fundValue != null && fundValue > 0) return fundValue;
  return currentValue ?? fundValue ?? 0;
}

export function resolvedInsuranceCategory(policy: InsuranceCategoryRecord): InsuranceCategory {
  if (INSURANCE_CATEGORIES.includes(policy.category as InsuranceCategory)) return policy.category as InsuranceCategory;
  const text = [policy.policyType, policy.policyName, policy.description, policy.notes].filter(Boolean).join(" ").toLowerCase();
  if (/\b(car|motor|vehicle|auto)\b/.test(text)) return "CARS";
  if (/\b(home|house|property)\b/.test(text)) return "HOME";
  if (/\b(mediclaim|medical|health|hospital)\b/.test(text)) return "MEDICLAIM";
  if (/\btravel|trip\b/.test(text)) return "TRAVEL";
  return "OTHER";
}