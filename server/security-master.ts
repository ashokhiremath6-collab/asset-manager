import { and, eq, isNull, sql } from "drizzle-orm";
import {
  equityHoldings,
  equityLineHoldings,
  securityAliases,
  securityMaster,
  type SecurityMaster,
} from "@shared/schema";
import { db } from "./db";
import { LISTED_SECURITY_REFERENCES, normalizeQuoteCompanyName } from "./live-quote-symbol";
import { getCompanyTickerMap } from "./seed-entities";
import { loadOfficialNseSymbols } from "./nse-symbol-directory";

type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type SecurityMasterAudit = {
  securitiesCreated: number;
  securitiesUpdated: number;
  aliasesCreated: number;
  holdingsLinked: number;
  lineHoldingsLinked: number;
  ambiguous: number;
  unresolved: number;
};

type Candidate = {
  name: string;
  ticker?: string | null;
  isin?: string | null;
  exchange?: string | null;
  market?: string | null;
  currency?: string | null;
  status?: "listed" | "private" | "unresolved";
  source: string;
  aliases?: string[];
  provenance?: Record<string, unknown>;
};

export function normalizeSecurityIsin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return normalized || null;
}

export function normalizeSecurityTicker(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return normalized || null;
}

function inferredListing(ticker: string | null): Pick<Candidate, "exchange" | "market" | "currency"> {
  if (!ticker) return {};
  if (ticker.endsWith(".NS")) return { exchange: "NSE", market: "India", currency: "INR" };
  if (ticker.endsWith(".BO")) return { exchange: "BSE", market: "India", currency: "INR" };
  if (ticker.endsWith(".SI")) return { exchange: "SGX", market: "Singapore", currency: "SGD" };
  if (ticker.endsWith(".L")) return { exchange: "LSE", market: "United Kingdom", currency: "GBP" };
  return { exchange: "US", market: "US", currency: "USD" };
}

const TRUSTED_NON_INDIAN_BARE_TICKERS = new Set([
  "AAPL", "AMAT", "AMD", "AMZN", "ASML", "AZREF", "CRWD", "GOOGL",
  "META", "NVDA", "SNOW", "SQ", "TSM", "WIX",
]);

function trustedTickerListing(ticker: string): Pick<Candidate, "exchange" | "market" | "currency"> {
  const normalized = normalizeSecurityTicker(ticker)!;
  if (normalized.includes(".")) return inferredListing(normalized);
  if (TRUSTED_NON_INDIAN_BARE_TICKERS.has(normalized)) {
    return { exchange: "US", market: "US", currency: "USD" };
  }
  return { exchange: "NSE", market: "India", currency: "INR" };
}

function candidateStatus(candidate: Candidate): "listed" | "private" | "unresolved" {
  if (candidate.status) return candidate.status;
  const ticker = normalizeSecurityTicker(candidate.ticker);
  if (ticker?.includes("-UNLISTED")) return "private";
  return ticker ? "listed" : "unresolved";
}

/**
 * Idempotently builds the identity layer and links legacy rows. Matching is
 * deliberately limited to ISIN, unambiguous exact ticker, then persisted alias.
 */
