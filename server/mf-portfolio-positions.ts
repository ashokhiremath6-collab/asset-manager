import { assetDateToIso } from "@shared/asset-date";
import type { MfPortfolioPosition } from "@shared/mf-portfolio-xirr";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { selectCurrentLedgerVersions, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";
import { isReviewedMfHistoryExclusion } from "./reviewed-mf-history-exclusions";

type Transaction = Parameters<typeof calculateMfHoldingPerformance>[0]["transactions"][number];
export function buildMfPortfolioPositions(holdings: any[], transactions: Transaction[],
  portfolios: Array<{ id: string; currency?: string | null }>, entities: Array<{ id: string; name: string }>): MfPortfolioPosition[] {
  const positions: MfPortfolioPosition[] = holdings.map(h => ({
    ...h, id: h.id, companyName: h.companyName, entityName: h.entityName || "Unknown",
    currency: h.currency || portfolios.find(p => p.id === h.portfolioId)?.currency || "",
    closed: h.quantity === 0 && h.currentValue === 0 && !(Number(h.purchaseValue) > 0),
    valuationDate: h.performance.asOfDate, flows: h.performance.aggregateFlows,
    ledgerIds: h.performance.ledgerIds, reason: h.performance.unavailableReason,
  }));
  const used = new Set(positions.flatMap(p => p.ledgerIds));
  const portfolioIds = new Set(portfolios.map(p => p.id));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const terminalDate = positions.map(p => p.valuationDate).filter((date): date is string => !!date).sort().at(-1)
    || transactions.map(row => assetDateToIso(row.valueDate || row.tradeDate))
      .filter((date): date is string => !!date && date <= today).sort().at(-1) || null;
  const groups = new Map<string, Transaction[]>();
  // Resolve complete correction/reversal chains BEFORE partitioning used and
  // historical rows. Partitioning first can resurrect a superseded purchase.
  for (const row of selectCurrentLedgerVersions(transactions)) {
    if (!row.portfolioId || !portfolioIds.has(row.portfolioId) || (row.id && used.has(row.id))) continue;
    // Only the specifically reviewed obsolete entry is audit-only for this
    // aggregate. Other unmatched history remains visible as excluded positions.
    if (isReviewedMfHistoryExclusion(row)) continue;
    const rejected = row.positionLinkBlocked && !row.positionLinkHistorical;
    const key = JSON.stringify([row.portfolioId, (row.currency || "").toUpperCase(),
      rejected ? `unlinked:${row.appliedHoldingId || row.id}`
        : row.positionLinkHistorical && row.positionHistoryKey ? `historical:${row.positionHistoryKey}`
        : tradeCashFlowIdentityKey(row)]);
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  for (const [key, rows] of groups) {
    const active = selectCurrentLedgerVersions(rows);
    if (!active.length) continue;
    // Holdings acquired after the report cutoff are not exited investments.
    if (terminalDate && active.every(row => {
      const date = assetDateToIso(row.valueDate || row.tradeDate);
      return date && date > terminalDate;
    })) continue;
    const first = active[0];
    const currency = first.currency || "";
    const rejected = active.some(row => row.positionLinkBlocked && !row.positionLinkHistorical);
    const performance = calculateMfHoldingPerformance({
      holding: { id: `closed:${key}`, companyName: first.name, isin: first.isin, ticker: first.ticker,
        entityId: first.entityId, currency, quantity: 0 },
      // These are genuinely historical candidates, not assignments to a
      // current folio. Full unit reconciliation still has to prove an exit.
      portfolioId: first.portfolioId!, transactions: rejected ? rows : rows.map(row => ({
        ...row, appliedHoldingId: `closed:${key}`, positionLinkBlocked: false,
      })), allowIdentityMatch: true,
      currentValue: 0, valuationDate: terminalDate, statementDate: terminalDate,
    });
    positions.push({
      id: `closed:${key}`, companyName: first.name || first.isin || "Historical investment",
      isin: first.isin, entityId: first.entityId,
      entityName: entities.find(e => e.id === first.entityId)?.name || "Unknown",
      portfolioId: first.portfolioId!, currency, closed: true, valuationDate: terminalDate,
      flows: performance.aggregateFlows, ledgerIds: performance.ledgerIds,
      reason: rejected ? [
        ...new Set(active.filter(row => row.positionLinkBlocked && !row.positionLinkHistorical)
          .map(row => `${row.action || "Transaction"} on ${assetDateToIso(row.valueDate || row.tradeDate) || "an unknown date"}: ${row.positionLinkReason || "The saved position link could not be verified."}`)),
        "Review this history before including it in portfolio XIRR.",
      ].join(" ")
        : performance.aggregateFlows ? null : "Saved history has an unmatched open balance, invalid dates or currency. It cannot be silently excluded from portfolio XIRR.",
    });
  }
  return positions;
}