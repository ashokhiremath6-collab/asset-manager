import { reviewedInvestecHolding } from "./reviewed-investec-nav";
import { reviewedVarunPurchaseCost } from "./reviewed-varun-purchase-cost";
import { reviewedGmrHolding } from "./reviewed-gmr-history";
import { reviewedClosedAstecIrbHolding } from "./reviewed-closed-sg-history";

/**
 * Current-position evidence already approved by the user. Keep every reader
 * on the same projection; never mutate a source snapshot or replay a trade.
 * This is not a name-based classification or a new financial correction.
 */
export function projectReviewedCurrentHolding<T extends {
  id: string; snapshotId: string; currentValue: number | null;
  quantity: number | null; purchaseValue: number | null;
}>(row: T): T {
  return reviewedClosedAstecIrbHolding(
    reviewedGmrHolding(reviewedVarunPurchaseCost(reviewedInvestecHolding(row))),
  );
}
