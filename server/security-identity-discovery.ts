import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { equityHoldings, securityMaster } from "@shared/schema";
import { db } from "./db";
import { searchScreenerAll, searchYahooFinance } from "./financial-data";
import { isLiveQuoteEligibleHolding, normalizeQuoteCompanyName } from "./live-quote-symbol";

type SearchDeps = {
  screener: typeof searchScreenerAll;
  yahoo: typeof searchYahooFinance;
};

export type DiscoveredSecurity = {
  canonicalName: string;
  providerTicker: string;
  exchange: "NSE" | "BSE";
  confidence: number;
  evidence: Record<string, unknown>;
};

function compact(value: string): string {
  return normalizeQuoteCompanyName(value).replace(/[^a-z0-9]/g, "");
}

export function securityNameSimilarity(left: string, right: string): number {
  const a = compact(left);
  const b = compact(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

export async function discoverIndianListedSecurity(
  companyName: string,
  deps: SearchDeps = { screener: searchScreenerAll, yahoo: searchYahooFinance },
): Promise<DiscoveredSecurity | null> {
  const boundedName = companyName.trim();
  if (
    boundedName.length > 160
    || boundedName.split(/\s+/).length > 12
    || compact(boundedName).length < 5
  ) return null;
  const [screener, initialYahoo] = await Promise.all([
    deps.screener(boundedName),
    deps.yahoo(boundedName),
  ]);
  const yahoo = [...initialYahoo];
  // Yahoo sometimes returns nothing for punctuation-heavy imported names such
  // as "K P Energy Ltd." even though the exact NSE slug resolves immediately.
  // Retry only high-confidence alpha slugs supplied independently by Screener.
  if (!yahoo.some((row) =>
    /\.(NS|BO)$/i.test(row.ticker)
    && securityNameSimilarity(boundedName, row.name) >= 0.9)) {
    const slugCandidates = screener
      .filter((row) => /^[A-Z0-9-]+$/i.test(row.slug)
        && !/^\d+$/.test(row.slug)
        && securityNameSimilarity(boundedName, row.name) >= 0.9)
      .slice(0, 3);
    for (const candidate of slugCandidates) {
      yahoo.push(...await deps.yahoo(candidate.slug));
    }
  }
  const yahooIndia = yahoo.filter((row) =>
    /\.(NS|BO)$/i.test(row.ticker)
    && (!row.currency || row.currency.toUpperCase() === "INR"));

  const candidates: Array<DiscoveredSecurity & { score: number }> = [];
  for (const s of screener.slice(0, 10)) {
    const numericSlug = /^\d+$/.test(s.slug);
    const expectedSuffix = numericSlug ? ".BO" : ".NS";
    for (const y of yahooIndia) {
      if (!y.ticker.toUpperCase().endsWith(expectedSuffix)) continue;
      const exchangeLabel = `${y.exchange || ""} ${y.market || ""}`.toUpperCase();
      if (numericSlug && !/(?:BSE|BOMBAY)/.test(exchangeLabel)) continue;
      if (!numericSlug && !/(?:NSE|NSI)/.test(exchangeLabel)) continue;
      const exactSymbolAgreement = !numericSlug
        && y.ticker.toUpperCase().replace(/\.NS$/, "") === s.slug.toUpperCase();
      if (!numericSlug && !exactSymbolAgreement) continue;
      const queryScreener = securityNameSimilarity(boundedName, s.name);
      const queryYahoo = securityNameSimilarity(boundedName, y.name);
      const sourceAgreement = securityNameSimilarity(s.name, y.name);
      const score = Math.min(queryScreener, queryYahoo, sourceAgreement)
        + (exactSymbolAgreement ? 0.03 : 0);
      if (queryScreener < 0.9 || queryYahoo < 0.9 || sourceAgreement < 0.9) continue;
      candidates.push({
        canonicalName: y.name,
        providerTicker: y.ticker.toUpperCase(),
        exchange: numericSlug ? "BSE" : "NSE",
        confidence: Math.min(1, score),
        score,
        evidence: {
          query: boundedName,
          screener: { slug: s.slug, name: s.name },
          yahoo: { ticker: y.ticker, name: y.name, exchange: y.exchange },
        },
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) return null;
  const runnerUp = candidates.find((candidate) => candidate.providerTicker !== best.providerTicker);
  if (runnerUp && best.score - runnerUp.score < 0.05) return null;
  const { score: _score, ...result } = best;
  return result;
}

async function persistDiscovery(
  validatedName: string,
  holdingIds: string[],
  discovered: DiscoveredSecurity,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(82401931)`);
    const existing = await tx.select().from(securityMaster)
      .where(eq(securityMaster.providerTicker, discovered.providerTicker));
    if (existing.length > 1) return false;
    let security = existing[0];
    if (security && security.status !== "listed") return false;
    if (!security) {
      [security] = await tx.insert(securityMaster).values({
        canonicalName: discovered.canonicalName,
        providerTicker: discovered.providerTicker,
        exchange: discovered.exchange,
        market: "India",
        currency: "INR",
        status: "listed",
        source: "public_source_agreement",
        provenance: { ...discovered.evidence, confidence: discovered.confidence },
      }).returning();
    }
    await tx.update(equityHoldings)
      .set({ securityId: security.id })
      .where(and(
        inArray(equityHoldings.id, holdingIds),
        isNull(equityHoldings.securityId),
        eq(equityHoldings.companyName, validatedName),
      ));
    return true;
  });
}

export async function discoverAndPersistUnresolvedIndianSecurities(limit = 20): Promise<{
  attempted: number;
  resolved: number;
}> {
  const rows = await db.select({ id: equityHoldings.id, companyName: equityHoldings.companyName })
    .from(equityHoldings)
    .where(and(
      isNull(equityHoldings.securityId),
      gt(equityHoldings.quantity, 0),
      or(isNull(equityHoldings.currency), eq(equityHoldings.currency, "INR")),
    ));
  const idsByName = new Map<string, string[]>();
  for (const row of rows) {
    const name = row.companyName.trim();
    if (name) idsByName.set(name, [...(idsByName.get(name) || []), row.id]);
  }
  const allNames = Array.from(idsByName.keys()).sort();
  const dayOffset = Math.floor(Date.now() / 86_400_000) % Math.max(1, allNames.length);
  const rotatedNames = [...allNames.slice(dayOffset), ...allNames.slice(0, dayOffset)];
  const names = rotatedNames
    .filter((name) => name && isLiveQuoteEligibleHolding({ companyName: name, quantity: 1 }, "DIRECT_EQUITY"))
    .slice(0, limit);
  let resolved = 0;
  for (let i = 0; i < names.length; i += 3) {
    const batch = names.slice(i, i + 3);
    const results = await Promise.all(batch.map(async (name) => {
      const discovered = await discoverIndianListedSecurity(name);
      return discovered ? persistDiscovery(name, idsByName.get(name) || [], discovered) : false;
    }));
    resolved += results.filter(Boolean).length;
  }
  return { attempted: names.length, resolved };
}