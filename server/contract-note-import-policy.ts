import {
  getKnownNonCashEquityReason,
  type ContractNoteTrade,
} from "./contract-note-parser";

export type IneligibleContractNoteTrade = {
  trade: ContractNoteTrade;
  reason: string;
};

/**
 * Defense-in-depth for the import route. Explicit review can acknowledge
 * uncertainty, but it cannot override a deterministically ineligible asset
 * class such as F&O, currency, commodity, debt, or mutual funds.
 */
export function findIneligibleContractNoteTrades(
  trades: ContractNoteTrade[],
): IneligibleContractNoteTrade[] {
  return trades.flatMap((trade) => {
    const reason = getKnownNonCashEquityReason(trade);
    return reason ? [{ trade, reason }] : [];
  });
}