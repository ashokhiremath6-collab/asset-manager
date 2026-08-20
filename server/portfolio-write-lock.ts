import { desc, eq, sql } from "drizzle-orm";
import { snapshots } from "@shared/schema";

/**
 * Serializes every write that derives or mutates a portfolio snapshot.
 * PostgreSQL transaction-scoped advisory locks release automatically on
 * commit/rollback, including exceptional exits.
 */
export async function acquirePortfolioWriteLock(
  tx: any,
  tenantId: string,
  portfolioId: string,
): Promise<void> {
  const lockKey = `portfolio-write:${tenantId}:${portfolioId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

/**
 * Coordinates reconciliation freshness reads with every MF snapshot insert.
 * The database trigger installed by applyRlsPolicies acquires this same lock
 * before inserting a MUTUAL_FUND snapshot, including legacy writers.
 */
export async function acquireTenantMfSnapshotWriteLock(
  tx: any,
  tenantId: string,
): Promise<void> {
  const lockKey = `mf-snapshot-write:${tenantId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

/**
 * Let PostgreSQL order full-precision timestamps before converting them to JS
 * Date values (which only retain milliseconds).
 */
export async function getLatestPortfolioSnapshot(tx: any, portfolioId: string): Promise<any | null> {
  const [latest] = await tx.select()
    .from(snapshots)
    .where(eq(snapshots.portfolioId, portfolioId))
    .orderBy(desc(snapshots.createdAt), desc(snapshots.id))
    .limit(1);
  return latest || null;
}