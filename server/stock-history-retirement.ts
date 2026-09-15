import { and, eq, or } from "drizzle-orm";
import { equityHoldings, portfolios, tradeTransactions, type TradeTransaction } from "@shared/schema";
import type { DbClient } from "./storage";

/**
 * Called under the transaction-correction and portfolio write locks.
 * Retires mistaken ledger evidence whose original position was removed.
 * Never infer a replacement holding by name or change any holding balance.
 */
export async function retireMissingStockHistory(
  tx: DbClient, tenantId: string, actorUserId: string, row: TradeTransaction, reason: string,
) {
  if (row.tenantId !== tenantId || !row.portfolioId || !row.appliedHoldingId ||
      row.contractNoteImportId || row.switchPairId || row.reversalOfTransactionId ||
      !["BUY", "SELL"].includes(row.action)) {
    throw new Error("History-only correction is limited to non-imported Direct Stock purchases or sales with a recorded original holding.");
  }
  if (reason.trim().length < 10 || reason.trim().length > 500) {
    throw new Error("Describe why this transaction was a mistake (10–500 characters).");
  }
  const [portfolio] = await tx.select().from(portfolios).where(and(
    eq(portfolios.id, row.portfolioId), eq(portfolios.tenantId, tenantId),
  ));
  if (!portfolio || portfolio.type !== "DIRECT_EQUITY") {
    throw new Error("History-only correction is available for Direct Stocks only.");
  }
  const [holding] = await tx.select({ id: equityHoldings.id }).from(equityHoldings)
    .where(eq(equityHoldings.id, row.appliedHoldingId)).limit(1);
  if (holding) {
    throw new Error("The original holding still exists. Use the normal audited transaction correction so its balance stays consistent.");
  }
  const [descendant] = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
    or(eq(tradeTransactions.reversalOfTransactionId, row.id), eq(tradeTransactions.correctionOfTransactionId, row.id)),
  )).limit(1);
  if (descendant) throw new Error("This transaction has already been reversed or corrected. Refresh the history.");
  const [reversal] = await tx.insert(tradeTransactions).values({
    ...row, id: undefined, createdAt: undefined,
    entryMode: "HISTORY_ONLY",
    action: row.action === "BUY" ? "SELL" : "BUY",
    amount: row.amount == null ? null : -row.amount,
    realizedGain: row.realizedGain == null ? null : -row.realizedGain,
    reversalOfTransactionId: row.id, correctionOfTransactionId: null,
    reversalReason: `History-only correction; holdings unchanged: ${reason.trim()}`,
    correctedByUserId: actorUserId, destinationKey: null, rowFingerprint: null,
  }).returning();
  return reversal;
}