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
import { projectDemergerDisplayDates } from "./stock-demerger-history-links";
import { historicalHoldingValue, type HistoricalHoldingValue } from "./historical-gains-valuation";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import {
  loadSecurityQuoteResolver, normalizeSecurityIsin, normalizeSecurityTicker, resolveSecurityFromDatabase,
  type SecurityQuoteResolver,
} from "./security-master";
import { resolveApprovedQuoteSymbol } from "./live-quote-symbol";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import type { GainsPortfolio } from "./historical-gains-valuation";
import { isEquityEtfHolding } from "@shared/equity-etf";
import { datedStockFallbackValue } from "./dated-stock-fallback-value";

/** Use the same approved identities as current quotes, without changing ledger identity. */
export function datedStockPriceHolding(security: CompleteHistorySecurity, book: GainsPortfolio,
  resolver: SecurityQuoteResolver, quantity: number, lineageHoldings: any[] = []) {
  const holding = { companyName: security.name, isin: security.workingHistory?.isin,
    ticker: security.workingHistory?.ticker, quantity, currency: security.currency };
  let approved = resolveSecurityFromDatabase(holding, resolver);
  // A closed ledger's abbreviated broker name is not a new security identity.
  // Follow only its exact reviewed source IDs, with owner/book/currency guards.
  if (!approved && !holding.ticker && security.quantityReconciliation?.status === "MATCHED" &&
    !security.workingHistory?.issues.length) {
    const ids = new Set(security.corporateActionHoldingIds || []);
    const candidates = lineageHoldings.filter(h => ids.has(h.id) && h.entityId === security.entityId &&
      h.portfolioId === security.workingHistory?.portfolioId && h.currency === security.currency &&
      (!h.isin || !holding.isin || normalizeSecurityIsin(h.isin) === normalizeSecurityIsin(holding.isin)));
    const matches = candidates.map(h => resolveSecurityFromDatabase(h, resolver));
    if (matches.length && matches.every(m => m?.status === "listed") &&
      new Set(matches.map(m => m!.id)).size === 1 &&
      matches.every(m => !m!.normalizedIsin || !holding.isin ||
        normalizeSecurityIsin(m!.normalizedIsin) === normalizeSecurityIsin(holding.isin))) approved = matches[0];
  }
  // An explicitly unlisted security must not fall through to a similarly named listing.
  if (approved && approved.status !== "listed") return null;
  const ticker = resolveApprovedQuoteSymbol(holding, approved ?? null, book.market, resolver.officialNseSymbols);
  return { ...holding, ticker: ticker || holding.ticker, market: approved?.market || book.market };
}

/**
 * Fill missing current identifiers from the trusted global directory. Older
 * statement identifiers are eligible only through the exact server-owned
 * position lineage and matching owner/book/account/currency scope.
 */
