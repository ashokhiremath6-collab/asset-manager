import { assetDateToIso } from "@shared/asset-date";
import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { projectReviewedClosedCholaHistory } from "./reviewed-closed-chola-history";
import { projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";
import { jyotiReview, projectReviewedJyotiHistory } from "./reviewed-jyoti-history";

/**
 * A missing snapshot is not a missing cash-flow ledger. A complete manual cycle
 * can stand on its own immutable holding reference, but must never be matched
 * to today's position by name or security identifier. Call only AFTER resolving
 * the complete correction/reversal chain.
 */
export function projectClosedStockLedgerHistory(rows: DirectEquityLedgerRow[]): DirectEquityLedgerRow[] {
  const key = (row: DirectEquityLedgerRow) => JSON.stringify([
    row.portfolioId, row.entityId, (row.currency || "INR").toUpperCase(), row.appliedHoldingId,
  ]);
  const groups = new Map<string, DirectEquityLedgerRow[]>();
  for (const row of rows) {
    if (!row.appliedHoldingId) continue;
    const id = key(row);
    groups.set(id, [...(groups.get(id) || []), row]);
  }
  const closed = new Set<string>();
  for (const [id, group] of groups) {
    // Missing-source ledgers and independently verified original-source ledgers
    // can prove a separate closed cycle. Ambiguous, removed and foreign sources
    // never receive the verified-source flag from the position resolver.
    if (!group.every(row => (row.positionLinkSourceMissing || row.positionLinkSourceVerified) && row.positionLinkBlocked
      && !row.contractNoteImportId && row.entityId && row.portfolioId
      && ["BUY", "SELL", "DIVIDEND", "INTEREST", "FEE"].includes(row.action)
      && row.tradeDate && assetDateToIso(row.tradeDate) === row.tradeDate
      && Number.isFinite(Number(row.amount)) && Number(row.amount) > 0)) continue;
    const trades = group.filter(row => row.action === "BUY" || row.action === "SELL");
    if (!trades.some(row => row.action === "BUY") || !trades.some(row => row.action === "SELL")
      || trades.some(row => !Number.isFinite(Number(row.quantity)) || !(Number(row.quantity) > 0))) continue;
    const balance = trades.reduce((sum, row) => sum + Number(row.quantity) * (row.action === "BUY" ? 1 : -1), 0);
    if (Math.abs(balance) > 1e-6) continue;
    // Conflicting identifiers cannot be made consistent by an old holding ID.
    if (new Set(group.map(row => row.isin?.trim().toUpperCase()).filter(Boolean)).size > 1) continue;
    closed.add(id);
  }
  return projectReviewedJyotiHistory(projectReviewedClosedSgHistory(projectReviewedClosedCholaHistory(rows.map(row => closed.has(key(row)) ? {
    ...row,
    positionLinkHistorical: true,
    positionHistoryKey: `closed-ledger:${key(row)}`,
    positionLinkReason: "Closed manual history retained separately from current holdings.",
  } : row))), jyotiReview.tenantId);
}