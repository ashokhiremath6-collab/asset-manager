import { and, desc, eq, inArray } from "drizzle-orm";
import { equityHoldings, portfolios, snapshots } from "@shared/schema";

/** One round trip, preserving the previous latest-upload ordering and tenant scope. */
export function currentIdentityHoldingsQuery(tx: any, tenantId: string) {
  const latest = tx.selectDistinctOn([snapshots.portfolioId], { id: snapshots.id })
    .from(snapshots)
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .where(and(
      eq(portfolios.tenantId, tenantId),
      inArray(portfolios.type, ["MUTUAL_FUND", "EQUITY_MF", "ALTERNATIVES"]),
    ))
    .orderBy(snapshots.portfolioId, desc(snapshots.createdAt), desc(snapshots.id))
    .as("current_identity_snapshots");
  return tx.select({ holding: equityHoldings }).from(equityHoldings)
    .innerJoin(latest, eq(equityHoldings.snapshotId, latest.id));
}