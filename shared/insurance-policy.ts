export const INSURANCE_PURPOSES = ["PROTECTION", "INVESTMENT"] as const;
export type InsurancePurpose = typeof INSURANCE_PURPOSES[number];

type InsurancePurposeRecord = {
  purpose?: string | null;
  fundValue?: number | null;
  currentValue?: number | null;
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