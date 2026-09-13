import { storage } from "./storage";
import { withTenantDbContext } from "./tenantContext";
import { matchesIdentitySafeEntityScope } from "../shared/entity-scope";
import { parseSnapshotAsOf } from "./gains-statement";
import { matchIntelligenceName, normalizeIntelligenceName } from "./intelligence-name-match";
import type { GainsPortfolio } from "./historical-gains-valuation";
import type { PeriodSnapshot } from "./period-performance";

export interface IntelligenceRecord {
  name: string;
  assetClass: string;
  currency: string;
  owner: string;
  statementDates: string[];
  /** Only whole-owner PMS statement totals are exposed as valuations here. */
  valuations: Array<{ date: string; value: number }>;
  href: string;
}
export interface IntelligenceRecordTools {
  search: (query: { name: string; offset: number; includeHoldings: boolean }) => Promise<unknown>;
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
    return { entities, portfolios, snapshots };
  });
  return createIntelligenceRecordTools(data, entityIds, includeUnassigned,
    snapshotId => withTenantDbContext(userId, tenantId, tx => storage.getHoldingsBySnapshot(snapshotId, tx)));
}

export function createIntelligenceRecordTools(
  data: { entities: Array<{ id: string; name: string }>; portfolios: GainsPortfolio[]; snapshots: PeriodSnapshot[] },
  entityIds: string[] | null, includeUnassigned: boolean,
  loadHoldings: (snapshotId: string) => Promise<Array<{ companyName: string; currency?: string | null; entityId?: string | null }>>,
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
    const routes: Record<string, string> = { PMS: "/pms", MUTUAL_FUND: "/mutual-funds", FOREIGN_STOCKS: "/foreign-stocks" };
    const record: IntelligenceRecord = {
      name: p.name, assetClass: p.type, currency: p.currency || "INR",
      owner: p.entityId ? entityNames.get(p.entityId) || "Selected owner" : "Unassigned / mixed-owner book",
      statementDates: dates,
      valuations: p.type === "PMS" && matches(p.entityId) ? dates.flatMap(date => {
        const s = byDate.get(date)!;
        return s.totalValue != null && Number.isFinite(s.totalValue) ? [{ date, value: s.totalValue }] : [];
      }) : [],
      href: routes[p.type] ? `${routes[p.type]}/${encodeURIComponent(p.id)}` : "/period-performance",
    };
    return { record, ports, byDate };
  });
  return {
    search: async ({ name, offset, includeHoldings }) => {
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
        const count = Math.min(holdingsBudget, scopedHoldings.length);
        const details = includeHoldings ? scopedHoldings.slice(0, count).map(h => ({
          name: h.companyName, currency: h.currency || item.record.currency,
          owner: h.entityId ? entityNames.get(h.entityId) || "Selected owner" : item.record.owner,
        })) : undefined;
        holdingsBudget -= details?.length || 0;
        records.push({
          ...item.record, statementDates: mixedBook ? (latestDate ? [latestDate] : []) : item.record.statementDates,
          holdings: details, holdingsOmitted: includeHoldings ? Math.max(0, scopedHoldings.length - count) : undefined,
        });
      }
      return {
        records, matchedSpelling: match?.fuzzy ? match.names : undefined,
        nextOffset: offset + 20 < filtered.length ? offset + 20 : null,
        basis: "Saved portfolio/statement directory, not a current net-worth report. PMS values are statement valuations, not live quotes. Holding names are source-statement names, not corrected balances.",
        limitations: "This directory does not cover separate bank, real-estate, insurance or private-investment registers. PDFs are not read by this tool. Ask the performance tool for calculated returns; do not calculate from this directory or assume no cash flows.",
      };
    },
  };
}