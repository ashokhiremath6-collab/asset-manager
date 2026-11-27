import type { PmsCashFlow, TradeTransaction } from "@shared/schema";
import { activeInvitRows, roundMoney, type InvitAuditRow } from "@shared/invit";

/** Read-time projection only: never create a second investment cash ledger. */
export function invitTradeCashFlows(
  portfolio: { id: string; tenantId: string | null; entityId: string | null },
  transactions: TradeTransaction[], setups: InvitAuditRow[],
): PmsCashFlow[] {
  const reversed = new Set(transactions.map(t => t.reversalOfTransactionId).filter(Boolean));
  const setupByOwner = new Map(activeInvitRows(setups).filter(r => r.kind === "SETUP").map(r =>
    [String((r as any).entityId), r.data]));
  const result: PmsCashFlow[] = [];
  for (const t of transactions) {
    const setup = setupByOwner.get(String(t.entityId));
    if (t.assetType !== "invit" || t.reversalOfTransactionId || reversed.has(t.id) || t.needsReview ||
      t.reconciliationStatus === "MATCHED_EXISTING" || !["BUY", "SELL"].includes(t.action) || t.amount == null ||
      (setup?.openingDate && t.tradeDate <= setup.openingDate)) continue;
    const amount = roundMoney(t.amount + (t.action === "BUY" ? 1 : -1) * (t.charges || 0));
    if (amount <= 0) continue;
    result.push({
      id: `invit_trade:${t.id}`, tenantId: portfolio.tenantId, entityId: t.entityId,
      portfolioId: portfolio.id, date: t.tradeDate, amount,
      type: t.action === "BUY" ? "INVESTMENT" : "WITHDRAWAL",
      currency: "INR", grossAmount: null, withholdingTax: null, taxJurisdiction: "India",
      financialYear: null, description: `InvIT ${t.action}: ${t.sourceReference || t.id}`,
      sourceType: "IMPORT", entryKind: "ORIGINAL", supersedesId: null, actorUserId: null,
      evidenceReference: t.sourceReference, evidenceMetadata: { projectedFrom: "INVIT_TRADE", transactionId: t.id },
      evidenceIdentity: `invit_trade:${t.id}`, fundGroupKey: null, createdAt: t.createdAt,
    });
  }
  return result;
}
