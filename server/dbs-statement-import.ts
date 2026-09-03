import type { WealthHolding } from "./wealth-register-parser";

/**
 * Converts a DBS statement row once for LRS persistence while retaining every
 * native monetary value needed to audit or re-display the statement.
 */
export function convertDbsHoldingToInr(
  holding: WealthHolding,
  classification: string | undefined,
  fxRateToInr: number,
): WealthHolding {
  if (!Number.isFinite(fxRateToInr) || fxRateToInr <= 0) {
    throw new Error(`Invalid INR exchange rate for ${holding.currency || "statement currency"}`);
  }
  const convert = (value: number | null) => value == null ? null : value * fxRateToInr;
  const nativeCurrency = (holding.currency || "INR").toUpperCase();
  return {
    ...holding,
    avgCost: convert(holding.avgCost),
    purchaseValue: convert(holding.purchaseValue),
    marketPrice: convert(holding.marketPrice),
    currentValue: convert(holding.currentValue),
    gainValue: convert(holding.gainValue),
    rawRowJson: {
      ...(holding.rawRowJson || {}),
      statementClassification: classification,
      sourceKind: "dbs-investment-statement",
      nativeCurrency,
      nativeAvgCost: holding.avgCost,
      nativePurchaseValue: holding.purchaseValue,
      nativeMarketPrice: holding.marketPrice,
      nativeCurrentValue: holding.currentValue,
      nativeGainValue: holding.gainValue,
      fxRateToInr,
      securityCode: holding.securityCode || null,
      ISIN: holding.isin || null,
      issuer: holding.issuer || null,
      couponRate: holding.couponRate || null,
      maturityDate: holding.maturityDate || null,
      creditRating: holding.creditRating || null,
    },
  };
}

/** Stable, tenant-scoped identity used by the transaction advisory lock. */
export function dbsStatementImportLockIdentity(
  tenantId: string,
  entityId: string,
  groupKey: string,
  fileHash: string,
): string {
  return `dbs-statement-import:${tenantId}:${entityId}:${groupKey}:${fileHash}`;
}