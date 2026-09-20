import { assetDateToIso } from "@shared/asset-date";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { createHash } from "node:crypto";

type Position = {
  id: string; portfolioId?: string | null; entityId?: string | null; currency?: string | null;
  companyName?: string | null; quantity?: number | null; purchaseValue?: number | null;
  purchaseDate?: string | null; isin?: string | null; ticker?: string | null;
  securityId?: string | null; positionId?: string | null; accountId?: string | null; rawRowJson?: unknown;
};
const clean = (s?: string | null) => (s || "").trim().toUpperCase();
const identity = (p: Position) => p.isin || (p.rawRowJson as any)?.ISIN;

/** Exact legacy snapshot copies only. Never a name-only or new-entry matcher. */
export function isExactLegacyStockCopy(a: Position, b: Position): boolean {
  if (a.id === b.id || !a.entityId || !a.portfolioId || !a.currency ||
    isRemovedStockHolding(a as any) || isRemovedStockHolding(b as any)) return false;
  if (a.entityId !== b.entityId || a.portfolioId !== b.portfolioId ||
    clean(a.currency) !== clean(b.currency) || clean(a.accountId) !== clean(b.accountId)) return false;
  // Explicit lineage/security belongs to the normal strong-identity resolver.
  if (a.positionId || b.positionId || identity(a) || identity(b) ||
    a.ticker || b.ticker || a.securityId || b.securityId) return false;
  const date = assetDateToIso(a.purchaseDate);
  return !!clean(a.companyName) && clean(a.companyName) === clean(b.companyName) &&
    !!date && date === assetDateToIso(b.purchaseDate) &&
    Number.isFinite(a.quantity) && Number(a.quantity) > 0 && a.quantity === b.quantity &&
    Number.isFinite(a.purchaseValue) && Number(a.purchaseValue) > 0 && a.purchaseValue === b.purchaseValue;
}

/** An unlinked, exact economic purchase can be offered for HUMAN review only. */
export function savedPurchaseLinkCandidates(holdings: any[], activeRows: any[]) {
  const result: any[] = [];
  for (const row of activeRows) {
    if (row.appliedHoldingId || row.positionLinkBlocked || row.contractNoteImportId ||
      row.reversalOfTransactionId || row.switchPairId || row.linkedEventId || row.action !== "BUY" ||
      !row.entityId || !row.portfolioId || !(row.quantity > 0) || !(row.price > 0) || !(row.amount > 0)) continue;
    const candidates = holdings.filter(h => !isRemovedStockHolding(h) &&
      h.portfolioId === row.portfolioId && h.entityId === row.entityId &&
      clean(h.currency) === clean(row.currency) && Number(h.quantity) === Number(row.quantity) &&
      Math.abs(Number(h.purchaseValue) - Number(row.amount)) < 0.01 &&
      !!assetDateToIso(h.purchaseDate) && assetDateToIso(h.purchaseDate) === row.tradeDate &&
      !(row.isin && identity(h) && clean(row.isin) !== clean(identity(h))) &&
      !(row.ticker && h.ticker && clean(row.ticker) !== clean(h.ticker)) &&
      !activeRows.some(other => other.id !== row.id && other.appliedHoldingId === h.id && !other.positionLinkBlocked));
    if (candidates.length !== 1) continue;
    const h = candidates[0];
    const reviewVersion = createHash("sha256").update(JSON.stringify([
      row.id, row.tenantId, row.portfolioId, row.entityId, row.name, row.isin, row.ticker,
      row.currency, row.action, row.tradeDate, row.quantity, row.price, row.amount,
      h.id, h.snapshotId, h.portfolioId, h.entityId, h.companyName, identity(h) || null,
      h.ticker || null, h.securityId || null, h.positionId || null, h.accountId || null,
      h.currency, h.purchaseDate, h.quantity, h.purchaseValue,
    ])).digest("hex");
    result.push({ transaction: row, holding: h, reviewVersion });
  }
  // Two purchases cannot both be adopted into the same current position.
  return result.filter(candidate => result.filter(other => other.holding.id === candidate.holding.id).length === 1);
}