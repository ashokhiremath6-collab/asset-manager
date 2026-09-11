/** A reconciled ledger establishes recorded returns, not a complete coupon schedule. */
export const LRS_RECORDED_RETURN_COVERAGE = "Calculated from recorded cash flows only, net of withholding, through each terminal valuation date. Coupon schedule completeness is unverified. No recorded coupon does not mean none was due; the first payment may not yet be due. Future payments are not estimated.";

export function lrsCouponTermsCaption(input: { name?: string | null; companyName?: string | null; couponRate?: unknown }) {
  const floating = /\b(floating(?:[- ]rate)?|float(?:ing)?|frn|sofr|libor|euribor)\b/i.test(input.name || input.companyName || "");
  const rate = input.couponRate == null || input.couponRate === "" ? null : Number(input.couponRate);
  const validRate = rate != null && Number.isFinite(rate) && rate >= 0;
  if (floating) return `Floating-rate coupon (instrument description) · ${validRate ? `reference rate ${rate}% p.a.; not fixed` : "benchmark, spread and reset terms not recorded"}`;
  return validRate ? `Coupon reference rate: ${rate}% p.a. · fixed/floating basis unverified` : "Coupon terms not recorded · rate and payment schedule unknown";
}

export type LrsCouponFlowCoverage = {
  id: string;
  date: string;
  currency: string;
  gross: number | null;
  withheld: number | null;
  net: number | null;
  treatment: "included" | "after-valuation" | "unavailable";
};