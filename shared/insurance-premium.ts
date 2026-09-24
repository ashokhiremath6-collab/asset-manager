/** Annual premium is a rate, not the amount paid over the policy's life. */
export function totalInsurancePremiumPaid(
  annualPremium: number | null | undefined,
  paidYears: number | null | undefined,
): number | null {
  if (annualPremium == null || !Number.isFinite(annualPremium) || annualPremium < 0 ||
    paidYears == null || !Number.isInteger(paidYears) || paidYears < 1 || paidYears > 150) return null;
  const total = annualPremium * paidYears;
  return Number.isFinite(total) ? total : null;
}