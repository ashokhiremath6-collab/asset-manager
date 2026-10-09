import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import { projectReviewedStockPurchaseAssociation, projectReviewedAgarwalOpeningRetirement } from "./reviewed-stock-purchase-association";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

type ReviewedTrade = LinkedTrade & {
  id?: string; tenantId?: string; appliedSnapshotId?: string | null;
  action?: string; entryMode?: string | null; quantity?: number | null;
  price?: number | null; amount?: number | null;
};
type ReviewedPosition = InvestmentPosition & {
  quantity?: number | null; purchaseValue?: number | null;
};

/** User confirmed one Ashok Sealmatic position. Broker fills support, not duplicate, its saved purchase. */
function projectReviewedSealmaticOverlap<T extends LinkedTrade>(current: InvestmentPosition[], trades: T[]): T[] {
  const scope = (r: Record<string, any>) =>
    r.tenantId === "e873be72-912d-4be9-adb8-79667d3b0c55"
    && r.portfolioId === "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe"
    && r.entityId === "385d6231-c13c-476c-85b1-5e5035137e62"
    && r.currency === "INR";
  const targets = current.filter((r: any) =>
    r.portfolioId === "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe"
    && r.entityId === "385d6231-c13c-476c-85b1-5e5035137e62"
    && r.currency === "INR" && r.accountId === "18536078"
    && r.securityId === "be6b29cf-ecbc-4be2-abd9-088059bf2b89"
    && (r.positionId || r.id) === "0939d54d-4334-4694-a0e9-3484b8e8fc70"
    && !isRemovedStockHolding(r));
  if (targets.length !== 1) return trades;
  const active = selectCurrentLedgerVersions(trades as any[]) as Array<Record<string, any>>;
  const manual = active.find(r => r.id === "5674b7f3-494b-4049-b825-7e733bb80da3");
  if (!manual || !scope(manual) || manual.action !== "BUY" || manual.entryMode !== "HISTORY_ONLY"
    || manual.tradeDate !== "2026-08-03" || manual.quantity !== 540 || manual.amount !== 215314.2
    || Math.fround(manual.price) !== Math.fround(398.73) || manual.contractNoteImportId
    || manual.positionLinkBlocked || manual.appliedHoldingId !== targets[0].id
    || manual.reversalOfTransactionId || manual.correctionOfTransactionId) return trades;
  const fills = active.filter(r => r.contractNoteImportId === "cfa726c3-7c38-463a-94ae-a78e433a21b1"
    && r.isin === "INE0O4601016");
  const expected = new Map([
    ["84ad25aa-bd7c-4cf0-b3f3-3a26695f6f8c", [360, 400, 144144]],
    ["f182ddc5-70a6-4b27-ac57-b48a121b0ba0", [180, 395, 71171.1]],
  ]);
  if (fills.length !== 2 || fills.some(r => {
    const facts = expected.get(r.id);
    return !facts || !scope(r) || r.action !== "BUY" || r.tradeDate !== "2026-08-03"
      || r.entryMode !== "HISTORY_ONLY" || r.quantity !== facts[0]
      || Math.fround(r.price) !== Math.fround(facts[1]) || r.amount !== facts[2]
      || r.ticker !== "SEALMATIC" || r.reversalOfTransactionId || r.correctionOfTransactionId
      || r.positionLinkBlocked || !["RECORDED_NEW", "MATCHED_EXISTING"].includes(r.reconciliationStatus);
  })) return trades;
  const ids = new Set(fills.map(r => r.id));
  return trades.map(row => ids.has((row as any).id) ? {
    ...row, appliedHoldingId: targets[0].id,
    positionLinkBlocked: false, positionLinkSourceMissing: false,
    positionLinkReason: "Reviewed broker evidence for the existing Sealmatic purchase.",
    reconciliationStatus: "MATCHED_EXISTING",
    reconciliationJson: {
      matchedTransactionIds: [manual.id],
      reason: "Reviewed Sealmatic broker fills support the existing 540-share purchase; saved settlement cash is retained.",
    },
  } : row);
}

/**
 * User-reviewed missing-source purchase association (2026-10-02).
 * This is not a name matcher, an exclusion, or permission to repair other
 * missing sources. The immutable ledger keeps its original reference.
 */
export function projectReviewedStockHistoryLinks<T extends LinkedTrade>(
  current: InvestmentPosition[], trades: T[],
): Array<T & LinkedTrade> {
  return projectReviewedSealmaticOverlap(current,
    projectReviewedAgarwalOpeningRetirement(current, projectReviewedStockPurchaseAssociation(current, trades))).map(trade => {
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