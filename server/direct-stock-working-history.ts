import { assetDateToIso } from "@shared/asset-date";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { selectCurrentLedgerVersions, holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";
import type { DirectEquityHoldingRow, DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { explicitInvestmentLinkIssue, matchesInvestmentHistoryRow } from "./investment-history-association";
import { projectClosedStockLedgerHistory } from "./closed-stock-ledger-history";
import { projectReviewedClosedStockPurchases } from "./reviewed-closed-stock-purchase";
import { projectReviewedEstimatedClosedStockPurchases } from "./reviewed-estimated-closed-stock-purchase";
import { sharesVerifiedListedIdentity } from "./live-quote-symbol";

type Holding = DirectEquityHoldingRow & { portfolioId?: string | null; purchaseDate?: string | null; rawRowJson?: any };

export function markDirectStockIdentityConflicts<T extends Holding>(holdings: T[]): Array<T & { workingHistoryKey: string; workingHistoryIssue?: string }> {
  const clean = (v?: string | null) => (v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return holdings.map(h => {
    const peers = holdings.filter(other => !isRemovedStockHolding(other as any) && other.id !== h.id && other.portfolioId === h.portfolioId &&
      (other.entityId || null) === (h.entityId || null) && other.currency === h.currency &&
      !!h.isin && clean(other.isin) === clean(h.isin));
    const collision = peers.some(other => clean(other.companyName) !== clean(h.companyName) &&
      !sharesVerifiedListedIdentity(h, other));
    const shadow = !h.entityId && holdings.some(other => !isRemovedStockHolding(other as any) && !!other.entityId &&
      other.portfolioId === h.portfolioId && other.currency === h.currency &&
      clean(other.companyName) === clean(h.companyName) && Number(other.quantity) === Number(h.quantity));
    return { ...h, workingHistoryKey: h.id, workingHistoryIssue: collision
      ? "Conflicting security identity: different current positions share this owner's ISIN. No identities have been merged."
      : shadow ? "Legacy unassigned record overlaps an assigned position. Supersession evidence is required; this is not a request to assign the owned shares again."
      : undefined };
  });
}

/**
 * Read-time adapters for already-saved working records, not an import matcher.
 * Explicit links win. Identifier-less manual records use the same unique,
 * owner/book/currency-scoped legacy identity as the existing position page.
 * Contract-note matching is never relaxed to a company name.
 */
export function prepareDirectStockWorkingHistory(
  holdings: Holding[], rows: DirectEquityLedgerRow[], allowIdentityMatch = true,
) {
  const scope = (owner?: string | null, book?: string | null, currency?: string | null) =>
    JSON.stringify([owner || null, book || null, (currency || "INR").toUpperCase()]);
  const byId = new Map(holdings.map(h => [h.id, h]));
  const byIdentity = new Map<string, Holding[]>();
  for (const h of holdings) {
    const key = scope(h.entityId, h.portfolioId, h.currency) + holdingCashFlowIdentityKey(h);
    byIdentity.set(key, [...(byIdentity.get(key) || []), h]);
  }
  const active = projectClosedStockLedgerHistory(selectCurrentLedgerVersions(
    projectReviewedEstimatedClosedStockPurchases(holdings, projectReviewedClosedStockPurchases(holdings, rows))));
  const matched = new Set<string>();
  const prepared = active.map(row => {
    if (row.positionLinkBlocked) return row;
    const direct = row.appliedHoldingId ? byId.get(row.appliedHoldingId) : undefined;
    const rowScope = scope(row.entityId, row.portfolioId, row.currency);
    let holding = direct && matchesInvestmentHistoryRow(row, direct, direct.portfolioId || "", false) ? direct : undefined;
    if (!holding && allowIdentityMatch && (!row.contractNoteImportId || row.isin || row.ticker)) {
      const candidates = (byIdentity.get(rowScope + tradeCashFlowIdentityKey(row)) || [])
        .filter(h => matchesInvestmentHistoryRow(row, h, h.portfolioId || "", true));
      if (candidates.length === 1) holding = candidates[0];
    }
    if (!holding) return row;
    // A reconciled import linked to existing history is evidence, not another flow.
    if (row.reconciliationStatus === "MATCHED_EXISTING") return row;
    matched.add(holding.id);
    // Later distributions wait for a newer valuation, just as on the position page.
    if (holding.terminalDate && row.tradeDate && row.tradeDate > holding.terminalDate &&
      ["DIVIDEND", "INTEREST", "FEE"].includes(row.action)) return null;
    return { ...row, appliedHoldingId: holding.id };
  }).filter((row): row is DirectEquityLedgerRow => row !== null);
  for (const h of holdings) {
    if (matched.has(h.id) || h.workingHistoryIssue || h.rawRowJson?.mergerEventId
      || active.some(row => explicitInvestmentLinkIssue(row, h, h.portfolioId || ""))) continue;
    const date = assetDateToIso(h.purchaseDate);
    if (!date || !(Number(h.purchaseValue) > 0) || !(Number(h.quantity) > 0)) continue;
    prepared.push({
      id: `saved-purchase:${h.id}`, appliedHoldingId: h.id, portfolioId: h.portfolioId,
      entityId: h.entityId, currency: h.currency, name: h.companyName || h.name,
      action: "BUY", tradeDate: date, quantity: Number(h.quantity), amount: Number(h.purchaseValue),
    });
  }
  return prepared;
}