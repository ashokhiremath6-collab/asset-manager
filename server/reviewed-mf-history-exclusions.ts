import type { calculateMfHoldingPerformance } from "./mf-holding-performance";

type Transaction = Parameters<typeof calculateMfHoldingPerformance>[0]["transactions"][number]
  & { positionLinkSourceMissing?: boolean };

/**
 * Explicitly reviewed exception: the obsolete, history-only purchase whose
 * original holding is missing. Keep the evidence; do not alter current units,
 * infer another folio, or exempt any other old transaction.
 * A corrected/relinked replacement must be reviewed independently.
 */
export function isReviewedMfHistoryExclusion(row: Transaction): boolean {
  return row.id === "32616a5a-83e7-46f3-9b87-4ddc291f21bd"
    && row.appliedHoldingId === "9e93a91c-b4a2-4408-bc7c-9b23e90f2a5a"
    && row.entryMode === "HISTORY_ONLY"
    && row.positionLinkBlocked === true
    && row.positionLinkSourceMissing === true
    && !row.positionLinkHistorical
    && row.action === "BUY"
    && row.tradeDate === "2026-06-08"
    && Math.fround(Number(row.quantity)) === Math.fround(1.05)
    && Math.fround(Number(row.amount)) === Math.fround(2007.6525)
    && row.currency?.toUpperCase() === "INR"
    && !row.isin && !row.ticker;
}