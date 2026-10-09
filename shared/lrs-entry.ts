/**
 * LRS classifications are deliberately more specific than the dashboard's
 * FOREIGN_STOCKS asset class.  Keep these labels stable: they are persisted.
 */
export const LRS_INVESTMENT_TYPES = [
  "ELN",
  "ORDINARY SHARES",
  "MUTUAL FUNDS",
  "PARTICIPATION CERTIFICATE",
  "BONDS & DEBENTURES",
  "ALTERNATIVE FUNDS",
  "CASH INVESTMENTS",
  "BANK CASH",
  "SAVINGS",
  "INVESTMENT ACCOUNT",
] as const;

export type LrsInvestmentType = typeof LRS_INVESTMENT_TYPES[number];

export function isLrsCashBalanceType(value: string | null | undefined): boolean {
  return value === "CASH INVESTMENTS" || value === "BANK CASH"
    || value === "SAVINGS" || value === "INVESTMENT ACCOUNT";
}

export const LRS_CASH_XIRR_REASON = "XIRR is not applicable to cash balances held for liquidity. Cash remains included in portfolio value and currency exposure.";

const LEGACY_LRS_ELN_TYPES = ["ELN (FIXED COUPON RATE)", "ELN (OTHER)"] as const;

export const isLrsCouponInstrument = (type: string | null | undefined): boolean =>
  type === "BONDS & DEBENTURES" || !!type?.startsWith("ELN");

export function isRecognizedLrsInvestmentType(value: string | null | undefined): boolean {
  return (LRS_INVESTMENT_TYPES as readonly string[]).includes(String(value || ""))
    || (LEGACY_LRS_ELN_TYPES as readonly string[]).includes(String(value || ""));
}

export function toLrsDisplayInvestmentType(
  investmentType: string | null | undefined,
  instrumentName: string | null | undefined,
): string | null {
  const name = String(instrumentName || "").trim();
  if (/^(ordinary shares?|common stock|exchange traded fund|american depositary receipt|depositary receipt)\b/i.test(name)) {
    return "ORDINARY SHARES";
  }
  if (/^(equity linked note|ELN)\b/i.test(name)) return "ELN";
  if (investmentType) return String(investmentType).startsWith("ELN") ? "ELN" : investmentType;
  if (/^participation certificate\b/i.test(name)) return "PARTICIPATION CERTIFICATE";
  if (/^(bond|floating rate note|fixed rate note)\b/i.test(name)) return "BONDS & DEBENTURES";
  if (/\/MCSA\s+[A-Z]{3}$/i.test(name)) return "BANK CASH";
  if (String(investmentType || "").startsWith("ELN")) return "ELN";
  return investmentType || null;
}

export const LRS_TYPE_GROUPS = {
  EQUITY: LRS_INVESTMENT_TYPES.slice(0, 4),
  "FIXED INCOME": ["BONDS & DEBENTURES"],
  ALTERNATIVE: ["ALTERNATIVE FUNDS"],
  CASH: ["CASH INVESTMENTS", "BANK CASH", "SAVINGS", "INVESTMENT ACCOUNT"],
} as const;