/**
 * Pure reconciliation helpers for MF Central / CAS mutual-fund reconciliation.
 *
 * Responsibilities:
 *   1. Entity matching from CAS parse result (PAN exact match, name suggestion).
 *   2. Source identity — normalized ISIN + folio key for dedup/idempotency.
 *   3. Source-level duplicate detection: rows with the same normalized key
 *      within one CAS file are classified SOURCE_DUPLICATE regardless of holdings.
 *   4. Comparison of source folios against current MUTUAL_FUND holdings.
 *   5. Status classification: MATCHED, DIFFERENT, MISSING, DUPLICATE,
 *      ENTITY_CONFLICT, UNMATCHED_ENTITY, SOURCE_DUPLICATE.
 *   6. Evidence builder: all matched/conflict holding IDs + duplicate source indexes.
 *
 * All functions are pure (no DB I/O). DB calls are in mf-reconciliation-routes.ts.
 */

import type { CasMutualFund } from "./cas-parser";
import { isValidMfIsin } from "./mf-data";

// ─── Tolerance constants ─────────────────────────────────────────────────────

/** Units difference (absolute) below which DIFFERENT is not triggered. */
export const UNITS_TOLERANCE = 0.001;
/** Value difference (absolute, INR) below which DIFFERENT is not triggered. */
export const VALUE_TOLERANCE = 1.0;

// ─── Source identity key ─────────────────────────────────────────────────────

/**
 * Canonical identity key for a source folio row.
 * Identity is ISIN (uppercase trimmed) + folio (uppercase trimmed, empty if absent).
 * Never includes scheme name — scheme names change across AMCs / plan variants.
 */
export function sourceKey(isin: string, folio: string | null | undefined): string {
  return `${isin.trim().toUpperCase()}::${(folio ?? "").trim().toUpperCase()}`;
}

export function positionIdentityLockKey(
  tenantId: string,
  isin: string,
  folio: string | null | undefined,
): string {
  return `mf-recon-position:${tenantId}:${sourceKey(isin, folio)}`;
}

/** Tenant-wide lock shared with the database identity guards. */
export function investmentIdentityWriteLockKey(tenantId: string): string {
  return `investment-identity-write:${tenantId}`;
}

export function parseReconciliationDateMs(value: string | null | undefined): number | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  let year: number;
  let month: number;
  let day: number;

  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const statement = raw.match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (statement) {
    const monthNames: Record<string, number> = {
      JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
      JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
    };
    year = Number(statement[3]);
    month = monthNames[statement[2].toUpperCase()] ?? 0;
    day = Number(statement[1]);
  } else {
    return null;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    month < 1 ||
    month > 12 ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed.getTime();
}

export function evaluateSourceDateFreshness(
  sourceAsOfDate: string | null | undefined,
  currentAsOfDates: Array<string | null | undefined>,
): { ok: true } | { ok: false; reason: "SOURCE_DATE_MISSING" | "CURRENT_DATE_INVALID" | "SOURCE_IS_STALE"; latestCurrentDate?: string } {
  const sourceMs = parseReconciliationDateMs(sourceAsOfDate);
  if (sourceMs === null) return { ok: false, reason: "SOURCE_DATE_MISSING" };

  let latestCurrentMs = -Infinity;
  let latestCurrentDate: string | undefined;
  for (const value of currentAsOfDates) {
    if (!value?.trim()) continue;
    const parsed = parseReconciliationDateMs(value);
    if (parsed === null) return { ok: false, reason: "CURRENT_DATE_INVALID", latestCurrentDate: value };
    if (parsed > latestCurrentMs) {
      latestCurrentMs = parsed;
      latestCurrentDate = value;
    }
  }

  if (latestCurrentDate && sourceMs < latestCurrentMs) {
    return { ok: false, reason: "SOURCE_IS_STALE", latestCurrentDate };
  }
  return { ok: true };
}

// ─── PAN normalisation ───────────────────────────────────────────────────────

export function normalizePan(pan: string | null | undefined): string {
  return (pan ?? "").trim().toUpperCase();
}

// ─── Entity name normalisation ───────────────────────────────────────────────

export function normalizeNameForMatch(s: string | null | undefined): string {
  return (s ?? "").trim().toUpperCase().replace(/\s+/g, " ");
}

