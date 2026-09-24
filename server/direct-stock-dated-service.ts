import { eq } from "drizzle-orm";
import { contractNoteImports } from "@shared/schema";
import { storage } from "./storage";
import { overlayHoldingRows } from "./holding-corrections";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import { dedupeCurrentPortfolioEntries } from "./current-value-aggregation";
import { selectEffectiveDirectEquityLedgerRows, buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { markDirectStockIdentityConflicts, prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { selectDirectStockReportRows } from "./direct-stock-report-scope";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { historicalHoldingValue, type HistoricalHoldingValue } from "./historical-gains-valuation";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { loadSecurityQuoteResolver, resolveSecurityFromDatabase, type SecurityQuoteResolver } from "./security-master";
import { resolveApprovedQuoteSymbol } from "./live-quote-symbol";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import type { GainsPortfolio } from "./historical-gains-valuation";

/** Use the same approved identities as current quotes, without changing ledger identity. */
export function datedStockPriceHolding(security: CompleteHistorySecurity, book: GainsPortfolio,
  resolver: SecurityQuoteResolver, quantity: number) {
  const holding = { companyName: security.name, isin: security.workingHistory?.isin,
    ticker: security.workingHistory?.ticker, quantity, currency: security.currency };
  const approved = resolveSecurityFromDatabase(holding, resolver);
  // An explicitly unlisted security must not fall through to a similarly named listing.
  if (approved && approved.status !== "listed") return null;
  const ticker = resolveApprovedQuoteSymbol(holding, approved ?? null, book.market, resolver.officialNseSymbols);
  return { ...holding, ticker: ticker || holding.ticker, market: approved?.market || book.market };
}

/** Tenant-scoped read only. Originals, fills, corrections and holdings are never rewritten. */
export async function loadDatedStockContext(tx: any, tenantId: string,
  matchesEntity: (id?: string | null, name?: string | null) => boolean) {
  const [transactions, portfolios, entities, notes, quoteResolver] = await Promise.all([
    storage.getTradeTransactions(tenantId, tx), storage.getPortfolios(undefined, tenantId, tx),
    storage.getEntities(undefined, tenantId, tx),
    tx.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId)),
    loadSecurityQuoteResolver(tx),
  ]);
  const entityNames = Object.fromEntries(entities.map(e => [e.id, e.name]));
  const entries = await Promise.all(portfolios.filter(p => p.type === "DIRECT_EQUITY").map(async portfolio => {
    const snapshots = await storage.getSnapshotsByPortfolio(portfolio.id, tx);
    const snapshotsWithHoldings = await Promise.all(snapshots.map(async latest => ({
      latest, holdings: (await storage.getHoldingsBySnapshot(latest.id, tx)).map(h => ({ ...h, snapshotDate: latest.asOfDate })),
    })));
    const corrected = await overlayHoldingRows(tx, tenantId, "equity_holding", snapshotsWithHoldings.flatMap(s => s.holdings));
    const byId = new Map(corrected.map(h => [h.id, h]));
    const selected = selectDashboardSnapshotForScope(portfolio, snapshotsWithHoldings.map(s => ({
      ...s, holdings: s.holdings.map(h => byId.get(h.id) || h),
    })), null, false);
    return { portfolio, latest: selected?.latest, holdings: (selected?.holdings || []).map(h => ({
      ...h, portfolioId: portfolio.id, entityId: h.entityId || portfolio.entityId || null,
      currency: h.currency || portfolio.currency || "INR", terminalDate: null,
    })) };
  }));
  const current = markDirectStockIdentityConflicts(dedupeCurrentPortfolioEntries(entries).flatMap(e => e.holdings))
    .filter(h => matchesEntity(h.entityId, entityNames[h.entityId || ""]));
  const selectedRows = selectDirectStockReportRows(selectEffectiveDirectEquityLedgerRows({
    ledgerRows: selectCurrentLedgerVersions(transactions).filter(t => t.portfolioType === "DIRECT_EQUITY" && t.assetType === "equity" &&
      matchesEntity(t.entityId, t.entityName)), contractNoteImports: notes,
  }), notes, portfolios);
  const linked = await resolveStockLedgerSnapshotLinks(tx, tenantId, current, selectedRows);
  return { current, prepared: prepareDirectStockWorkingHistory(current, linked), entityNames, portfolios, quoteResolver };
}

export async function datedStocksFromContext(context: Awaited<ReturnType<typeof loadDatedStockContext>>,
  from: string, to: string, today: string, currentValues?: Map<string, HistoricalHoldingValue | null>) {
  const report = buildDirectEquityCompleteHistory({ holdings: context.current, ledgerRows: context.prepared,
    entityNames: context.entityNames, terminalDate: today, includeWorkingHistory: true });
  const books = new Map(context.portfolios.map(p => [p.id, p]));
  const deadline = Date.now() + 25000;
  const result = await buildDatedStockHistory({ from, to, today, securities: report.currencies.flatMap(c => c.securities),
    value: async (security, quantity, date) => {
      // Today's boundary uses the same dated mark as the current holdings page,
      // not a separate chart request with a different price observation.
      if (date === today && currentValues && security.securityKey.startsWith("holding:")) {
        return currentValues.get(security.securityKey.slice(8)) ?? null;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      const book = books.get(security.workingHistory?.portfolioId || "");
      if (!book) return null;
      const holding = datedStockPriceHolding(security, book, context.quoteResolver, quantity);
      if (!holding) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          historicalHoldingValue(book, holding, date, { nearestPrior: true }),
          new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), remaining); }),
        ]);
      } finally { if (timer) clearTimeout(timer); }
    },
  });
  if (currentValues && to === today) result.warnings.unshift(
    "Today's boundary uses the current holdings page's dated valuation marks, including dated statement values where no eligible market quote exists. Their actual observation dates are preserved; they are not relabelled as today's closing prices.");
  return result;
}