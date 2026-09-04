import { snapshotDateToIso } from "@shared/snapshot-date";
import { calculateXIRR } from "./xirr";

export const ALTERNATIVE_PAYMENT_TYPES = ["INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"] as const;

const INVESTMENT_TYPES = new Set(["INVESTMENT", "CONTRIBUTION"]);
const INFLOW_TYPES = new Set([
  "WITHDRAWAL",
  "DISTRIBUTION",
  "CAPITAL_DISTRIBUTION",
  ...ALTERNATIVE_PAYMENT_TYPES,
]);

export type AlternativeLedgerFlow = {
  date: string;
  amount: number;
  type: string;
};

export function calculateAlternativeXirrPct(input: {
  flows: AlternativeLedgerFlow[];
  fallbackInvestment?: { date: string | null; amount: number } | null;
  currentValue: number;
  currentValueDate: string | null;
}): { xirrPct: number | null; paymentCount: number } {
  const terminalIso = snapshotDateToIso(input.currentValueDate);
  const terminalDate = terminalIso ? new Date(`${terminalIso}T00:00:00Z`) : null;
  const cashFlows: { date: Date; amount: number }[] = [];
  const hasExplicitInvestment = input.flows.some((flow) => INVESTMENT_TYPES.has(flow.type));
  let paymentCount = 0;

  if (!hasExplicitInvestment && input.fallbackInvestment && input.fallbackInvestment.amount > 0) {
    const iso = snapshotDateToIso(input.fallbackInvestment.date);
    if (iso) cashFlows.push({ date: new Date(`${iso}T00:00:00Z`), amount: -input.fallbackInvestment.amount });
  }

  for (const flow of input.flows) {
    const iso = snapshotDateToIso(flow.date);
    if (!iso || !Number.isFinite(flow.amount) || flow.amount <= 0) continue;
    const date = new Date(`${iso}T00:00:00Z`);
    if (ALTERNATIVE_PAYMENT_TYPES.includes(flow.type as (typeof ALTERNATIVE_PAYMENT_TYPES)[number])) {
      paymentCount += 1;
    }
    // A payment later than the latest valuation remains recorded, but cannot
    // enter XIRR until a statement establishes the remaining value after it.
    if (terminalDate && date > terminalDate) continue;
    if (INVESTMENT_TYPES.has(flow.type)) cashFlows.push({ date, amount: -flow.amount });
    else if (INFLOW_TYPES.has(flow.type)) cashFlows.push({ date, amount: flow.amount });
    else if (flow.type === "TAX_PAYMENT") cashFlows.push({ date, amount: -flow.amount });
  }

  if (input.currentValue > 0 && terminalDate) {
    cashFlows.push({ date: terminalDate, amount: input.currentValue });
  }

  const rate = cashFlows.length >= 2 ? calculateXIRR(cashFlows) : null;
  return {
    xirrPct: rate == null || !Number.isFinite(rate) ? null : rate * 100,
    paymentCount,
  };
}