import { z } from "zod";

export const brokerDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value =>
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, "Choose a valid date.");
export const brokerMoney = z.string().regex(/^-?\d{1,13}(?:\.\d{1,2})?$/, "Enter an amount with at most two decimal places.");
export const brokerOpeningSchema = z.object({
  accounts: z.array(z.object({
    entityId: z.string().uuid(), tradingCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/),
    openingDate: brokerDate, openingBalance: brokerMoney,
    includeManualTrades: z.boolean().default(true),
  }).strict()).min(1).max(30),
}).strict();
export const brokerTransferSchema = z.object({
  requestId: z.string().uuid(), accountId: z.string().uuid(), bankAccountId: z.string().uuid(),
  date: brokerDate, direction: z.enum(["TO_BANK", "FROM_BANK"]),
  amount: brokerMoney.refine(value => moneyPaise(value) > 0n, "Enter a positive transfer amount."),
  reference: z.string().trim().min(3).max(200),
  bankAlreadyIncluded: z.boolean(),
  expectedBankBalanceId: z.string().uuid(),
}).strict();

export function moneyPaise(value: string): bigint {
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Invalid cash amount.");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return negative ? -result : result;
}
export function paiseMoney(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}
export type BrokerMovement = {
  id: string; date: string; description: string; amount: string; source: string;
  actor?: string | null; reversalOf?: string | null;
};
export type BrokerAccountView = {
  id: string; entityId: string; entityName: string; tradingCode: string; openingDate: string;
  openingBalance: string; balance: string; includeManualTrades: boolean;
  movements: BrokerMovement[]; issues: string[];
};
export type BrokerCashView = {
  accounts: BrokerAccountView[];
  banks: { id: string; entityId: string; bankName: string; accountNumber: string | null;
    currency: string; balance: string; balanceId: string; balanceDate: string }[];
};
