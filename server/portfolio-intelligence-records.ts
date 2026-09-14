import { storage } from "./storage";
import { withTenantDbContext } from "./tenantContext";
import { matchesIdentitySafeEntityScope } from "../shared/entity-scope";
import { parseSnapshotAsOf } from "./gains-statement";
import { matchIntelligenceName, normalizeIntelligenceName } from "./intelligence-name-match";
import type { GainsPortfolio } from "./historical-gains-valuation";
import type { PeriodSnapshot } from "./period-performance";
import { companies, mutualFundData, securityMaster } from "../shared/schema";
import { eq, or, isNull } from "drizzle-orm";
import { calculateScopedFundPerformance, type FundPerformanceQuery, type ScopedFund } from "./intelligence-mf-performance";
import { calculateScopedStockPerformance, type StockPerformanceQuery, type StockTrade } from "./intelligence-stock-performance";
import { scopedStockRecords, type StockHoldingRecord, type StockIdentityLink } from "./intelligence-stock-records";

export interface IntelligenceRecord {
  name: string;
  assetClass: string;
  currency: string;
  owner: string;
  statementDates: string[];
  /** Only whole-owner PMS statement totals are exposed as valuations here. */
  valuations: Array<{ date: string; value: number }>;
  reportedPerformance: {
    asOfDate: string; returnsPct: Partial<Record<"1M" | "3M" | "1Y" | "3Y" | "5Y" | "sinceInception", number>>;
    basis: string;
  } | null;
  href: string;
}
export interface IntelligenceRecordTools {
  search: (query: { name: string; offset: number; includeHoldings: boolean; holdingOffset?: number }) => Promise<unknown>;
  fundPerformance?: (query: FundPerformanceQuery, today: string) => Promise<Awaited<ReturnType<typeof calculateScopedFundPerformance>>>;
  stockPerformance?: (query: StockPerformanceQuery, today: string) => Promise<Awaited<ReturnType<typeof calculateScopedStockPerformance>>>;
}

/** Whitelisted record fields only: no raw JSON, credentials, PAN, PDF bytes or filenames. */
export async function loadIntelligenceRecords(
  userId: string, tenantId: string, entityIds: string[] | null, includeUnassigned: boolean,
): Promise<IntelligenceRecordTools> {
  const data = await withTenantDbContext(userId, tenantId, async tx => {
    const [entities, portfolios, snapshots] = await Promise.all([
      storage.getEntities(undefined, tenantId, tx), storage.getPortfolios(undefined, tenantId, tx),
      storage.getSnapshotsByTenantId(tenantId, tx),
    ]);
    // Legacy scheme links contain public identifiers only; never project their
    // private notes, valuations or other tenants' non-null rows.
    const schemeLinks = await tx.select({ name: companies.name, schemeCode: mutualFundData.schemeCode })
      .from(mutualFundData).innerJoin(companies, eq(companies.id, mutualFundData.companyId))
      .where(or(eq(mutualFundData.tenantId, tenantId), isNull(mutualFundData.tenantId)));
    const transactions = await storage.getTradeTransactions(tenantId, tx);
    const stockLinks = await tx.select({ id: securityMaster.id, normalizedIsin: securityMaster.normalizedIsin,
      providerTicker: securityMaster.providerTicker, currency: securityMaster.currency })
      .from(securityMaster).where(eq(securityMaster.status, "listed"));
    return { entities, portfolios, snapshots, schemeLinks, transactions, stockLinks };
  });
  return createIntelligenceRecordTools(data, entityIds, includeUnassigned,
    snapshotId => withTenantDbContext(userId, tenantId, tx => storage.getHoldingsBySnapshot(snapshotId, tx)));
}

