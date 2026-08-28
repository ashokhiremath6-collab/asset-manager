export const FUND_TRANSACTION_ACTIONS = [
  "BUY",
  "SELL",
  "SWITCH_IN",
  "SWITCH_OUT",
  "DIVIDEND",
] as const;

export type FundTransactionAction = typeof FUND_TRANSACTION_ACTIONS[number];
export type SwitchLinkState = "NOT_APPLICABLE" | "UNLINKED" | "LINKED";

const ACTION_ALIASES: Record<string, FundTransactionAction> = {
  BUY: "BUY",
  SUBSCRIPTION: "BUY",
  SELL: "SELL",
  REDEMPTION: "SELL",
  SWITCH_IN: "SWITCH_IN",
  "SWITCH IN": "SWITCH_IN",
  SWITCH_OUT: "SWITCH_OUT",
  "SWITCH OUT": "SWITCH_OUT",
  DIVIDEND: "DIVIDEND",
  DIVIDEND_RECEIVED: "DIVIDEND",
  "DIVIDEND RECEIVED": "DIVIDEND",
};

export function normalizeFundTransactionAction(value: unknown): FundTransactionAction | null {
  if (typeof value !== "string") return null;
  return ACTION_ALIASES[value.trim().toUpperCase().replace(/-/g, "_")] || null;
}

export function fundUnitDelta(action: FundTransactionAction, quantity: number): number {
  if (action === "DIVIDEND") return 0;
  return action === "BUY" || action === "SWITCH_IN" ? quantity : -quantity;
}

export function oppositeFundAction(action: FundTransactionAction): FundTransactionAction {
  if (action === "BUY") return "SELL";
  if (action === "SELL") return "BUY";
  if (action === "SWITCH_IN") return "SWITCH_OUT";
  if (action === "SWITCH_OUT") return "SWITCH_IN";
  return "DIVIDEND";
}

export function switchLinkState(action: FundTransactionAction, pairId: string | null): SwitchLinkState {
  if (action !== "SWITCH_IN" && action !== "SWITCH_OUT") return "NOT_APPLICABLE";
  return pairId ? "LINKED" : "UNLINKED";
}

export function destinationUnits(sourceUnits: number, sourceNav: number, destinationNav: number): number {
  if (!(sourceUnits > 0) || !(sourceNav > 0) || !(destinationNav > 0)) {
    throw new Error("Switch units and both NAVs must be positive");
  }
  return sourceUnits * sourceNav / destinationNav;
}

export function isExternalFundFlow(action: FundTransactionAction): boolean {
  return action === "BUY" || action === "SELL";
}