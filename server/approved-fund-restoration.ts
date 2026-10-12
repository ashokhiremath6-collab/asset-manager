import { createHash } from "node:crypto";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

/** Exact, individually approved restoration; not a generic missing-position matcher. */
export const approvedFund = Object.freeze({
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  sourcePortfolioId: "61b73d6f-4111-43d6-a972-0502df49e114",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  holdingId: "58688822-b9f8-4af6-bd02-e35c25fc45a2",
  positionId: "5e386673-0378-4a66-8d58-8ede59b4ad08",
  sourceSnapshotId: "53194ba4-86ef-450d-86d7-283603bc0395",
  name: "Aditya Birla Sun Life Digital India Fund - IDCW-Regular Plan",
  isin: "INF209K01CD7",
  accountId: "1020128880",
  quantity: 40400,
  purchaseValue: 881459.94,
  confirmedOn: "2026-10-08",
  historyHash: "d0f6608af2f3b9415eb685d7eb6d386f846d61e3bfcdb8ef19625bb4db56b84e",
});
const fields = ["id", "tenantId", "portfolioId", "entityId", "action", "tradeDate",
  "quantity", "price", "amount", "currency", "appliedHoldingId", "appliedSnapshotId",
  "entryMode", "correctionOfTransactionId", "reversalOfTransactionId", "isin",
  "accountId", "ticker", "contractNoteImportId", "charges", "grossAmount",
  "withholdingTax", "signedCashAmount", "nativeDebit", "nativeCredit"];
const realFields = new Set(["quantity", "price", "amount", "charges", "grossAmount",
  "withholdingTax", "signedCashAmount", "nativeDebit", "nativeCredit"]);

export function approvedFundHistoryHash(rows: any[]): string {
  return createHash("sha256").update(JSON.stringify([...rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(r => fields.map(k => r[k] == null ? null :
      realFields.has(k) ? Math.fround(Number(r[k])) : r[k])))).digest("hex");
}
export function approvedFundHistoryMatches(rows: any[]): boolean {
  return rows.length === 22 && new Set(rows.map(r => r.id)).size === 22 &&
    approvedFundHistoryHash(rows) === approvedFund.historyHash;
}
export function approvedFundHistorySummary(rows: any[]) {
  if (!approvedFundHistoryMatches(rows)) throw new Error("The reviewed history changed; no repair was applied.");
  const active = selectCurrentLedgerVersions(rows as any[]) as any[];
  const units = active.reduce((sum, r) => sum + Number(r.quantity), 0);
  const invested = active.reduce((sum, r) => sum + Number(r.amount), 0);
  return { purchases: active.length, recordedUnits: units, recordedInvested: invested,
    unitDifference: units - approvedFund.quantity,
    investedDifference: approvedFund.purchaseValue - invested,
    verifiedXirr: false };
}

export function isApprovedFundRestoration(h: any): boolean {
  const receipt = h.rawRowJson?.approvedFundRestoration;
  return h.id === approvedFund.holdingId && h.positionId === approvedFund.positionId &&
    h.entityId === approvedFund.entityId && h.currency === "INR" &&
    h.isin === approvedFund.isin && h.accountId === approvedFund.accountId &&
    receipt?.historyHash === approvedFund.historyHash &&
    receipt?.sourcePortfolioId === approvedFund.sourcePortfolioId &&
    receipt?.confirmedOn === approvedFund.confirmedOn;
}

/** User-approved exception for this unchanged Digital India history only. */
export function approvedFundUnitDifferenceAllowance(h: any, trades: any[]): number | null {
  if (!isApprovedFundRestoration(h) || h.quantity !== approvedFund.quantity || !h.portfolioId) return null;
  const reviewed = trades.filter(t => t.appliedHoldingId === approvedFund.holdingId);
  if (reviewed.some(t => t.tenantId !== approvedFund.tenantId ||
    t.entityId !== approvedFund.entityId || t.currency !== "INR" ||
    ![approvedFund.sourcePortfolioId, h.portfolioId].includes(t.portfolioId))) return null;
  // The existing read-time restoration changes only the portfolio association.
  const source = reviewed.map(t => ({ ...t, portfolioId: approvedFund.sourcePortfolioId }));
  if (!approvedFundHistoryMatches(source)) return null;
  const difference = approvedFundHistorySummary(source).unitDifference;
  return Math.abs(difference) + 1e-8;
}

/** Reconnect only this approved source. Stored book, dates, amounts and audit IDs stay intact. */
export function projectApprovedFundRestorationLinks<T extends {
  id?: string; tenantId?: string | null; portfolioId?: string | null;
  appliedHoldingId?: string | null;
}>(current: any[], trades: T[]): T[] {
  const candidates = current.filter(h => h.isin === approvedFund.isin &&
    h.accountId === approvedFund.accountId && h.entityId === approvedFund.entityId);
  const target = candidates.length === 1 && candidates[0];
  if (!target || !target.portfolioId || !isApprovedFundRestoration(target)) return trades;
  const reviewed = trades.filter(t => t.tenantId === approvedFund.tenantId &&
    t.portfolioId === approvedFund.sourcePortfolioId && t.appliedHoldingId === approvedFund.holdingId);
  if (!approvedFundHistoryMatches(reviewed)) return trades;
  const ids = new Set(reviewed.map(t => t.id));
  return trades.map(t => ids.has(t.id) ? { ...t, portfolioId: target.portfolioId } : t);
}