export function createIntelligenceRecordTools(
   data: { entities: Array<{ id: string; name: string }>; portfolios: GainsPortfolio[];
     snapshots: Array<PeriodSnapshot & Partial<Record<"r1m" | "r3m" | "r1y" | "r3y" | "r5y" | "rSI", number | null>>>;
    schemeLinks?: Array<{ name: string; schemeCode: string | null }>;
    transactions?: StockTrade[]; stockLinks?: StockIdentityLink[] },
  entityIds: string[] | null, includeUnassigned: boolean,
  loadHoldings: (snapshotId: string) => Promise<Array<StockHoldingRecord & { purchaseDate?: string | null }>>,
  calculateFunds = calculateScopedFundPerformance,
  calculateStocks = calculateScopedStockPerformance,
): IntelligenceRecordTools {
  const allowed = new Set(data.entities.map(e => e.id));
  if (entityIds?.some(id => !allowed.has(id))) throw Object.assign(new Error("Invalid entity scope"), { status: 400 });
  const scope = { entityIds: entityIds ? new Set(entityIds) : null, uniqueEntityNames: null, includeUnassigned };
  const matches = (entityId: string | null | undefined) => matchesIdentitySafeEntityScope({ entityId }, scope);
  const entityNames = new Map(data.entities.map(e => [e.id, e.name]));
  const groups = new Map<string, typeof data.portfolios>();
  // An unassigned mixed-owner securities book is discoverable by name, but its
  // holdings must be filtered individually and its whole-book total is never sent.
  const mixed = new Set(["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"]);
  const portfolioScoped = data.portfolios.filter(p => matches(p.entityId) || (!p.entityId && mixed.has(p.type)));
  for (const p of portfolioScoped) {
    const key = JSON.stringify([p.name.trim().toUpperCase(), p.type, p.entityId || "", p.currency || "INR"]);
    groups.set(key, [...(groups.get(key) || []), p]);
  }
  const directory = Array.from(groups.values()).map(ports => {
    const p = ports[0], ids = new Set(ports.map(p => p.id));
    const byDate = new Map<string, typeof data.snapshots[number]>();
    for (const s of data.snapshots) {
      if (!s.portfolioId || !ids.has(s.portfolioId)) continue;
      const date = parseSnapshotAsOf(s.asOfDate);
      if (!date) continue;
      const prior = byDate.get(date);
      if (!prior || new Date(s.createdAt).getTime() > new Date(prior.createdAt).getTime()) byDate.set(date, s);
    }
    const dates = Array.from(byDate.keys()).sort();
    const latest = dates.length ? byDate.get(dates.at(-1)!) : undefined;
    const reportedReturns: NonNullable<IntelligenceRecord["reportedPerformance"]>["returnsPct"] = {};
    // Saved percentages are evidence, not a cash-flow calculation. Never relabel
    // rSI as XIRR or infer annualization/methodology from a column name.
    if (p.type === "PMS" && matches(p.entityId) && latest) {
      for (const [field, label] of [
        ["r1m", "1M"], ["r3m", "3M"], ["r1y", "1Y"], ["r3y", "3Y"], ["r5y", "5Y"], ["rSI", "sinceInception"],
      ] as const) {
        const value = latest[field];
        if (typeof value === "number" && Number.isFinite(value)) reportedReturns[label] = value;
      }
    }
    const routes: Record<string, string> = { PMS: "/pms", MUTUAL_FUND: "/mutual-funds", FOREIGN_STOCKS: "/foreign-stocks" };
    const record: IntelligenceRecord = {
      name: p.name, assetClass: p.type, currency: p.currency || "INR",
      owner: p.entityId ? entityNames.get(p.entityId) || "Selected owner" : "Unassigned / mixed-owner book",
      statementDates: dates,
      valuations: p.type === "PMS" && matches(p.entityId) ? dates.flatMap(date => {
        const s = byDate.get(date)!;
        return s.totalValue != null && Number.isFinite(s.totalValue) ? [{ date, value: s.totalValue }] : [];
      }) : [],
      reportedPerformance: Object.keys(reportedReturns).length ? {
        asOfDate: dates.at(-1)!, returnsPct: reportedReturns,
        basis: "Statement-reported percentages as saved, not independently calculated personal XIRR. Methodology, annualization and fee treatment are not established by these fields. Use for a provisional review, not a combined return or unmatched ranking.",
      } : null,
      href: routes[p.type] ? `${routes[p.type]}/${encodeURIComponent(p.id)}` : "/period-performance",
    };
    return { record, ports, byDate };
  });
  return {
    stockPerformance: async (query, today) => {
      const stocks = await scopedStockRecords(directory.filter(d => d.record.assetClass === "DIRECT_EQUITY").map(item => ({
        name: item.record.name, currency: item.record.currency, entityId: item.ports[0].entityId,
        market: item.ports[0].market, portfolioIds: item.ports.map(p => p.id),
        snapshots: Array.from(item.byDate.entries()).filter(([date]) => date <= today).map(([date, s]) => ({ id: s.id, date })),
      })), data.transactions || [], data.stockLinks || [], loadHoldings, matches,
      id => id ? entityNames.get(id) || "Selected owner" : "Unassigned");
      return calculateStocks(stocks, query, today);
    },
    fundPerformance: async (query, today) => {
      const funds: ScopedFund[] = [];
      for (const item of directory.filter(d => d.record.assetClass === "MUTUAL_FUND")) {
        const date = item.record.statementDates.at(-1);
        const snapshot = date && item.byDate.get(date);
        if (!snapshot) continue;
        for (const h of await loadHoldings(snapshot.id)) {
          if (!matches(h.entityId ?? item.ports[0].entityId)) continue;
          const links = new Set((data.schemeLinks || []).filter(l =>
            normalizeIntelligenceName(l.name) === normalizeIntelligenceName(h.companyName))
            .map(l => l.schemeCode).filter((c): c is string => !!c));
          funds.push({ name: h.companyName, isin: h.isin, purchaseDate: h.purchaseDate,
            statementDate: date!, schemeCode: links.size === 1 ? Array.from(links)[0] : null });
        }
      }
      return calculateFunds(funds, query, today);
    },
    search: async ({ name, offset, includeHoldings, holdingOffset = 0 }) => {
      const candidates = directory.map(d => d.record.name);
      const match = name ? matchIntelligenceName(name, candidates) : null;
      const matchedNames = new Set(match?.names.map(normalizeIntelligenceName));
      const filtered = name ? directory.filter(d => matchedNames.has(normalizeIntelligenceName(d.record.name)) ||
        normalizeIntelligenceName(d.record.assetClass).includes(normalizeIntelligenceName(name))) : directory;
      const page = filtered.slice(offset, offset + 20);
      let holdingsBudget = 100;
      const records = [];
      for (const item of page) {
        // Do not expose dates or owner membership from mixed-owner snapshots.
        const mixedBook = !item.ports[0].entityId && mixed.has(item.record.assetClass) && entityIds !== null;
        const latestDate = item.record.statementDates[item.record.statementDates.length - 1];
        const snap = latestDate ? item.byDate.get(latestDate) : undefined;
        const holdings = snap && (includeHoldings || mixedBook)
          ? await loadHoldings(snap.id) : [];
        const scopedHoldings = holdings.filter(h => matches(h.entityId ?? item.ports[0].entityId));
        if (mixedBook && scopedHoldings.length === 0) continue;
        const count = Math.min(holdingsBudget, Math.max(0, scopedHoldings.length - holdingOffset));
        const details = includeHoldings ? scopedHoldings.slice(holdingOffset, holdingOffset + count).map(h => ({
          name: h.companyName, currency: h.currency || item.record.currency,
          owner: h.entityId ? entityNames.get(h.entityId) || "Selected owner" : item.record.owner,
          purchaseDate: h.purchaseDate || null,
        })) : undefined;
        const ids = new Set(item.ports.map(p => p.id));
        const transactionDates = (data.transactions || []).filter(t => t.portfolioId && ids.has(t.portfolioId) &&
          matches(t.entityId ?? item.ports[0].entityId)).map(t => t.tradeDate).sort();
        holdingsBudget -= details?.length || 0;
        records.push({
          ...item.record, statementDates: mixedBook ? (latestDate ? [latestDate] : []) : item.record.statementDates,
          holdings: details,
          holdingsOffset: includeHoldings ? holdingOffset : undefined,
          holdingsOmitted: includeHoldings ? Math.max(0, scopedHoldings.length - holdingOffset - count) : undefined,
          holdingsNextOffset: includeHoldings && holdingOffset + count < scopedHoldings.length ? holdingOffset + count : null,
          holdingsContinuation: includeHoldings && holdingOffset + count < scopedHoldings.length
            ? { name: item.record.name, offset: 0, includeHoldings: true, holdingOffset: holdingOffset + count } : null,
          transactionHistory: { recordedRows: transactionDates.length, earliest: transactionDates[0] || null,
            latest: transactionDates.at(-1) || null, completeness: "Completeness has not been independently verified for personal XIRR. This does not invalidate saved holdings, statement-reported performance or separate public market returns. This count covers the trade ledger, not all PMS contribution records." },
        });
      }
      return {
        records, matchedSpelling: match?.fuzzy ? match.names : undefined,
        nextOffset: offset + 20 < filtered.length ? offset + 20 : null,
        basis: "Saved portfolio/statement directory, not a current net-worth report. PMS values are statement valuations, not live quotes. Holding names are source-statement names, not corrected balances.",
        limitations: "This directory does not cover separate bank, real-estate, insurance or private-investment registers. PDFs are not read by this tool. Quote reportedPerformance with its date and reported basis; use performance tools for calculated returns. Do not calculate returns from valuation changes or assume no cash flows. Follow nextOffset and holdingsContinuation before describing complete coverage.",
      };
    },
  };
}