export async function syncSecurityMaster(client: DbClient = db): Promise<SecurityMasterAudit> {
  if (client === db) {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(82401931)`);
      return syncSecurityMaster(tx);
    });
  }
  const audit: SecurityMasterAudit = {
    securitiesCreated: 0,
    securitiesUpdated: 0,
    aliasesCreated: 0,
    holdingsLinked: 0,
    lineHoldingsLinked: 0,
    ambiguous: 0,
    unresolved: 0,
  };

  const securities = await client.select().from(securityMaster);
  const aliases = await client.select().from(securityAliases);
  const byId = new Map(securities.map((row) => [row.id, row]));
  const byIsin = new Map(securities.filter((row) => row.normalizedIsin).map((row) => [row.normalizedIsin!, row]));
  const tickerBuckets = new Map<string, SecurityMaster[]>();
  for (const row of securities) {
    const ticker = normalizeSecurityTicker(row.providerTicker);
    if (ticker) tickerBuckets.set(ticker, [...(tickerBuckets.get(ticker) || []), row]);
  }
  const byAlias = new Map(aliases.map((row) => [row.normalizedAlias, byId.get(row.securityId)!]));

  const persistAlias = async (security: SecurityMaster, alias: string, source: string) => {
    const normalizedAlias = normalizeQuoteCompanyName(alias);
    if (!normalizedAlias) return;
    const existing = byAlias.get(normalizedAlias);
    if (existing) {
      if (existing.id !== security.id) audit.ambiguous++;
      return;
    }
    const [created] = await client.insert(securityAliases).values({
      securityId: security.id,
      alias,
      normalizedAlias,
      source,
    }).onConflictDoNothing().returning();
    if (created) {
      audit.aliasesCreated++;
      byAlias.set(normalizedAlias, security);
    } else {
      // A concurrent trusted seed may have inserted it after our initial read.
      const [reread] = await client.select().from(securityAliases)
        .where(eq(securityAliases.normalizedAlias, normalizedAlias));
      if (reread) {
        const owner = byId.get(reread.securityId);
        if (owner) byAlias.set(normalizedAlias, owner);
        if (reread.securityId !== security.id) audit.ambiguous++;
      }
    }
  };

  const resolveOrCreate = async (candidate: Candidate, rejectAmbiguous = false): Promise<SecurityMaster | null> => {
    const isin = normalizeSecurityIsin(candidate.isin);
    const ticker = normalizeSecurityTicker(candidate.ticker);
    let security = isin ? byIsin.get(isin) : undefined;
    let ambiguousTicker = false;
    if (!security && ticker) {
      const matches = tickerBuckets.get(ticker) || [];
      if (matches.length === 1) security = matches[0];
      else if (matches.length > 1) {
        audit.ambiguous++;
        ambiguousTicker = true;
      }
    }
    if (!security) security = byAlias.get(normalizeQuoteCompanyName(candidate.name));
    if (!security && ambiguousTicker && rejectAmbiguous) {
      audit.unresolved++;
      return null;
    }

    const inferred = inferredListing(ticker);
    const status = candidateStatus(candidate);
    if (!security) {
      const [created] = await client.insert(securityMaster).values({
        canonicalName: candidate.name,
        normalizedIsin: isin,
        providerTicker: ticker,
        exchange: candidate.exchange || inferred.exchange || null,
        market: candidate.market || inferred.market || null,
        currency: candidate.currency || inferred.currency || null,
        status,
        source: candidate.source,
        provenance: candidate.provenance || null,
      }).onConflictDoNothing().returning();
      security = created;
      if (!security) {
        const conditions = isin
          ? eq(securityMaster.normalizedIsin, isin)
          : ticker
            ? eq(securityMaster.providerTicker, ticker)
            : eq(securityMaster.canonicalName, candidate.name);
        [security] = await client.select().from(securityMaster).where(conditions).limit(1);
        if (!security) throw new Error("security master insert conflicted but could not be re-selected");
      } else {
        audit.securitiesCreated++;
      }
      byId.set(security.id, security);
      if (isin) byIsin.set(isin, security);
      if (ticker) tickerBuckets.set(ticker, [...(tickerBuckets.get(ticker) || []), security]);
    } else {
      const updates: Partial<typeof securityMaster.$inferInsert> = {};
      const verifiedExactIsin = candidate.source === "verified_reference"
        && Boolean(isin)
        && security.normalizedIsin === isin;
      const verifiedExactAlias = candidate.source === "verified_reference"
        && byAlias.get(normalizeQuoteCompanyName(candidate.name))?.id === security.id;
      if (isin && !security.normalizedIsin) updates.normalizedIsin = isin;
      if (
        ticker
        && (
          !security.providerTicker
          || ((verifiedExactIsin || verifiedExactAlias) && security.providerTicker !== ticker)
        )
      ) {
        updates.providerTicker = ticker;
      }
      if (!security.exchange && (candidate.exchange || inferred.exchange)) updates.exchange = candidate.exchange || inferred.exchange;
      if (!security.market && (candidate.market || inferred.market)) updates.market = candidate.market || inferred.market;
      if (!security.currency && (candidate.currency || inferred.currency)) updates.currency = candidate.currency || inferred.currency;
      if (status === "listed" && security.status !== "listed") updates.status = "listed";
      // Attaching a verified ISIN and its provenance is one operation. Waiting
      // for the next bootstrap to recognize that ISIN makes the sync non-idempotent.
      if ((verifiedExactIsin || (candidate.source === "verified_reference" && !!updates.normalizedIsin))
        && security.source !== candidate.source) {
        updates.source = candidate.source;
        updates.provenance = candidate.provenance || null;
      }
      if (Object.keys(updates).length) {
        updates.updatedAt = new Date();
        [security] = await client.update(securityMaster).set(updates).where(eq(securityMaster.id, security.id)).returning();
        audit.securitiesUpdated++;
        byId.set(security.id, security);
        if (isin) byIsin.set(isin, security);
        if (ticker && !(tickerBuckets.get(ticker) || []).some((row) => row.id === security!.id)) {
          tickerBuckets.set(ticker, [...(tickerBuckets.get(ticker) || []), security]);
        }
      }
    }
    await persistAlias(security, candidate.name, candidate.source);
    for (const alias of candidate.aliases || []) await persistAlias(security, alias, candidate.source);
    if (security.status === "unresolved") audit.unresolved++;
    return security;
  };

  // Verified references are loaded first so their aliases are authoritative.
  for (const reference of LISTED_SECURITY_REFERENCES) {
    await resolveOrCreate({
      name: reference.names[0],
      ticker: reference.ticker,
      isin: reference.isin,
      exchange: reference.exchange,
      market: reference.market,
      currency: reference.currency,
      status: "listed",
      source: "verified_reference",
      aliases: reference.names,
      provenance: { reference: "LISTED_SECURITY_REFERENCES" },
    });
  }

  // This legacy map is source-controlled reference data. Never seed from the
  // mutable companies table: tenant import/research flows can write that table.
  for (const [name, ticker] of Object.entries(getCompanyTickerMap())) {
    const listing = trustedTickerListing(ticker);
    await resolveOrCreate({
      name,
      ticker,
      ...listing,
      source: "trusted_ticker_map",
      provenance: { reference: "TICKER_MAP" },
    });
  }

  // Tenant-owned imported values never create global securities or aliases.
  // They can only link to identities established above by trusted sources.
  const resolvePersisted = (holding: {
    securityId?: string | null; isin?: string | null; ticker?: string | null; name: string;
  }): SecurityMaster | undefined => {
    if (holding.securityId) return byId.get(holding.securityId);
    const isin = normalizeSecurityIsin(holding.isin);
    if (isin && byIsin.has(isin)) return byIsin.get(isin);
    const ticker = normalizeSecurityTicker(holding.ticker);
    const tickerMatches = ticker ? tickerBuckets.get(ticker) || [] : [];
    if (tickerMatches.length === 1) return tickerMatches[0];
    if (tickerMatches.length > 1) audit.ambiguous++;
    return byAlias.get(normalizeQuoteCompanyName(holding.name));
  };

  const holdingRows = await client.select().from(equityHoldings);
  for (const holding of holdingRows) {
    if (holding.securityId) continue;
    const security = resolvePersisted({ ...holding, name: holding.companyName });
    if (!security) { audit.unresolved++; continue; }
    await client.update(equityHoldings).set({ securityId: security.id })
      .where(and(eq(equityHoldings.id, holding.id), isNull(equityHoldings.securityId)));
    audit.holdingsLinked++;
  }

  const lineRows = await client.select().from(equityLineHoldings);
  for (const holding of lineRows) {
    if (holding.securityId) continue;
    const security = resolvePersisted({ ...holding, name: holding.name });
    if (!security) { audit.unresolved++; continue; }
    await client.update(equityLineHoldings).set({ securityId: security.id })
      .where(and(eq(equityLineHoldings.id, holding.id), isNull(equityLineHoldings.securityId)));
    audit.lineHoldingsLinked++;
  }
  return audit;
}

export type SecurityQuoteResolver = {
  byId: Map<string, SecurityMaster>;
  byIsin: Map<string, SecurityMaster>;
  byTicker: Map<string, SecurityMaster>;
  byAlias: Map<string, SecurityMaster>;
  officialNseSymbols?: ReadonlyMap<string, string>;
};

export async function loadSecurityQuoteResolver(client: DbClient = db): Promise<SecurityQuoteResolver> {
  const [securities, aliases, officialNseSymbols] = await Promise.all([
    client.select().from(securityMaster),
    client.select().from(securityAliases),
    loadOfficialNseSymbols(),
  ]);
  const byId = new Map(securities.map((row) => [row.id, row]));
  const byIsin = new Map(securities.filter((row) => row.normalizedIsin).map((row) => [row.normalizedIsin!, row]));
  const tickerBuckets = new Map<string, SecurityMaster[]>();
  for (const row of securities) {
    const ticker = normalizeSecurityTicker(row.providerTicker);
    if (ticker) tickerBuckets.set(ticker, [...(tickerBuckets.get(ticker) || []), row]);
  }
  const byTicker = new Map<string, SecurityMaster>();
  tickerBuckets.forEach((rows, ticker) => {
    if (rows.length === 1) byTicker.set(ticker, rows[0]);
  });
  const byAlias = new Map<string, SecurityMaster>();
  for (const alias of aliases) {
    const security = byId.get(alias.securityId);
    if (security) byAlias.set(alias.normalizedAlias, security);
  }
  return { byId, byIsin, byTicker, byAlias, officialNseSymbols };
}

export function resolveSecurityFromDatabase(
  holding: any,
  resolver: SecurityQuoteResolver,
): SecurityMaster | undefined {
  if (holding?.securityId) {
    const direct = resolver.byId.get(holding.securityId);
    if (direct) return direct;
  }
  const isin = normalizeSecurityIsin(holding?.isin);
  if (isin) {
    const match = resolver.byIsin.get(isin);
    if (match) return match;
  }
  const ticker = normalizeSecurityTicker(holding?.ticker);
  if (ticker) {
    const match = resolver.byTicker.get(ticker);
    if (match) return match;
  }
  const name = holding?.companyName || holding?.name;
  return typeof name === "string" ? resolver.byAlias.get(normalizeQuoteCompanyName(name)) : undefined;
}