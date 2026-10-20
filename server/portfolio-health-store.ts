import { db } from "./db";
import { companies, securityMaster } from "@shared/schema";
import { getCachedMfHoldingsForSchemeCode } from "./mf-data";
import { buildPortfolioHealth, type HealthAccount, type HealthPosition } from "@shared/portfolio-health";
import type { InsightValuationBasis } from "@shared/ai-insight-valuation";

// This is an internal projection of the already filtered/corrected Dashboard accounts,
// never a second query of tenant financial positions.
export type HealthAccountEvidence = {
  id: string; name: string; assetClass: string; valueInr: number;
  date: string | null; valuationSource?: string | null; positions: Record<string, any>[];
};
type ReferenceSecurity = {
  id: string; normalizedIsin: string | null; providerTicker: string | null; market: string | null;
};
type ReferenceCompany = { ticker: string | null; market: string | null; sector: string | null };

export function healthDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  // Explicit month names only; never interpret an ambiguous 01/02 source date.
  if (!/^\d{1,2}[- ](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[- ,]+\d{4}$/i.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toISOString().slice(0, 10) : null;
}
const isinKey = (value: unknown) => typeof value === "string" && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value.trim().toUpperCase())
  ? `isin:${value.trim().toUpperCase()}` : null;
const tickerKey = (ticker: unknown, market: unknown) => {
  if (typeof ticker !== "string" || !ticker.trim()) return null;
  const text = ticker.trim().toUpperCase();
  if (/\.[A-Z]{1,4}$/.test(text)) return `ticker:${text}`;
  return typeof market === "string" && market.trim() ? `ticker:${market.trim().toUpperCase()}:${text}` : null;
};

/** Exact identifiers only. Ambiguous reference aliases fail closed. */
export function adaptHealthAccounts(evidence: HealthAccountEvidence[], securities: ReferenceSecurity[], companyRows: ReferenceCompany[]): HealthAccount[] {
  const identities = new Map<string, string | null>();
  const sectorByTicker = new Map<string, string | null>();
  const put = (map: Map<string, string | null>, key: string | null, value: string) => {
    if (!key) return;
    if (map.has(key) && map.get(key) !== value) map.set(key, null);
    else if (!map.has(key)) map.set(key, value);
  };
  for (const security of securities) {
    const isin = isinKey(security.normalizedIsin);
    const ticker = tickerKey(security.providerTicker, security.market);
    const key = isin || ticker;
    if (!key) continue;
    put(identities, `security:${security.id}`, key);
    put(identities, isin, key); put(identities, ticker, key);
  }
  for (const company of companyRows) {
    if (company.sector?.trim()) put(sectorByTicker, tickerKey(company.ticker, company.market), company.sector.trim());
  }
  const sectorByIdentity = new Map<string, string | null>();
  for (const [ticker, sector] of sectorByTicker) {
    if (sector) put(sectorByIdentity, identities.get(ticker) || ticker, sector);
  }
  const resolve = (row: Record<string, any>) => {
    const isin = isinKey(row.isin);
    const ticker = tickerKey(row.ticker, row.market);
    const keys = [isin, row.securityId ? `security:${row.securityId}` : null, ticker].filter((key): key is string => !!key);
    const linked = keys.filter(key => identities.has(key)).map(key => identities.get(key));
    const distinct = new Set(linked.filter(Boolean));
    if (linked.includes(null) || distinct.size > 1 || (isin && [...distinct].some(key => key !== isin))) {
      return { identity: null, sector: null };
    }
    const identity = distinct.size ? [...distinct][0]! : isin || ticker;
    const recordedSector = typeof row.sector === "string" && row.sector.trim()
      && !/^(unknown|other|others|unclassified|n\/a)$/i.test(row.sector.trim()) ? row.sector.trim() : null;
    return { identity, sector: (identity ? sectorByIdentity.get(identity) : null)
      ?? (ticker ? sectorByTicker.get(ticker) : null) ?? recordedSector };
  };
  return evidence.map(account => ({
    ...account, date: healthDate(account.date),
    positions: account.positions.map((row): HealthPosition => {
      const raw = row.rawRowJson || {};
      const positionDate = healthDate(row.valuation?.asOfDate || row.priceDate || account.date);
      const resolved = resolve(row);
      const instrument = String(row.investmentType || raw.instrumentType || "").toUpperCase();
      const wrapper = account.assetClass === "Mutual Funds" || account.assetClass === "Equity ETFs"
        || account.assetClass === "Debt Funds" || account.assetClass === "Short Term Funds";
      const nonStock = /BOND|DEBENTURE|NOTE|ELN|FUND|ETF|CASH|DEPOSIT/.test(instrument);
      const stock = !wrapper && !nonStock && !raw.isPmsMandate && (
        account.assetClass === "Direct Equity" || instrument === "PUBLIC STOCK" || instrument === "EQUITY"
        || instrument === "ORDINARY SHARES" || instrument === "ORDINARY SHARE"
        || !!resolved.sector
      );
      const schemeCode = raw.schemeCode || raw.amfiSchemeCode || raw.amfiCode || row.schemeCode;
      const holdings = wrapper && schemeCode ? getCachedMfHoldingsForSchemeCode(String(schemeCode)) : null;
      return {
        id: row.id, name: row.companyName || row.name || "Recorded position",
        instrumentType: instrument || null,
        valueInr: typeof row.currentValueInr === "number" && Number.isFinite(row.currentValueInr) ? row.currentValueInr : null,
        date: positionDate, identity: resolved.identity, sector: resolved.sector,
        currency: stock && typeof row.currency === "string" && /^[A-Z]{3}$/.test(row.currency.toUpperCase()) ? row.currency.toUpperCase() : null,
        kind: wrapper ? "wrapper" : stock ? "stock" : "unknown",
        constituents: holdings?.portfolioDate ? holdings.holdings
          .filter(part => part.instrument === "Equity")
          .map(part => {
            const security = resolve({ isin: part.isin, ticker: part.ticker, market: "India" });
            return {
              identity: security.identity || (part.stockSearchId ? `groww:${part.stockSearchId}` : null),
              name: part.companyName, sector: part.sector,
              weightPct: part.corpusPct, date: holdings.portfolioDate!,
            };
          }) : [],
      };
    }),
  }));
}

export async function loadPortfolioHealth(basis: InsightValuationBasis, evidence: HealthAccountEvidence[]) {
  // Global reference reads do not fetch or mutate market data or financial records.
  const [securities, companyRows] = await Promise.all([
    db.select({ id: securityMaster.id, normalizedIsin: securityMaster.normalizedIsin,
      providerTicker: securityMaster.providerTicker, market: securityMaster.market }).from(securityMaster),
    db.select({ ticker: companies.ticker, market: companies.market, sector: companies.sector }).from(companies),
  ]);
  return buildPortfolioHealth(basis, adaptHealthAccounts(evidence, securities, companyRows));
}
