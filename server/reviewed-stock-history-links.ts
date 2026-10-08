import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import { projectReviewedStockPurchaseAssociation } from "./reviewed-stock-purchase-association";

type ReviewedTrade = LinkedTrade & {
  id?: string; tenantId?: string; appliedSnapshotId?: string | null;
  action?: string; entryMode?: string | null; quantity?: number | null;
  price?: number | null; amount?: number | null;
};
type ReviewedPosition = InvestmentPosition & {
  quantity?: number | null; purchaseValue?: number | null;
};

/**
 * User-reviewed missing-source purchase association (2026-10-02).
 * This is not a name matcher, an exclusion, or permission to repair other
 * missing sources. The immutable ledger keeps its original reference.
 */
export function projectReviewedStockHistoryLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], trades: T[],
): Array<T & LinkedTrade> {
  return projectReviewedStockPurchaseAssociation(current, trades).map(trade => {
    const row = trade as ReviewedTrade;
    if (row.id !== "ec9a3b9a-7a2e-4990-9bdc-a0e8ae93f6e1"
      || row.tenantId !== "e873be72-912d-4be9-adb8-79667d3b0c55"
      || row.portfolioId !== "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe"
      || row.entityId !== "d084b7a2-da10-4648-9469-df199d14ebf9"
      || row.appliedHoldingId !== "682e531d-6f5d-4f9d-af94-18de578a04e9"
      || row.appliedSnapshotId !== "faa5eb74-5e41-4610-a588-c2b29034d2da"
      || row.entryMode !== "APPLIED" || row.action !== "BUY"
      || row.tradeDate !== "2026-09-03" || row.currency !== "INR"
      || Number(row.quantity) !== 1800 || Number(row.amount) !== 696618
      || Math.fround(Number(row.price)) !== Math.fround(387.01)
      || row.contractNoteImportId || row.isin || row.ticker
      || row.positionLinkBlocked !== true || row.positionLinkSourceMissing !== true
      || row.positionLinkHistorical || row.positionLinkSourceVerified) return trade;

    const targets = current.filter(position => {
      const holding = position as ReviewedPosition;
      return holding.portfolioId === row.portfolioId && holding.entityId === row.entityId
        && holding.currency === "INR" && !holding.accountId && !holding.isin
        && (!holding.ticker || holding.ticker === "SEAL" || holding.ticker === "SEALMATIC.BO")
        && holding.securityId === "90f05435-6b97-4e58-a96a-c75adba72610"
        && (holding.positionId || holding.id) === "c0b1139c-eb6a-457f-8250-4143971bbfb0"
        && Number(holding.quantity) === 1800 && Number(holding.purchaseValue) === 696600
        && !isRemovedStockHolding(holding);
    });
    if (targets.length !== 1) return trade;
    return {
      ...trade, appliedHoldingId: targets[0].id,
      positionLinkBlocked: false, positionLinkSourceMissing: false,
      positionLinkReason: "Reviewed missing-source purchase associated with its saved stock position.",
    };
  });
}