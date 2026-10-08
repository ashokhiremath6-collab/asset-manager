import { assetDateToIso } from "./asset-date";
import { mfStoredUnitRoundingTolerance } from "./mf-history-review";
import { isImmaterialUnitDifference } from "./financial-materiality";

type HistoryTrade = {
  id: string; action: string; tradeDate: string; quantity: number;
  createdAt?: string | Date | null; evidenceJson?: { kind?: string; reference?: string } | null;
};

export function isFundOpeningEvidence(trade: HistoryTrade) {
  return trade.action === "OPENING_UNITS" && trade.evidenceJson?.kind === "FUND_OPENING_UNITS";
}

/** Position-only evidence seeds unit balances, never transaction cash flows. */
export function projectFundHistoryBalances<T extends HistoryTrade>(trades: T[], terminalUnits?: number | null,
  roundoff?: { ledgerUnits: number } | null,
  valuation?: { unitValue: number | null; currency: string | null }) {
  const ordered = trades.map((trade, index) => ({ trade, index })).sort((a, b) =>
    String(assetDateToIso(a.trade.tradeDate) || "").localeCompare(String(assetDateToIso(b.trade.tradeDate) || "")) ||
    String(a.trade.createdAt || "").localeCompare(String(b.trade.createdAt || "")) || a.index - b.index);
  const balances = new Map<string, number>();
  const hasOpening = ordered.some(({ trade }) => isFundOpeningEvidence(trade));
  const hasOpeningPurchase = ordered.some(({ trade }) => ["BUY", "SWITCH_IN"].includes(trade.action));
  let balance = 0;
  let wentNegative = false;
  let openingSeen = false;
  let financialSeen = false;
  let balanceIssue: string | null = !hasOpening && !hasOpeningPurchase && ordered.length
    ? "No recorded purchase establishes the opening unit balance." : null;
  for (const { trade } of ordered) {
    const quantity = Number(trade.quantity);
    const opening = isFundOpeningEvidence(trade);
    const direction = ["BUY", "SWITCH_IN"].includes(trade.action) ? 1
      : ["SELL", "SWITCH_OUT"].includes(trade.action) ? -1
      : trade.action === "DIVIDEND" ? 0 : null;
    if (!assetDateToIso(trade.tradeDate) || !Number.isFinite(quantity) ||
      (opening ? quantity <= 0 || openingSeen || financialSeen : direction == null || direction !== 0 && quantity <= 0)) {
      balanceIssue = "A transaction or opening record has an invalid date, type, sequence or unit quantity.";
    }
    if (opening) openingSeen = true;
    else financialSeen = true;
    if (!balanceIssue) {
      balance = Math.round((opening ? quantity : balance + direction! * quantity) * 1e6) / 1e6;
      if (balance < -1e-4) wentNegative = true;
      balances.set(trade.id, balance);
    }
  }
  const roundedFinal = !!roundoff && !balanceIssue && ordered.length > 0
    && Math.abs(balance - roundoff.ledgerUnits) < 1e-4;
  if (roundedFinal) {
    balances.set(ordered[ordered.length - 1].trade.id, 0);
    balance = 0;
  }
  if (!balanceIssue && ordered.length && terminalUnits != null && Number.isFinite(terminalUnits)
    && Math.abs(balance - terminalUnits) > Math.max(1e-4,
      mfStoredUnitRoundingTolerance(Math.max(Math.abs(balance), Math.abs(terminalUnits))))) {
    if (!isImmaterialUnitDifference(balance, terminalUnits, valuation?.unitValue, valuation?.currency))
      balanceIssue = `Recorded transactions calculate ${balance.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units; the saved holding has ${terminalUnits.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units. The saved balance may have counted a transaction already included in a statement. Use Reconcile history with statement to review and restore the statement balance. No units have been changed automatically.`;
  }
  if (wentNegative && !roundedFinal)
    balanceIssue = `${balanceIssue ? `${balanceIssue} ` : ""}The recorded balance goes below zero; check the purchase lots, transaction dates and redemption units.`;
  return { ordered, balances, balanceIssue, roundedFinal, hasOpening };
}