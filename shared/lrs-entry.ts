/**
 * LRS classifications are deliberately more specific than the dashboard's
 * FOREIGN_STOCKS asset class.  Keep these labels stable: they are persisted.
 */
export const LRS_INVESTMENT_TYPES = [
  "ELN (FIXED COUPON RATE)",
  "ELN (OTHER)",
  "ORDINARY SHARES",
  "MUTUAL FUNDS",
  "PARTICIPATION CERTIFICATE",
  "BONDS & DEBENTURES",
  "ALTERNATIVE FUNDS",
  "CASH INVESTMENTS",
  "BANK CASH",
] as const;

export type LrsInvestmentType = typeof LRS_INVESTMENT_TYPES[number];

export const LRS_TYPE_GROUPS = {
  EQUITY: LRS_INVESTMENT_TYPES.slice(0, 5),
  "FIXED INCOME": ["BONDS & DEBENTURES"],
  ALTERNATIVE: ["ALTERNATIVE FUNDS"],
  CASH: ["CASH INVESTMENTS", "BANK CASH"],
} as const;