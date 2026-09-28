export interface TransactionLabelInput {
  action?: string | null;
  reversalOfTransactionId?: string | null;
  assetType?: string | null;
  name?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  contractNoteImportId?: string | null;
}

/**
 * Fund-entry APIs historically encode subscriptions/redemptions as BUY/SELL.
 * Retain those semantics for fund records, but never relabel exchange trades
 * or ETFs merely because they are kept in a fund portfolio.
 * Explicit SUBSCRIPTION/REDEMPTION always win, including bonds/new issues.
 * Unknown asset types keep the recorded action; amounts are not evidence.
 */
export function transactionEventType(transaction: TransactionLabelInput): string {
  const action = transaction.action?.trim().toUpperCase() || "";
  const fundEntry = ["mutual_fund", "short_term_fund", "debt_fund"].includes(
    transaction.assetType?.trim().toLowerCase() || "",
  );
  const marketEvidence = !!transaction.contractNoteImportId || !!transaction.exchange?.trim()
    || /\betf\b|bees\b/i.test(`${transaction.name || ""} ${transaction.ticker || ""}`);
  if (fundEntry && !marketEvidence) {
    if (action === "BUY") return "SUBSCRIPTION";
    if (action === "SELL") return "REDEMPTION";
  }
  return action === "PURCHASE" ? "BUY" : action === "SALE" ? "SELL" : action;
}

/** Never infer a sale from an unfamiliar action. */
export function transactionLabel(transaction: TransactionLabelInput): string {
  const action = transactionEventType(transaction);
  const labels: Record<string, string> = {
    BUY: "Buy",
    SELL: "Sale",
    PURCHASE: "Buy",
    SALE: "Sale",
    DIVIDEND: "Dividends",
    SPLIT: "Splits",
    MERGER_IN: "Merger shares received",
    MERGER_OUT: "Merger shares surrendered",
    MERGER_CASH: "Fractional-share cash",
    INTEREST: "Interest / Coupon",
    SUBSCRIPTION: "Subscription",
    REDEMPTION: "Redemption",
    SWITCH_IN: "Switch in",
    SWITCH_OUT: "Switch out",
    OPENING_UNITS: "Dated opening units (not a purchase)",
    FEE: "Fee",
    CASH_TRANSFER_IN: "Cash transfer in",
    CASH_TRANSFER_OUT: "Cash transfer out",
    FX_IN: "FX in",
    FX_OUT: "FX out",
  };
  const label = labels[action] || (action ? action.replace(/_/g, " ") : "Unknown transaction");
  return transaction.reversalOfTransactionId ? `${label} (reversal)` : label;
}