export function normalizeDatedStockCurrentIdentities<T extends Record<string, any>>(
  holdings: T[], resolver: SecurityQuoteResolver, lineageRows: T[] = holdings,
): T[] {
  return holdings.map(holding => {
    let sourceIsin: string | null = null;
    let lineageConflict = false;
    if (!holding.isin && holding.positionId) {
      const priorIsins = new Map<string, string>();
      for (const prior of lineageRows) {
        if (prior.id === holding.id || prior.positionId !== holding.positionId ||
          prior.portfolioId !== holding.portfolioId || (prior.entityId || null) !== (holding.entityId || null) ||
          (prior.accountId || null) !== (holding.accountId || null) ||
          (prior.currency || "INR").toUpperCase() !== (holding.currency || "INR").toUpperCase() ||
          !prior.snapshotDate || !holding.snapshotDate || prior.snapshotDate >= holding.snapshotDate) continue;
        const isin = normalizeSecurityIsin(prior.isin);
        if (isin) priorIsins.set(isin, prior.isin);
      }
      if (priorIsins.size === 1) sourceIsin = Array.from(priorIsins.values())[0];
      else if (priorIsins.size > 1) lineageConflict = true;
    }

    const candidate = sourceIsin ? { ...holding, isin: sourceIsin } : holding;
    const approved = !lineageConflict ? resolveSecurityFromDatabase(candidate, resolver) : undefined;
    const exactIdentityMatches = [
      holding.securityId ? resolver.byId.get(holding.securityId) : undefined,
      candidate.isin ? resolver.byIsin.get(normalizeSecurityIsin(candidate.isin) || "") : undefined,
      candidate.ticker ? resolver.byTicker.get(normalizeSecurityTicker(candidate.ticker) || "") : undefined,
    ].filter(Boolean);
    const ids = new Set(exactIdentityMatches.map(identity => identity!.id));
    const currentIsin = normalizeSecurityIsin(candidate.isin);
    const approvedIsin = normalizeSecurityIsin(approved?.normalizedIsin);
    // A directory record may have an approved ticker but no ISIN yet. Missing
    // directory evidence is not a contradiction of a saved statement ISIN.
    // Different exact matches or two different known ISINs still fail closed.
    const conflict = lineageConflict || (!!approved &&
      (ids.size > 1 || (currentIsin && approvedIsin && currentIsin !== approvedIsin)));
    if (conflict) {
      return { ...holding, __datedStockIdentityIssue:
        "Conflicting security identity evidence; existing identifiers were preserved and no directory identity was applied." } as T;
    }

    // resolveSecurityFromDatabase also supports exact persisted aliases. Do not
    // let a name alias repair a row that already contains an unrecognized ID.
    const hasStoredIdentity = !!(holding.securityId || candidate.isin || holding.ticker);
    const hasExactEvidence = exactIdentityMatches.length > 0;
    const aliasOnly = !hasStoredIdentity && !!approved;
    if (sourceIsin && !resolver.byIsin.has(normalizeSecurityIsin(sourceIsin) || "") && !lineageConflict) {
      return { ...holding, isin: sourceIsin } as T;
    }
    if (!approved || approved.status === "unresolved" || (!hasExactEvidence && !aliasOnly)) {
      return lineageConflict
        ? { ...holding, __datedStockIdentityIssue:
          "Conflicting source identifiers exist in the same saved position lineage; no identity was inferred." } as T
        : holding;
    }
    return {
      ...holding,
      ...(sourceIsin && !holding.isin ? { isin: sourceIsin } : {}),
      ...(!holding.isin && approved.normalizedIsin ? { isin: approved.normalizedIsin } : {}),
      ...(!holding.ticker && approved.providerTicker ? { ticker: approved.providerTicker } : {}),
    } as T;
  });
}

export type DatedStockDisplayHolding = {
  id: string;
  companyName: string;
  entityId: string | null;
  entityName: string | null;
  sector: string | null;
  isin: string | null;
  ticker: string | null;
  portfolioId: string | null;
  portfolioName: string | null;
  accountId: string | null;
  purchaseDate: string | null;
  demergerAllotmentDate?: string;
};