/** Conservative display-name normalisation used only to suggest candidates. */
export function normalizeSchemeNameForSuggestion(s: string | null | undefined): string {
  return normalizeNameForMatch(s)
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\b(DIRECT|REGULAR|GROWTH|DIVIDEND|IDCW|PLAN|OPTION)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function candidateMatchReasons(
  sourceName: string | null | undefined,
  sourceUnits: number | null | undefined,
  candidateName: string | null | undefined,
  candidateUnits: number | null | undefined,
): string[] {
  const reasons: string[] = [];
  const source = normalizeSchemeNameForSuggestion(sourceName);
  const candidate = normalizeSchemeNameForSuggestion(candidateName);
  if (source && candidate && (source === candidate || source.includes(candidate) || candidate.includes(source))) {
    reasons.push("normalized_scheme_name");
  }
  if (sourceUnits != null && candidateUnits != null) {
    const difference = Math.abs(sourceUnits - candidateUnits);
    const tolerance = Math.max(UNITS_TOLERANCE, Math.abs(sourceUnits) * 0.01);
    if (difference <= tolerance) reasons.push("close_units");
  }
  return reasons;
}

// ─── Source duplicate classification ────────────────────────────────────────

/**
 * Classify which source-row indexes are duplicates within a single CAS file.
 *
 * Two rows are duplicates when they share the same normalized sourceKey
 * (ISIN+folio). Every occurrence of a repeated key — including the first — is
 * tagged SOURCE_DUPLICATE.  Unique rows are not in the returned map.
 *
 * Returns a Map<index, duplicateIndexes[]> where duplicateIndexes lists all
 * *other* row indexes that share the same key (useful for evidence).
 */
export function classifySourceDuplicates(
  folios: Array<{ isin: string; folioNo?: string | null }>,
): Map<number, number[]> {
  // Step 1: group indexes by key
  const keyToIndexes = new Map<string, number[]>();
  for (let i = 0; i < folios.length; i++) {
    const k = sourceKey(folios[i].isin, folios[i].folioNo);
    const list = keyToIndexes.get(k);
    if (list) list.push(i);
    else keyToIndexes.set(k, [i]);
  }

  // Step 2: for keys with >1 index, record "other" indexes per index
  const result = new Map<number, number[]>();
  for (const indexes of Array.from(keyToIndexes.values())) {
    if (indexes.length < 2) continue;
    for (const idx of indexes) {
      result.set(idx, indexes.filter(j => j !== idx));
    }
  }
  return result;
}

// ─── Entity match result (internal) ─────────────────────────────────────────

export type EntityMatchDecision =
  | { kind: "EXACT_PAN"; entityId: string }
  | { kind: "SUGGESTION"; entityId: string; reason: "name" }
  | { kind: "CONFLICT"; reason: string }
  | { kind: "NONE" };

// ─── Entity match UI contract ────────────────────────────────────────────────

export interface EntityMatchCandidate {
  entityId: string;
  entityName: string;
  method: "PAN" | "NAME";
}

export interface EntityMatchResult {
  /** Matched entity ID — set when method is PAN or NAME (suggestion) */
  entityId?: string;
  /** Matched entity name — set when method is PAN or NAME */
  entityName?: string;
  /** How the match was found */
  method: "PAN" | "NAME" | "NONE" | "CONFLICT";
  /** True when the match requires user confirmation (NAME suggestions) */
  requiresConfirmation: boolean;
  /** All candidates for display (populated on CONFLICT) */
  candidates: EntityMatchCandidate[];
}

// ─── Entity lookup types ─────────────────────────────────────────────────────

export interface EntityRecord {
  id: string;
  name: string;
  panNumber?: string | null;
}

export interface AliasRecord {
  entityId: string;
  alias: string;
}

// ─── computeEntityMatch (internal discriminated union) ───────────────────────

/**
 * Determine how (or whether) to match a CAS parse result to a tenant entity.
 *
 * Rules:
 *  1. Collect all entities whose normalized PAN == normalized CAS PAN.
 *     - Exactly 1 → EXACT_PAN (auto-assign).
 *     - More than 1 → CONFLICT.
 *  2. If no PAN match: collect all entities + aliases whose normalized name ==
 *     normalized CAS holderName.
 *     - Exactly 1 unique entity → SUGGESTION (requires confirmation).
 *     - More than 1 → CONFLICT.
 *  3. Otherwise → NONE.
 */
export function computeEntityMatch(
  casHolderName: string | null,
  casPan: string | null,
  entities: EntityRecord[],
  aliases: AliasRecord[],
): EntityMatchDecision {
  const normPan = normalizePan(casPan);

  // Step 1: PAN match
  if (normPan) {
    const panMatches = entities.filter(e => normalizePan(e.panNumber) === normPan);
    if (panMatches.length === 1) return { kind: "EXACT_PAN", entityId: panMatches[0].id };
    if (panMatches.length > 1) return { kind: "CONFLICT", reason: `${panMatches.length} entities share PAN ${normPan}` };
  }

  // Step 2: name match
  const normHolder = normalizeNameForMatch(casHolderName);
  if (!normHolder) return { kind: "NONE" };

  const nameMatchIds = new Set<string>();

  for (const e of entities) {
    if (normalizeNameForMatch(e.name) === normHolder) {
      nameMatchIds.add(e.id);
    }
  }
  for (const a of aliases) {
    if (normalizeNameForMatch(a.alias) === normHolder) {
      nameMatchIds.add(a.entityId);
    }
  }

  const uniqueIds = Array.from(nameMatchIds);
  if (uniqueIds.length === 1) return { kind: "SUGGESTION", entityId: uniqueIds[0], reason: "name" };
  if (uniqueIds.length > 1) return { kind: "CONFLICT", reason: `${uniqueIds.length} entities match name "${normHolder}"` };

  return { kind: "NONE" };
}

/**
 * Convert the internal EntityMatchDecision to the UI contract shape.
 */
export function toEntityMatchResult(
  decision: EntityMatchDecision,
  entities: EntityRecord[],
): EntityMatchResult {
  const entityMap = new Map<string, string>(entities.map(e => [e.id, e.name]));

  switch (decision.kind) {
    case "EXACT_PAN": {
      const name = entityMap.get(decision.entityId) ?? decision.entityId;
      return {
        entityId: decision.entityId,
        entityName: name,
        method: "PAN",
        requiresConfirmation: false,
        candidates: [{ entityId: decision.entityId, entityName: name, method: "PAN" }],
      };
    }
    case "SUGGESTION": {
      const name = entityMap.get(decision.entityId) ?? decision.entityId;
      return {
        entityId: decision.entityId,
        entityName: name,
        method: "NAME",
        requiresConfirmation: true,
        candidates: [{ entityId: decision.entityId, entityName: name, method: "NAME" }],
      };
    }
    case "CONFLICT": {
      const candidates: EntityMatchCandidate[] = entities.map(e => ({
        entityId: e.id,
        entityName: e.name,
        method: "NAME" as const,
      }));
      return {
        method: "CONFLICT",
        requiresConfirmation: true,
        candidates,
      };
    }
    case "NONE":
    default:
      return { method: "NONE", requiresConfirmation: false, candidates: [] };
  }
}

// ─── Holding ISIN extractor ──────────────────────────────────────────────────

/**
 * Extract the ISIN for a current holding using multi-source priority:
 *   1. Top-level isin column
 *   2. rawRowJson.isin
 *   3. rawRowJson.ISIN
 *   4. rawRowJson['ISIN / CUSIP / Symbol']
 *   5. rawHoldingText pattern "ISIN: <value>"
 */
export function extractHoldingIsin(
  topLevelIsin: string | null | undefined,
  rawRowJson: Record<string, any> | null | undefined,
  rawHoldingText: string | null | undefined,
): string | null {
  if (topLevelIsin) return topLevelIsin.trim();
  const raw = rawRowJson as Record<string, any> | null | undefined;
  if (raw) {
    const v = raw["isin"] ?? raw["ISIN"] ?? raw["ISIN / CUSIP / Symbol"] ?? null;
    if (v && typeof v === "string" && v.trim()) return v.trim();
  }
  if (rawHoldingText) {
    const m = rawHoldingText.match(/ISIN:\s*([A-Z0-9]{10,14})/i);
    if (m) return m[1].trim().toUpperCase();
  }
  return null;
}

// ─── Holding identity key (current holdings side) ────────────────────────────

/**
 * Identity key for a current equity holding in a MUTUAL_FUND portfolio.
 * Uses the extracted ISIN plus accountId (folio).
 */
export function holdingKey(isin: string | null | undefined, accountId: string | null | undefined): string {
  return `${(isin ?? "").trim().toUpperCase()}::${(accountId ?? "").trim().toUpperCase()}`;
}

// ─── Match status types ──────────────────────────────────────────────────────

export type MatchStatus =
  | "MATCHED"            // same entity, ISIN+folio found, units/value within tolerance
  | "DIFFERENT"          // same entity, ISIN+folio found, but units/value differ
  | "MISSING"            // assigned entity has no holding with this ISIN+folio
  | "DUPLICATE"          // assigned entity has >1 holding with same ISIN+folio in current holdings
  | "ENTITY_CONFLICT"    // this ISIN+folio exists in another entity's portfolio (overrides assigned match)
  | "UNMATCHED_ENTITY"   // no entity assigned
  | "SOURCE_DUPLICATE";  // this row shares ISIN+folio with another row in the same source file

export interface CurrentHolding {
  id: string;
  portfolioId: string;
  snapshotId: string;
  entityId: string | null;
  isin: string | null;
  accountId: string | null; // folio or canonical DP:client custody identity
  custodySource?: "NSDL_CDSL_CAS" | null;
  isCustodyAccountIdentity?: boolean;
  quantity: number | null;  // units
  currentValue: number | null;
}

export function normalizeDematClientId(value: string | null | undefined): string {
  return (value ?? "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

export function classifyDematSourceDuplicates(
  rows: Array<{ isin: string; clientId: string }>,
): Map<number, number[]> {
  const keyToIndexes = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const key = `${row.isin.trim().toUpperCase()}::${normalizeDematClientId(row.clientId)}`;
    const indexes = keyToIndexes.get(key) ?? [];
    indexes.push(index);
    keyToIndexes.set(key, indexes);
  });
  const duplicates = new Map<number, number[]>();
  for (const indexes of Array.from(keyToIndexes.values())) {
    if (indexes.length < 2) continue;
    for (const index of indexes) duplicates.set(index, indexes.filter(other => other !== index));
  }
  return duplicates;
}

export function holdingDematClientId(holding: CurrentHolding): string | null {
  if (holding.custodySource !== "NSDL_CDSL_CAS") return null;
  const raw = (holding.accountId ?? "").trim();
  if (!raw || !raw.includes(":")) return null;
  const parts = raw.split(":");
  const dpId = normalizeDematClientId(parts.slice(0, -1).join(":"));
  const clientId = normalizeDematClientId(parts.at(-1));
  if (!dpId) return null;
  return clientId || null;
}

export function compareDematSourceToCurrentHoldings(
  sourceIsin: string,
  sourceClientId: string,
  sourceUnits: number | null | undefined,
  sourceValue: number | null | undefined,
  holdings: CurrentHolding[],
): ComparisonResult {
  const clientId = normalizeDematClientId(sourceClientId);
  if (!isValidMfIsin(sourceIsin) || !clientId) {
    return { status: "MISSING", matchedHoldings: [], conflictHoldings: [] };
  }
  const accountHoldings = holdings.filter(h => holdingDematClientId(h) === clientId);
  const accountIds = new Set(accountHoldings.map(h => (h.accountId ?? "").trim().toUpperCase()));
  if (accountIds.size !== 1) {
    return {
      status: accountIds.size > 1 ? "ENTITY_CONFLICT" : "MISSING",
      matchedHoldings: [],
      conflictHoldings: accountHoldings.filter(h => !h.isCustodyAccountIdentity),
    };
  }
  const matches = accountHoldings.filter(h =>
    !h.isCustodyAccountIdentity
    && (h.isin ?? "").trim().toUpperCase() === sourceIsin.trim().toUpperCase()
  );
  if (matches.length !== 1) {
    return { status: matches.length > 1 ? "DUPLICATE" : "MISSING", matchedHoldings: matches, conflictHoldings: [] };
  }
  const current = matches[0];
  const different = Math.abs((sourceUnits ?? 0) - (current.quantity ?? 0)) > UNITS_TOLERANCE
    || Math.abs((sourceValue ?? 0) - (current.currentValue ?? 0)) > VALUE_TOLERANCE;
  return { status: different ? "DIFFERENT" : "MATCHED", matchedHoldings: matches, conflictHoldings: [] };
}

export interface ComparisonResult {
  status: MatchStatus;
  /** Holdings from the assigned entity that match on ISIN+folio */
  matchedHoldings: CurrentHolding[];
  /** Any holdings from OTHER entities with the same ISIN+folio (conflict evidence) */
  conflictHoldings: CurrentHolding[];
}

export interface CurrentDebtFund {
  id: string;
  entityId: string | null;
  sourceIsin: string | null;
  sourceFolio: string | null;
  units: number | null;
  currentValue: number | null;
}

/** Exact CAS identities in the mutable debt-fund store. */
export function compareSourceToCurrentDebtFunds(
  sourceIsin: string,
  sourceFolio: string | null | undefined,
  sourceUnits: number | null | undefined,
  sourceValue: number | null | undefined,
  assignedEntityId: string | null | undefined,
  funds: CurrentDebtFund[],
): MatchStatus {
  if (!assignedEntityId) return "UNMATCHED_ENTITY";
  const matches = funds.filter(f => f.sourceIsin && sourceKey(f.sourceIsin, f.sourceFolio) === sourceKey(sourceIsin, sourceFolio));
  const owned = matches.filter(f => f.entityId === assignedEntityId);
  if (owned.length > 1) return "DUPLICATE";
  if (matches.length !== owned.length) return "ENTITY_CONFLICT";
  if (!owned.length) return "MISSING";
  return Math.abs((owned[0].units ?? 0) - (sourceUnits ?? 0)) > UNITS_TOLERANCE ||
    Math.abs((owned[0].currentValue ?? 0) - (sourceValue ?? 0)) > VALUE_TOLERANCE ? "DIFFERENT" : "MATCHED";
}

/** Never substitute an average unit cost for a total cost. */
export function deriveDebtInvestedAmount(
  totalCost: number | null | undefined,
  avgCost: number | null | undefined,
  units: number | null | undefined,
  fallback: number | null | undefined,
): number {
  if (totalCost != null && Number.isFinite(totalCost) && totalCost >= 0) return totalCost;
  if (avgCost != null && units != null && Number.isFinite(avgCost) && Number.isFinite(units) && avgCost >= 0 && units >= 0) return avgCost * units;
  return fallback ?? 0;
}

// ─── Comparison evidence builder ─────────────────────────────────────────────

/** Structured evidence stored in comparisonEvidenceJson. */
export interface ComparisonEvidence {
  matchedHoldings: Array<{
    holdingId: string;
    portfolioId: string;
    snapshotId: string;
    isin: string | null;
    folio: string | null;
    quantity: number | null;
    currentValue: number | null;
  }>;
  conflictHoldings: Array<{
    holdingId: string;
    portfolioId: string;
    snapshotId: string;
    entityId: string | null;
    isin: string | null;
    folio: string | null;
    quantity: number | null;
    currentValue: number | null;
  }>;
  /** For SOURCE_DUPLICATE: other source row indexes sharing the same key */
  duplicateSourceIndexes?: number[];
}

export function buildComparisonEvidence(
  result: ComparisonResult,
  duplicateSourceIndexes?: number[],
): ComparisonEvidence {
  return {
    matchedHoldings: result.matchedHoldings.map(h => ({
      holdingId: h.id,
      portfolioId: h.portfolioId,
      snapshotId: h.snapshotId,
      isin: h.isin,
      folio: h.accountId,
      quantity: h.quantity,
      currentValue: h.currentValue,
    })),
    conflictHoldings: result.conflictHoldings.map(h => ({
      holdingId: h.id,
      portfolioId: h.portfolioId,
      snapshotId: h.snapshotId,
      entityId: h.entityId,
      isin: h.isin,
      folio: h.accountId,
      quantity: h.quantity,
      currentValue: h.currentValue,
    })),
    duplicateSourceIndexes,
  };
}

/**
 * Compare a single source folio row against the current holdings snapshot.
 *
 * Precedence rules:
 *  - SOURCE_DUPLICATE: this row's ISIN+folio key appears more than once in the
 *    source file — never applies to holdings regardless of current state.
 *    (Caller is responsible for pre-flagging via classifySourceDuplicates.)
 *    This function does NOT check source duplicates — pass isSourceDuplicate=true.
 *  - DUPLICATE: assigned entity has >1 matching holding → priority over ENTITY_CONFLICT.
 *  - ENTITY_CONFLICT: ANY holding with this key exists in a DIFFERENT entity's portfolio
 *    (even when assigned entity also has a match) → conflict wins over MATCHED/DIFFERENT.
 *  - MATCHED / DIFFERENT: exactly 1 assigned match, no cross-entity conflict.
 *  - MISSING: no matches for assigned entity, no cross-entity conflict.
 *  - UNMATCHED_ENTITY: no entity assigned.
 */
export function compareSourceToCurrentHoldings(
  sourceIsin: string,
  sourceFolio: string | null | undefined,
  sourceUnits: number | null | undefined,
  sourceValue: number | null | undefined,
  assignedEntityId: string | null | undefined,
  entityPortfolioIds: Set<string>,
  allCurrentHoldings: CurrentHolding[],
): ComparisonResult {
  if (!assignedEntityId) {
    return { status: "UNMATCHED_ENTITY", matchedHoldings: [], conflictHoldings: [] };
  }
  if (!isValidMfIsin(sourceIsin)) {
    return { status: "MISSING", matchedHoldings: [], conflictHoldings: [] };
  }

  const key = sourceKey(sourceIsin, sourceFolio);

  // Find all holdings across the tenant that match ISIN+folio
  const allMatching = allCurrentHoldings.filter(h => holdingKey(h.isin, h.accountId) === key);

  // Split into entity-owned vs other-entity
  const entityOwned = allMatching.filter(h => entityPortfolioIds.has(h.portfolioId));
  const otherEntity = allMatching.filter(h => !entityPortfolioIds.has(h.portfolioId));

  // DUPLICATE: >1 assigned match (check before ENTITY_CONFLICT per spec)
  if (entityOwned.length > 1) {
    return { status: "DUPLICATE", matchedHoldings: entityOwned, conflictHoldings: otherEntity };
  }

  // ENTITY_CONFLICT: any cross-entity match (wins over single assigned match)
  if (otherEntity.length > 0) {
    return { status: "ENTITY_CONFLICT", matchedHoldings: entityOwned, conflictHoldings: otherEntity };
  }

  if (entityOwned.length === 0) {
    // A zero-balance row in a CAS is evidence of a closed historical folio,
    // not a position that needs to be created in the current snapshot.
    if (Math.abs(sourceUnits ?? 0) <= UNITS_TOLERANCE && Math.abs(sourceValue ?? 0) <= VALUE_TOLERANCE) {
      return { status: "MATCHED", matchedHoldings: [], conflictHoldings: [] };
    }
    return { status: "MISSING", matchedHoldings: [], conflictHoldings: [] };
  }

  // Exactly one assigned match, no cross-entity conflict
  const current = entityOwned[0];
  const unitsDiff = Math.abs((sourceUnits ?? 0) - (current.quantity ?? 0));
  const valueDiff = Math.abs((sourceValue ?? 0) - (current.currentValue ?? 0));

  const isDifferent = unitsDiff > UNITS_TOLERANCE || valueDiff > VALUE_TOLERANCE;
  return {
    status: isDifferent ? "DIFFERENT" : "MATCHED",
    matchedHoldings: entityOwned,
    conflictHoldings: [],
  };
}

// ─── Batch helpers ────────────────────────────────────────────────────────────

export interface SourceRow {
  index: number;
  isin: string;
  folio: string | null;
  schemeName: string | null;
  units: number | null;
  nav: number | null;
  value: number;
  avgCost: number | null;
  totalCost: number | null;
  raw: Record<string, any>;
  assignedEntityId: string | null;
}

/** Convert a CasMutualFund array to SourceRow array. */
export function toSourceRows(
  folios: CasMutualFund[],
  assignments: Map<number, string | null>,
): SourceRow[] {
  return folios.map((f, i) => ({
    index: i,
    isin: f.isin,
    folio: f.folioNo ?? null,
    schemeName: f.schemeName ?? null,
    units: f.units ?? null,
    nav: f.currentNav ?? null,
    value: f.currentValue,
    avgCost: f.avgCost ?? null,
    totalCost: f.totalCost ?? null,
    raw: {
      isin: f.isin,
      schemeName: f.schemeName,
      folioNo: f.folioNo,
      units: f.units,
      currentNav: f.currentNav,
      currentValue: f.currentValue,
      avgCost: f.avgCost,
      totalCost: f.totalCost,
      unrealisedGain: f.unrealisedGain,
      annualisedReturn: f.annualisedReturn,
    },
    assignedEntityId: assignments.get(i) ?? null,
  }));
}
