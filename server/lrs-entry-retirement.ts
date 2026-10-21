import { and, eq } from "drizzle-orm";
import { equityHoldings, lrsEntryMetadata, portfolios, snapshots } from "@shared/schema";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import type { TenantDbTx } from "./tenantContext";

/** Soft removal only: never change a holding, statement, or cash-flow record. */
export async function retireLrsEntry(
  tx: TenantDbTx,
  tenantId: string,
  holdingId: string,
) {
  const read = async () => {
    const [row] = await tx.select({
      holding: equityHoldings,
      portfolioId: portfolios.id,
      metadataId: lrsEntryMetadata.id,
      deletedAt: lrsEntryMetadata.deletedAt,
    }).from(equityHoldings)
      .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
      .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
      .leftJoin(lrsEntryMetadata, and(
        eq(lrsEntryMetadata.holdingId, equityHoldings.id),
        eq(lrsEntryMetadata.tenantId, tenantId),
      ))
      .where(and(
        eq(equityHoldings.id, holdingId),
        eq(portfolios.tenantId, tenantId),
        eq(portfolios.type, "FOREIGN_STOCKS"),
      )).limit(1);
    return row;
  };
  const initial = await read();
  if (!initial) return null;
  await acquirePortfolioWriteLock(tx, tenantId, initial.portfolioId);
  const row = await read();
  if (!row) return null;
  // A repeated confirmation is success, not another write or a new receipt.
  if (row.deletedAt) {
    return { id: holdingId, removedAt: row.deletedAt.toISOString(), alreadyRemoved: true };
  }
  const now = new Date();
  const removal = {
    deletedAt: now,
    updatedAt: now,
    deletionSnapshot: {
      holding: row.holding,
      removedAt: now.toISOString(),
      reason: "USER_REMOVED_CURRENT_LRS_ENTRY",
    },
  };
  const saved = row.metadataId
    ? await tx.update(lrsEntryMetadata).set(removal).where(and(
        eq(lrsEntryMetadata.id, row.metadataId),
        eq(lrsEntryMetadata.tenantId, tenantId),
        eq(lrsEntryMetadata.holdingId, holdingId),
      )).returning({ id: lrsEntryMetadata.id })
    : await tx.insert(lrsEntryMetadata).values({
        tenantId, holdingId, isManualEntry: false, ...removal,
      }).returning({ id: lrsEntryMetadata.id });
  if (saved.length !== 1) throw new Error("LRS removal was not saved");
  return { id: holdingId, removedAt: now.toISOString(), alreadyRemoved: false };
}
