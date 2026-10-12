import type { InsertTradeTransaction } from "@shared/schema";

export const balancedRepair = Object.freeze({
  id: "hdfc-balanced-advantage-reviewed-screenshots-2026-10-12",
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "428bb4b2-6b7a-452f-96a8-8c97e8408888",
  portfolioId: "263a2df0-ccc7-42ab-9f4d-1cf3228da0c8",
  snapshotId: "ff7b0bb7-33fe-4f1b-b534-9fe573ece8b7",
  holdingId: "c63283db-fc06-40e1-992d-53b6594730ab",
  isin: "INF179K01WA6", accountId: "42021379",
  historyHash: "4ce9cc712d0cf5173150f588e4107ebe",
  quantity: 64360.13, purchaseValue: 35746889.39,
});

export const rejectedBalancedSales = [
  ["926de608-6ae8-4a55-b410-70c1f290a469", "2026-07-15", 444.2, 250000],
  ["4d3903fb-c92e-4c50-9165-09f78d26cea0", "2026-08-17", 439.877, 250000],
  ["dd0c10db-5ed5-4fbf-93ab-790d09a7e9e7", "2026-09-15", 190.99, 105985.35],
  ["eb51f6d6-6127-4ffd-90f6-64c7c536584a", "2026-09-15", 262.142, 144014.66],
] as const;

/** Called only after the complete production evidence fingerprint passes. */
export function balancedRepairPlan(rows: any[], userId: string) {
  const f = balancedRepair;
  if (rows.length !== 46 || new Set(rows.map(r => r.id)).size !== 46 ||
      rows.some(r => r.tenantId !== f.tenantId || r.entityId !== f.entityId ||
        r.portfolioId !== f.portfolioId || r.appliedHoldingId !== f.holdingId ||
        r.isin !== f.isin || r.currency !== "INR" ||
        r.reversalOfTransactionId || r.correctionOfTransactionId))
    throw new Error("The reviewed fund history changed. Nothing was changed.");
  const rejected = rejectedBalancedSales.map(([id, date, units, amount]) => {
    const r = rows.find(row => row.id === id);
    if (!r || r.action !== "SELL" || r.tradeDate !== date ||
        Math.fround(r.quantity) !== Math.fround(units) ||
        Math.fround(r.amount) !== Math.fround(amount))
      throw new Error("An approved rejected redemption changed. Nothing was changed.");
    return r;
  });
  const kept = rows.filter(r => !rejected.includes(r));
  const purchases = kept.filter(r => r.action === "BUY");
  if (purchases.length !== 15 || kept.filter(r => r.action === "SWITCH_IN").length !== 25 ||
      kept.filter(r => r.action === "SELL" && r.tradeDate === "2026-06-15").length !== 2 ||
      kept.some(r => r.tradeDate < "2026-04-20" || r.tradeDate > "2026-06-16"))
    throw new Error("The supplied history no longer matches the saved entries. Nothing was changed.");
  const units = kept.reduce((sum, r) => sum + (r.action === "SELL" ? -1 : 1) * r.quantity, 0);
  // Screenshots display two decimals; retain the more precise original ledger.
  if (Math.abs(units - f.quantity) > 0.02)
    throw new Error("The reviewed remaining units do not reconcile. Nothing was changed.");
  const reversals: InsertTradeTransaction[] = [...rejected, ...purchases].map(old => ({
    ...old, id: undefined, createdAt: undefined,
    action: old.action === "SELL" ? "BUY" : "SELL",
    amount: old.amount == null ? null : -Number(old.amount),
    entryMode: "HISTORY_ONLY", reversalOfTransactionId: old.id,
    correctionOfTransactionId: null, correctedByUserId: userId,
    reversalReason: "Approved HDFC screenshot correction: rejected later redemption or corrected switch classification.",
    switchPairId: null, switchLinkState: "NOT_APPLICABLE",
    sourceReference: f.id, rowFingerprint: null, destinationKey: null,
  }));
  const replacements: InsertTradeTransaction[] = purchases.map(old => ({
    ...old, id: undefined, createdAt: undefined,
    action: "SWITCH_IN", entryMode: "HISTORY_ONLY",
    reversalOfTransactionId: null, reversalReason: null,
    correctionOfTransactionId: old.id, correctedByUserId: userId,
    switchPairId: null, switchLinkState: "UNLINKED",
    sourceReference: f.id, rowFingerprint: null, destinationKey: null,
    // Preserve full units, actual net allocation and raw evidence; do not invent fees.
    evidenceJson: { originalEvidence: old.evidenceJson ?? null,
      approvedScreenshotClassification: "Switch In", reportedGrossAmount: 900000,
      repairId: f.id },
  }));
  return { reversals, replacements, ledgerUnits: units };
}