/** Nonfinancial identity metadata only; no period or current financial data is added. */
export function datedStockDisplayHolding(security: CompleteHistorySecurity, current: any[],
  prepared: any[], portfolios: any[]): DatedStockDisplayHolding {
  const holdingId = security.securityKey.startsWith("holding:")
    ? security.securityKey.slice("holding:".length) : null;
  const holding = holdingId ? current.find(row => row.id === holdingId) : undefined;
  const eventIds = new Set((security.workingHistory?.events || []).map(event => event.id));
  const sourceRow = holding ? undefined : prepared.find(row => eventIds.has(row.id));
  const portfolioId = holding?.portfolioId || sourceRow?.portfolioId || security.workingHistory?.portfolioId || null;
  const portfolio = portfolios.find(row => row.id === portfolioId);
  return {
    id: holding?.id || security.securityKey,
    companyName: holding?.companyName || holding?.name || sourceRow?.name || security.name,
    entityId: holding?.entityId ?? sourceRow?.entityId ?? security.entityId,
    entityName: holding?.entityName ?? sourceRow?.entityName ?? security.entityName,
    sector: holding?.sector ?? holding?.rawRowJson?.sector ?? null,
    isin: holding?.isin || security.workingHistory?.isin || sourceRow?.isin || null,
    ticker: holding?.ticker || holding?.symbol || security.workingHistory?.ticker || sourceRow?.ticker || sourceRow?.symbol || null,
    portfolioId,
    portfolioName: holding?.portfolioName || sourceRow?.portfolioName || portfolio?.name || null,
    accountId: holding?.accountId || null,
    purchaseDate: holding?.purchaseDate || null,
    ...(holding?.demergerAllotmentDate ? { demergerAllotmentDate: holding.demergerAllotmentDate } : {}),
  };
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
    const holdings = (rows: any[]) => rows.map(h => ({
      ...h, portfolioId: portfolio.id, entityId: h.entityId || portfolio.entityId || null,
      currency: h.currency || portfolio.currency || "INR", terminalDate: null,
    }));
    return {
      portfolio, latest: selected?.latest, holdings: holdings(selected?.holdings || []),
      lineageHoldings: holdings(snapshotsWithHoldings.flatMap(s => s.holdings)),
    };
  }));
  const lineageHoldings = entries.flatMap(entry => entry.lineageHoldings);
  const normalizedCurrent = normalizeDatedStockCurrentIdentities(
    dedupeCurrentPortfolioEntries(entries).flatMap(e => e.holdings), quoteResolver, lineageHoldings);
  const identityIssues = new Map(normalizedCurrent.map(h => [h.id, (h as any).__datedStockIdentityIssue]));
  const current = markDirectStockIdentityConflicts(normalizedCurrent).map(h => ({
    ...h, workingHistoryIssue: [h.workingHistoryIssue, identityIssues.get(h.id)].filter(Boolean).join(" ") || undefined,
  })).filter(h => !isEquityEtfHolding(h) && matchesEntity(h.entityId, entityNames[h.entityId || ""]));
  const selectedRows = selectDirectStockReportRows(selectEffectiveDirectEquityLedgerRows({
    ledgerRows: selectCurrentLedgerVersions(transactions).filter(t => t.portfolioType === "DIRECT_EQUITY" && t.assetType === "equity" &&
      matchesEntity(t.entityId, t.entityName)), contractNoteImports: notes,
  }), notes, portfolios).filter(row => !isEquityEtfHolding(row));
  const linked = await resolveStockLedgerSnapshotLinks(tx, tenantId, current, selectedRows);
  return { current: projectDemergerDisplayDates(tenantId, current, linked),
    prepared: prepareDirectStockWorkingHistory(current, linked), entityNames, portfolios, quoteResolver, lineageHoldings };
}

export async function datedStocksFromContext(context: Awaited<ReturnType<typeof loadDatedStockContext>>,
  from: string, to: string, today: string, currentValues?: Map<string, HistoricalHoldingValue | null>) {
  const report = buildDirectEquityCompleteHistory({ holdings: context.current, ledgerRows: context.prepared,
    entityNames: context.entityNames, terminalDate: today, includeWorkingHistory: true });
  const books = new Map(context.portfolios.map(p => [p.id, p]));
  const deadline = Date.now() + 25000;
  const result = await buildDatedStockHistory({ from, to, today, securities: report.currencies.flatMap(c => c.securities),
    value: async (security, quantity, date) => {
      const fallback = () => datedStockFallbackValue({
        security, quantity, date, today, current: context.current, currentValues,
      });
      // Today's boundary uses the same dated mark as the current holdings page,
      // not a separate chart request with a different price observation.
      if (date === today && currentValues && security.securityKey.startsWith("holding:")) {
        return currentValues.get(security.securityKey.slice(8)) ?? null;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return fallback();
      const book = books.get(security.workingHistory?.portfolioId || "");
      if (!book) return null;
      const holding = datedStockPriceHolding(security, book, context.quoteResolver, quantity, context.lineageHoldings);
      if (!holding) return fallback();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const historical = await Promise.race([
          historicalHoldingValue(book, holding, date, { nearestPrior: true }),
          new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), remaining); }),
        ]);
        return historical || fallback();
      } catch {
        return fallback();
      } finally { if (timer) clearTimeout(timer); }
    },
  });
  result.investments = result.investments.map(row => {
    const security = report.currencies.flatMap(c => c.securities).find(s =>
      `${s.entityId || "unassigned"}|${s.currency}|${s.securityKey}` === row.key);
    if (!security) return row;
    const displayHolding = datedStockDisplayHolding(
      security, context.current, context.prepared, context.portfolios);
    if (displayHolding.demergerAllotmentDate && displayHolding.demergerAllotmentDate > to)
      delete displayHolding.demergerAllotmentDate;
    return { ...row, displayHolding };
  });
  if (currentValues && to === today) result.warnings.unshift(
    "Today's boundary uses the current holdings page's dated valuation marks, including dated statement values where no eligible market quote exists. Their actual observation dates are preserved; they are not relabelled as today's closing prices.");
  return result;
}