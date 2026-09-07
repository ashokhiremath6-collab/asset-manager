import { sql } from "drizzle-orm";

export function manualAssetWriteLockKey(
  tenantId: string,
  assetClass: string,
  assetId: string,
): string {
  return `manual-asset-record:${tenantId}:${assetClass}:${assetId}`;
}

export async function acquireManualAssetWriteLock(
  tx: any,
  tenantId: string,
  assetClass: string,
  assetId: string,
): Promise<void> {
  const key = manualAssetWriteLockKey(tenantId, assetClass, assetId);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
}