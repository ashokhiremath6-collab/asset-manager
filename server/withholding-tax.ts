export type WithholdingPaymentInput = {
  type: string;
  amount?: unknown;
  grossAmount?: unknown;
  withholdingTax?: unknown;
  taxJurisdiction?: unknown;
};

export type WithholdingPaymentResult =
  | {
      ok: true;
      grossAmount: number | null;
      withholdingTax: number | null;
      netAmount: number;
      taxJurisdiction: string | null;
    }
  | { ok: false; message: string };

export function normalizeWithholdingPayment(input: WithholdingPaymentInput): WithholdingPaymentResult {
  const supportsWithholding = input.type === "INTEREST" || input.type === "DIVIDEND";
  const gross = input.grossAmount == null || input.grossAmount === ""
    ? Number(input.amount)
    : Number(input.grossAmount);
  const tax = supportsWithholding && input.withholdingTax != null && input.withholdingTax !== ""
    ? Number(input.withholdingTax)
    : 0;

  if (!Number.isFinite(gross) || gross <= 0) {
    return { ok: false, message: "gross amount must be a positive number" };
  }
  if (!Number.isFinite(tax) || tax < 0 || tax >= gross) {
    return { ok: false, message: "withholding tax must be zero or less than the gross amount" };
  }

  const jurisdiction = typeof input.taxJurisdiction === "string" && input.taxJurisdiction.trim()
    ? input.taxJurisdiction.trim()
    : "Singapore";
  return {
    ok: true,
    grossAmount: supportsWithholding ? gross : null,
    withholdingTax: supportsWithholding ? tax : null,
    netAmount: gross - tax,
    taxJurisdiction: supportsWithholding && tax > 0 ? jurisdiction : null,
  };
}