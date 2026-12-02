import { z } from "zod";

export const PMS_CASH_FLOW_TYPES = [
  "INVESTMENT", "TAX_PAYMENT", "WITHDRAWAL", "DISTRIBUTION",
  "INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT",
] as const;

export function normalizePmsCashFlowType(type: string): string {
  return type === "CONTRIBUTION" ? "INVESTMENT"
    : type === "CAPITAL_DISTRIBUTION" ? "WITHDRAWAL" : type;
}

// Accept older clients' labels, but store corrections using the existing
// canonical types. This does not rewrite or migrate original ledger records.
export const pmsCashFlowEditTypeSchema = z.string()
  .transform(normalizePmsCashFlowType)
  .pipe(z.enum(PMS_CASH_FLOW_TYPES));
