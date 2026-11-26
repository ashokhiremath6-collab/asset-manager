import { and, eq } from "drizzle-orm";
import {
  assetValuationObservations,
  holdingCorrections,
  manualAssetCashFlows,
  privateEquityFunds,
  peFundRecords,
  peFundAttachments,
} from "@shared/schema";
import { acquireManualAssetWriteLock } from "./manual-asset-write-lock";

export type PrivateEquityDeletionResult = "deleted" | "has-history" | "not-found";

export async function deletePrivateEquityFundSafely(
  tx: any,
  tenantId: string,
  id: string,
): Promise<PrivateEquityDeletionResult> {
  await acquireManualAssetWriteLock(tx, tenantId, "PRIVATE_EQUITY", id);
  const [fund] = await tx.select({ id: privateEquityFunds.id }).from(privateEquityFunds).where(and(
    eq(privateEquityFunds.id, id),
    eq(privateEquityFunds.tenantId, tenantId),
  )).limit(1);
  if (!fund) return "not-found";

  const cashFlows = await tx.select({ id: manualAssetCashFlows.id }).from(manualAssetCashFlows).where(and(
    eq(manualAssetCashFlows.tenantId, tenantId),
    eq(manualAssetCashFlows.assetClass, "PRIVATE_EQUITY"),
    eq(manualAssetCashFlows.assetId, id),
  )).limit(1);
  const valuations = await tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(and(
    eq(assetValuationObservations.tenantId, tenantId),
    eq(assetValuationObservations.assetClass, "PRIVATE_EQUITY"),
    eq(assetValuationObservations.assetId, id),
  )).limit(1);
  const corrections = await tx.select({ id: holdingCorrections.id }).from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId),
    eq(holdingCorrections.holdingFamily, "private_equity"),
    eq(holdingCorrections.holdingId, id),
  )).limit(1);
  const accounting = await tx.select({ id: peFundRecords.id }).from(peFundRecords).where(and(
    eq(peFundRecords.tenantId, tenantId), eq(peFundRecords.portfolioId, id),
  )).limit(1);
  const attachments = await tx.select({ id: peFundAttachments.id }).from(peFundAttachments).where(and(
    eq(peFundAttachments.tenantId, tenantId), eq(peFundAttachments.portfolioId, id),
  )).limit(1);
  if (cashFlows.length || valuations.length || corrections.length || accounting.length || attachments.length) return "has-history";

  await tx.delete(privateEquityFunds).where(and(
    eq(privateEquityFunds.id, id),
    eq(privateEquityFunds.tenantId, tenantId),
  ));
  return "deleted";
}