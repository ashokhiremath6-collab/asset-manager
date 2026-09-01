import { and, eq, sql } from "drizzle-orm";
import {
  instrumentIdentityResolutions,
  type InstrumentIdentityResolution,
} from "@shared/schema";
import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";
import type { PeriodSnapshot } from "./period-performance";
import type { TenantDbTx } from "./tenantContext";
import { findPublicInstrumentIdentity } from "./public-instrument-identities";

export type IdentityCandidate = {
  assetClass: "DIRECT_EQUITY" | "MUTUAL_FUND" | "FOREIGN_STOCKS";
  sourceScope: string;
  aliasKey: string;
  displayName: string;
  currency: string;
  isin: string | null;
  ticker: string | null;
  schemeCode: string | null;
  exchange: string | null;
  evidenceKind: "STATEMENT" | "TRADE" | "PUBLIC_REFERENCE";
  evidenceId: string;
};

type IdentityTradeEvidence = {
  id?: string | null;
  portfolioId?: string | null;
  name: string;
  tradeDate: string;
  currency?: string | null;
  isin?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  rawRowJson?: unknown;
  needsReview?: boolean | null;
};

const supported = new Set(["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"]);

export function normalizedInstrumentAlias(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizedIsin(value: unknown): string | null {
  const isin = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
}

function normalizedTicker(value: unknown): string | null {
  const ticker = typeof value === "string" ? value.trim().toUpperCase() : "";
  return ticker || null;
}

function normalizedSchemeCode(value: unknown): string | null {
  const code = value == null ? "" : String(value).trim();
  return /^\d+$/.test(code) ? code : null;
}

function exactFields(row: {
  isin?: unknown;
  ticker?: unknown;
  schemeCode?: unknown;
  rawRowJson?: unknown;
  exchange?: unknown;
}) {
  const raw = row.rawRowJson && typeof row.rawRowJson === "object"
    ? row.rawRowJson as Record<string, unknown>
    : {};
  return {
    isin: normalizedIsin(row.isin ?? raw.isin ?? raw.ISIN),
    ticker: normalizedTicker(row.ticker ?? raw.ticker ?? raw.symbol),
    schemeCode: normalizedSchemeCode(row.schemeCode ?? raw.schemeCode ?? raw.scheme_code),
    exchange: typeof row.exchange === "string" && row.exchange.trim()
      ? row.exchange.trim().toUpperCase()
      : null,
  };
}

function candidateKey(candidate: IdentityCandidate): string {
  return [
    candidate.assetClass,
    candidate.sourceScope,
    candidate.aliasKey,
    candidate.currency,
  ].join("\u0000");
}

function canonicalKey(candidate: Pick<IdentityCandidate, "isin" | "schemeCode" | "ticker" | "exchange">): string | null {
  if (candidate.isin) return `isin:${candidate.isin}`;
  if (candidate.schemeCode) return `scheme:${candidate.schemeCode}`;
  if (candidate.ticker) return `ticker:${candidate.exchange || ""}:${candidate.ticker}`;
  return null;
}

function investmentCurrency(rawRowJson: unknown): string | null {
  if (!rawRowJson || typeof rawRowJson !== "object" || Array.isArray(rawRowJson)) return null;
  const value = (rawRowJson as Record<string, unknown>).investmentCurrency;
  return typeof value === "string" && value.trim() ? value.trim().toUpperCase() : null;
}

export function collectIdentityCandidates(input: {
  portfolios: GainsPortfolio[];
  snapshots: PeriodSnapshot[];
  holdings: Map<string, GainsHolding[]>;
  trades: IdentityTradeEvidence[];
}): IdentityCandidate[] {
  const portfolioById = new Map(input.portfolios.map((portfolio) => [portfolio.id, portfolio]));
  const snapshotById = new Map(input.snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const candidates: IdentityCandidate[] = [];

  for (const [snapshotId, holdings] of Array.from(input.holdings.entries())) {
    const snapshot = snapshotById.get(snapshotId);
    const portfolio = snapshot?.portfolioId ? portfolioById.get(snapshot.portfolioId) : null;
    if (!portfolio || !supported.has(portfolio.type)) continue;
    for (const holding of holdings) {
      const sourceFields = exactFields(holding);
      const currency = (holding.currency || portfolio.currency || "INR").toUpperCase();
      const publicReference = canonicalKey(sourceFields) ? null : findPublicInstrumentIdentity(
        portfolio.type,
        holding.companyName,
        currency,
        investmentCurrency(holding.rawRowJson),
      );
      const fields = publicReference ? {
        ...sourceFields,
        isin: publicReference.isin || null,
        schemeCode: publicReference.schemeCode || null,
        ticker: publicReference.ticker || null,
        exchange: publicReference.exchange || null,
      } : sourceFields;
      if (!canonicalKey(fields)) continue;
      candidates.push({
        assetClass: portfolio.type as IdentityCandidate["assetClass"],
        sourceScope: portfolio.id,
        aliasKey: normalizedInstrumentAlias(holding.companyName),
        displayName: holding.companyName,
        currency,
        ...fields,
        evidenceKind: publicReference ? "PUBLIC_REFERENCE" : "STATEMENT",
        evidenceId: publicReference ? publicReference.sourceUrl : snapshotId,
      });
    }
  }

  for (const trade of input.trades) {
    if (!trade.portfolioId || trade.needsReview) continue;
    const portfolio = portfolioById.get(trade.portfolioId);
    if (!portfolio || !supported.has(portfolio.type)) continue;
    const sourceFields = exactFields(trade);
    const currency = (trade.currency || portfolio.currency || "INR").toUpperCase();
    const publicReference = canonicalKey(sourceFields) ? null : findPublicInstrumentIdentity(
      portfolio.type,
      trade.name,
      currency,
    );
    const fields = publicReference ? {
      ...sourceFields,
      isin: publicReference.isin || null,
      schemeCode: publicReference.schemeCode || null,
      ticker: publicReference.ticker || null,
      exchange: publicReference.exchange || null,
    } : sourceFields;
    if (!canonicalKey(fields)) continue;
    candidates.push({
      assetClass: portfolio.type as IdentityCandidate["assetClass"],
      sourceScope: portfolio.id,
      aliasKey: normalizedInstrumentAlias(trade.name),
      displayName: trade.name,
      currency,
      ...fields,
      evidenceKind: publicReference ? "PUBLIC_REFERENCE" : "TRADE",
      evidenceId: publicReference ? publicReference.sourceUrl : trade.id || `${trade.tradeDate}:${trade.name}`,
    });
  }

  return candidates;
}

export async function persistExactIdentityCandidates(
  tx: TenantDbTx,
  tenantId: string,
  actorUserId: string,
  candidates: IdentityCandidate[],
): Promise<InstrumentIdentityResolution[]> {
  // Serialize discovery for one tenant so concurrent report GETs cannot both
  // miss the same alias and race the unique constraint.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"instrument-identities:" + tenantId}))`);
  const grouped = new Map<string, IdentityCandidate[]>();
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(candidate);
  }

  const existing = await tx.select().from(instrumentIdentityResolutions)
    .where(eq(instrumentIdentityResolutions.tenantId, tenantId)) as InstrumentIdentityResolution[];
  const existingByKey = new Map(existing.map((row) => [[
    row.assetClass, row.sourceScope, row.aliasKey, row.currency,
  ].join("\u0000"), row]));

  for (const [key, rows] of Array.from(grouped.entries())) {
    const identities = new Map<string, IdentityCandidate>();
    for (const row of rows) {
      const identity = canonicalKey(row);
      if (identity) identities.set(identity, row);
    }
    const current = existingByKey.get(key);
    if (current?.resolutionSource === "USER_CONFIRMED") continue;
    const currentIdentity = current ? canonicalKey(current) : null;
    if (current && currentIdentity) {
      identities.set(currentIdentity, {
        ...rows[0],
        isin: current.isin,
        ticker: current.ticker,
        schemeCode: current.schemeCode,
        exchange: current.exchange,
        evidenceKind: "STATEMENT",
        evidenceId: `stored-resolution:${current.id}`,
      });
    }
    const status = identities.size === 1 ? "CONFIRMED" : "AMBIGUOUS";
    const resolved = status === "CONFIRMED" ? Array.from(identities.values())[0] : null;
    const representative = rows[0];
    const values = {
      tenantId,
      assetClass: representative.assetClass,
      sourceScope: representative.sourceScope,
      aliasKey: representative.aliasKey,
      displayName: representative.displayName,
      currency: representative.currency,
      isin: resolved?.isin || null,
      ticker: resolved?.ticker || null,
      schemeCode: resolved?.schemeCode || null,
      exchange: resolved?.exchange || null,
      status,
      resolutionSource: "AUTO_EXACT",
      evidenceMetadata: {
        exactIdentityCount: identities.size,
        evidence: [
          ...((current?.evidenceMetadata as any)?.evidence || []),
          ...rows.map((row) => ({
          kind: row.evidenceKind,
          id: row.evidenceId,
          identity: canonicalKey(row),
          })),
        ].filter((row, index, all) =>
          all.findIndex((candidate) => candidate.id === row.id && candidate.identity === row.identity) === index
        ).slice(0, 50),
      },
      actorUserId,
      updatedAt: new Date(),
    } as const;
    if (current) {
      await tx.update(instrumentIdentityResolutions).set(values)
        .where(and(
          eq(instrumentIdentityResolutions.id, current.id),
          eq(instrumentIdentityResolutions.tenantId, tenantId),
        ));
    } else {
      await tx.insert(instrumentIdentityResolutions).values(values);
    }
  }

  return tx.select().from(instrumentIdentityResolutions)
    .where(eq(instrumentIdentityResolutions.tenantId, tenantId));
}

export function identityResolutionMap(rows: InstrumentIdentityResolution[]) {
  const resolutions = new Map(rows.map((row) => [[
    row.assetClass, row.sourceScope, row.aliasKey, row.currency,
  ].join("\u0000"), row]));
  const byExactAlias = new Map<string, InstrumentIdentityResolution[]>();
  for (const row of rows) {
    if (row.status !== "CONFIRMED" || !normalizedIsin(row.isin)) continue;
    const key = [row.assetClass, "*", row.aliasKey, row.currency].join("\u0000");
    if (!byExactAlias.has(key)) byExactAlias.set(key, []);
    byExactAlias.get(key)!.push(row);
  }
  for (const [key, matches] of byExactAlias) {
    const isins = new Set(matches.map((row) => normalizedIsin(row.isin)).filter(Boolean));
    if (isins.size === 1) resolutions.set(key, matches[0]);
  }
  return resolutions;
}

export function enrichHoldingIdentity(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  resolutions: Map<string, InstrumentIdentityResolution>,
): GainsHolding {
  if (exactFields(holding).isin || exactFields(holding).schemeCode || exactFields(holding).ticker) return holding;
  const key = [
    portfolio.type,
    portfolio.id,
    normalizedInstrumentAlias(holding.companyName),
    (holding.currency || portfolio.currency || "INR").toUpperCase(),
  ].join("\u0000");
  const exactAliasKey = [
    portfolio.type,
    "*",
    normalizedInstrumentAlias(holding.companyName),
    (holding.currency || portfolio.currency || "INR").toUpperCase(),
  ].join("\u0000");
  const resolution = resolutions.get(key) || resolutions.get(exactAliasKey);
  if (!resolution || resolution.status !== "CONFIRMED") return holding;
  return {
    ...holding,
    isin: resolution.isin,
    ticker: resolution.ticker,
    schemeCode: resolution.schemeCode,
    exchange: resolution.exchange || holding.exchange,
  };
}