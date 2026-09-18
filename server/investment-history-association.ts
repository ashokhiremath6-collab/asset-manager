import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";

type Holding = {
  id: string; portfolioId?: string | null; entityId?: string | null; currency?: string | null;
  companyName?: string | null; isin?: string | null; ticker?: string | null; rawRowJson?: unknown;
};
type Trade = {
  appliedHoldingId?: string | null; portfolioId?: string | null; entityId?: string | null;
  currency?: string | null; name?: string | null; isin?: string | null; ticker?: string | null;
  contractNoteImportId?: string | null; positionLinkBlocked?: boolean; positionLinkReason?: string;
};
const clean = (value?: string | null) => (value || "").trim().toUpperCase();
const holdingIsin = (holding: Holding) => clean(holding.isin ||
  (typeof (holding.rawRowJson as any)?.ISIN === "string" ? (holding.rawRowJson as any).ISIN : null));

/** Even a saved ID cannot override a contradictory owner, book or security. */
export function explicitInvestmentLinkIssue(trade: Trade, holding: Holding, portfolioId: string): string | null {
  if (trade.appliedHoldingId !== holding.id) return null;
  if (trade.positionLinkBlocked) return trade.positionLinkReason || "The saved history association could not be verified.";
  if (trade.portfolioId !== portfolioId || (trade.entityId || null) !== (holding.entityId || null)) {
    return "The saved history link conflicts with this holding's portfolio or owner.";
  }
  if (isRemovedStockHolding(holding as any)) return "The saved history points to a removed holding.";
  if (clean(trade.currency) && clean(holding.currency) && clean(trade.currency) !== clean(holding.currency)) {
    return "The saved history currency conflicts with this holding's currency.";
  }
  if (clean(trade.isin) && holdingIsin(holding) && clean(trade.isin) !== holdingIsin(holding)) {
    return "The saved history security identity conflicts with this holding's identity.";
  }
  return null;
}

/**
 * Shared by the stock/MF history view, working history and per-position returns.
 * Cross-snapshot links must first be resolved from their source evidence.
 * Never turn an explicit link to a different position into an ISIN/name match.
 */
export function matchesInvestmentHistoryRow(
  trade: Trade, holding: Holding, portfolioId: string, allowIdentityMatch: boolean,
): boolean {
  if (trade.positionLinkBlocked || isRemovedStockHolding(holding as any)) return false;
  if (trade.portfolioId !== portfolioId || (trade.entityId || null) !== (holding.entityId || null)) return false;
  if (trade.appliedHoldingId) {
    return trade.appliedHoldingId === holding.id && !explicitInvestmentLinkIssue(trade, holding, portfolioId);
  }
  if (!allowIdentityMatch) return false;
  if (clean(trade.currency) !== clean(holding.currency)) return false;
  // Legacy manual names are supported only when neither side has a stronger
  // identity. A broker import may never acquire a link by company name.
  if (trade.contractNoteImportId && !trade.isin && !trade.ticker) return false;
  const effective = { ...holding, isin: holdingIsin(holding) || null };
  const key = tradeCashFlowIdentityKey(trade);
  return key === holdingCashFlowIdentityKey(effective) && !key.endsWith(":name:");
}

/** Keep an explicit, same-owner link visible for correction, not calculation. */
export function matchesInvestmentHistoryReviewRow(
  trade: Trade, holding: Holding, portfolioId: string, allowIdentityMatch: boolean,
): boolean {
  if (matchesInvestmentHistoryRow(trade, holding, portfolioId, allowIdentityMatch)) return true;
  return trade.appliedHoldingId === holding.id && trade.portfolioId === portfolioId
    && (trade.entityId || null) === (holding.entityId || null) && !isRemovedStockHolding(holding as any);
}