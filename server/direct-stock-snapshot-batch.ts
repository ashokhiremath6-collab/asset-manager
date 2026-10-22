import { and, desc, eq, inArray } from "drizzle-orm";
import { equityHoldings, portfolios, snapshots, type EquityHolding, type Snapshot } from "@shared/schema";
import { reviewedInvestecHolding, reviewedInvestecSnapshot } from "./reviewed-investec-nav";
import { reviewedVarunPurchaseCost } from "./reviewed-varun-purchase-cost";
import { reviewedGmrHolding } from "./reviewed-gmr-history";
import { reviewedClosedAstecIrbHolding } from "./reviewed-closed-sg-history";
import { restoreReviewedTriveniAllotments, reviewedTriveniSnapshot } from "./reviewed-triveni-continuity";

/** Raw evidence only: retain empty snapshots, owner slices and HISTORY_ONLY rows. */
export async function loadDirectStockSnapshotBatch(tx: any, tenantId: string, portfolioIds: string[]) {
  const byPortfolio = new Map<string, Array<{ latest: Snapshot; holdings: EquityHolding[] }>>();
  if (!portfolioIds.length) return byPortfolio;
  const rows = await tx.select({ snapshot: snapshots, holding: equityHoldings })
    .from(snapshots)
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .leftJoin(equityHoldings, eq(equityHoldings.snapshotId, snapshots.id))
    .where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "DIRECT_EQUITY"),
      inArray(snapshots.portfolioId, portfolioIds)))
    .orderBy(desc(snapshots.createdAt));
  const bySnapshot = new Map<string, { latest: Snapshot; holdings: EquityHolding[] }>();
  for (const row of rows) {
    if (!row.snapshot.portfolioId) continue;
    let entry = bySnapshot.get(row.snapshot.id);
    if (!entry) {
      entry = { latest: reviewedTriveniSnapshot(reviewedInvestecSnapshot(row.snapshot)), holdings: [] };
      bySnapshot.set(row.snapshot.id, entry);
      const entries = byPortfolio.get(row.snapshot.portfolioId) || [];
      entries.push(entry);
      byPortfolio.set(row.snapshot.portfolioId, entries);
    }
    // Same approved read-time projections and ordering as the original
    // storage getters; batching must not replace reviewed costs or history.
    if (row.holding) entry.holdings.push(reviewedClosedAstecIrbHolding(
      reviewedGmrHolding(reviewedVarunPurchaseCost(reviewedInvestecHolding(row.holding)))));
  }
  // The batched report reader must return the same recovered positions/costs
  // as storage.getHoldingsBySnapshot. Evidence stays inside its owning book.
  for (const entries of byPortfolio.values()) {
    const evidence = entries.flatMap(entry => entry.holdings);
    for (const entry of entries) {
      entry.holdings = restoreReviewedTriveniAllotments(entry.holdings, evidence);
    }
  }
  return byPortfolio;
}
