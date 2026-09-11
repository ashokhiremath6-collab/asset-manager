/** Display recorded event types; never infer a sale from an unfamiliar action. */
export function transactionLabel(transaction: { action?: string | null; reversalOfTransactionId?: string | null }): string {
  const action = transaction.action?.trim().toUpperCase() || "";
  const labels: Record<string, string> = {
    BUY: "Purchase",
    SELL: "Redemption / Sale",
    DIVIDEND: "Dividends",
    SPLIT: "Splits",
    INTEREST: "Interest / Coupon",
    SUBSCRIPTION: "Subscription",
    REDEMPTION: "Redemption",
    SWITCH_IN: "Switch in",
    SWITCH_OUT: "Switch out",
    FEE: "Fee",
    CASH_TRANSFER_IN: "Cash transfer in",
    CASH_TRANSFER_OUT: "Cash transfer out",
    FX_IN: "FX in",
    FX_OUT: "FX out",
  };
  const label = labels[action] || (action ? action.replace(/_/g, " ") : "Unknown transaction");
  return transaction.reversalOfTransactionId ? `${label} (reversal)` : label;
}