/**
 * MF Central / CAS Mutual Fund Reconciliation — Route Handlers
 *
 * Registers:
 *   POST   /api/mf-reconciliations/start
 *   GET    /api/mf-reconciliations
 *   GET    /api/mf-reconciliations/:id
 *   PATCH  /api/mf-reconciliations/:runId/items/:itemId
 *
 * Design invariants:
 *   - Every write to mf_reconciliation_* tables goes through withTenantDbContext.
 *   - Snapshot + item-APPLIED update are in the same transaction (APPLY).
 *   - ASSIGN/IGNORE/run-status refresh are in the same transaction.
 *   - An mf_reconciliation_events row is inserted for every ASSIGN/IGNORE/APPLY
 *     in the same transaction as the item change.
 *   - Source duplicates (same ISIN+folio within one CAS file) are persisted as
 *     SOURCE_DUPLICATE immediately and are never APPLY-able.
 *   - comparisonEvidenceJson is set on start, assign, and apply re-checks.
 */

import type { Express, NextFunction, Request, Response } from "express";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import crypto from "crypto";
import { desc, eq, and, inArray, or, sql } from "drizzle-orm";
import {
  mfReconciliationRuns,
  mfReconciliationDocuments,
  mfReconciliationItems,
  mfReconciliationEvents,
  casStatementDocuments,
  entities,
  portfolios,
  snapshots,
  equityHoldings,
  debtFunds,
  equityLineHoldings,
  type MfReconciliationRun,
  type MfReconciliationItem,
  type InsertMfReconciliationRun,
  type InsertMfReconciliationItem,
  type InsertMfReconciliationEvent,
} from "@shared/schema";
import {
  resolveActiveTenantId,
  checkTenantRole,
  withTenantDbContext,
  type TenantDbTx,
} from "./tenantContext";
import {
  acquirePortfolioWriteLock,
  acquireTenantMfSnapshotWriteLock,
  getLatestPortfolioSnapshot,
} from "./portfolio-write-lock";
import { storage } from "./storage";
import { applyMfShortTermRegister } from "./mf-short-term-register";
import {
  computeEntityMatch,
  toEntityMatchResult,
  classifySourceDuplicates,
  compareSourceToCurrentHoldings,
  buildComparisonEvidence,
  extractHoldingIsin,
  holdingKey,
  investmentIdentityWriteLockKey,
  positionIdentityLockKey,
  evaluateSourceDateFreshness,
  candidateMatchReasons,
  compareSourceToCurrentDebtFunds,
  compareDematSourceToCurrentHoldings,
  classifyDematSourceDuplicates,
  deriveDebtInvestedAmount,
  type CurrentHolding,
  type EntityRecord,
  type AliasRecord,
  type EntityMatchResult,
  type ComparisonResult,
  type CurrentDebtFund,
} from "./mf-reconciliation";
import type { CasParseResult, CasMutualFund, CasDematMutualFund } from "./cas-parser";
import { overlayHoldingRows, successorEquityHoldingData } from "./holding-corrections";
import {
  isValidMfIsin,
  normalizeMfIsin,
  resolveAmfiReconciliationScheme,
  type AmfiReconciliationLookup,
  type AmfiReconciliationDestination,
} from "./mf-data";

export const MF_RECONCILIATION_PORTFOLIO_TYPES = ["MUTUAL_FUND", "EQUITY_MF", "ALTERNATIVES"] as const;

async function acquireReconciliationInvestmentIdentityLock(tx: TenantDbTx, tenantId: string, item: MfReconciliationItem) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
  const rows = await overlayHoldingRows(tx, tenantId, "equity_line", await tx.select().from(equityLineHoldings)
    .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"))));
  if (rows.some(row => holdingKey(row.isin, row.accountId || (row.rawRowJson as any)?.accountId || (row.rawRowJson as any)?.folioNo) === holdingKey(item.sourceIsin, item.sourceFolio))) {
    throw Object.assign(new Error("This ISIN and folio already exist in Short Term Funds. Select that register and link the existing fund."), { code: "APPLY_CONFLICT" });
  }
}

// ─── In-memory CAS parse session cache ──────────────────────────────────────

interface CasSession {
  tenantId: string;
  userId: string;
  result: CasParseResult;
  fileHash: string;
  fileName: string;
  mimeType: string;
  fileData: Buffer;
  // Compatibility fingerprint of the decrypted parse copy for runs created
  // before source PDFs were retained in their original uploaded form.
  legacyParsedFileHash?: string;
  expiresAt: number;
}

const CAS_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
const casSessionCache = new Map<string, CasSession>();

function evictExpiredCasSessions(): void {
  const now = Date.now();
  for (const [id, s] of Array.from(casSessionCache.entries())) {
    if (s.expiresAt <= now) casSessionCache.delete(id);
  }
}

export function cacheCasSession(
  tenantId: string,
  userId: string,
  result: CasParseResult,
  fileHash: string,
  fileName: string,
  mimeType: string,
  fileData: Buffer,
  legacyParsedFileHash?: string,
): string {
  evictExpiredCasSessions();
  for (const [id, s] of Array.from(casSessionCache.entries())) {
    if (s.tenantId === tenantId && s.userId === userId) casSessionCache.delete(id);
  }
  const id = crypto.randomUUID();
  casSessionCache.set(id, {
    tenantId,
    userId,
    result,
    fileHash,
    fileName,
    mimeType,
    fileData,
    legacyParsedFileHash,
    expiresAt: Date.now() + CAS_SESSION_TTL_MS,
  });
  return id;
}

export function getCasSession(id: string): CasSession | null {
  evictExpiredCasSessions();
  const s = casSessionCache.get(id);
  if (!s) return null;
  if (s.expiresAt <= Date.now()) { casSessionCache.delete(id); return null; }
  return s;
}

// ─── SHA-256 file hash ───────────────────────────────────────────────────────

export function computeFileHash(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// ─── Entity match computation (exposed for CAS parse response) ───────────────

export async function computeEntityMatchForCas(
  casResult: CasParseResult,
  tenantId: string,
): Promise<EntityMatchResult> {
  const allEntities = await storage.getEntities(undefined, tenantId);
  const allAliases = await storage.getEntityAliases();
  const tenantEntityIds = new Set(allEntities.map(e => e.id));
  const tenantAliases = allAliases.filter(a => tenantEntityIds.has(a.entityId));

  const entityRecords: EntityRecord[] = allEntities.map(e => ({
    id: e.id,
    name: e.name,
    panNumber: e.panNumber,
  }));
  const aliasRecords: AliasRecord[] = tenantAliases.map(a => ({
    entityId: a.entityId,
    alias: a.alias,
  }));

  const decision = computeEntityMatch(casResult.holderName, casResult.panNumber, entityRecords, aliasRecords);
  return toEntityMatchResult(decision, entityRecords);
}

// ─── TX-aware current MF holdings loader ─────────────────────────────────────

/**
 * Load current holdings from every current or legacy MF portfolio's latest snapshot
 * for a given tenant. Uses the supplied transaction so all reads are
 * within the same RLS context.
 */
export async function loadCurrentMfHoldings(
  tx: TenantDbTx,
  tenantId: string,
): Promise<CurrentHolding[]> {
  const mfPortfolios = await tx.select()
    .from(portfolios)
    .where(and(eq(portfolios.tenantId, tenantId), inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES])));

  if (mfPortfolios.length === 0) return [];

  const result: CurrentHolding[] = [];

  for (const p of mfPortfolios) {
    const [latestSnap] = await tx.select()
      .from(snapshots)
      .where(eq(snapshots.portfolioId, p.id))
      .orderBy(desc(snapshots.createdAt), desc(snapshots.id))
      .limit(1);
    if (!latestSnap) continue;

    const sourceHoldings = await tx.select()
      .from(equityHoldings)
      .where(eq(equityHoldings.snapshotId, latestSnap.id));
    const holdings = await overlayHoldingRows(tx, tenantId, "equity_holding", sourceHoldings);

    for (const h of holdings) {
      if (isRemovedStockHolding(h)) continue;
      const isin = extractHoldingIsin(
        h.isin,
        h.rawRowJson as Record<string, any> | null | undefined,
        h.rawHoldingText,
      );
      if (p.type === "ALTERNATIVES" && !isValidMfIsin(isin)) continue;
      result.push({
        id: h.id,
        portfolioId: p.id,
        snapshotId: latestSnap.id,
        entityId: p.entityId,
        isin,
        accountId: h.accountId,
        quantity: h.quantity,
        currentValue: h.currentValue,
      });
    }
  }

  return result;
}

async function loadCurrentCustodyHoldings(
  tx: TenantDbTx,
  tenantId: string,
): Promise<CurrentHolding[]> {
  const tenantPortfolios = await tx.select()
    .from(portfolios)
    .where(and(
      eq(portfolios.tenantId, tenantId),
      eq(portfolios.custodySource, "NSDL_CDSL_CAS"),
      sql`${portfolios.custodyEvidenceHash} ~ '^[0-9a-f]{64}$'`,
    ));
  const result: CurrentHolding[] = [];
  for (const p of tenantPortfolios) {
    const latestSnap = await getLatestPortfolioSnapshot(tx, p.id);
    if (!latestSnap) continue;
    const canonicalAccountId = `${p.custodyDpId ?? ""}:${p.custodyClientId ?? ""}`;
    const hasValidDepositoryIdentity =
      (p.custodyDepository === "NSDL" && /^IN[0-9]{6}:[0-9]{8}$/.test(canonicalAccountId))
      || (p.custodyDepository === "CDSL" && /^[0-9]{8}:[0-9]{8}$/.test(canonicalAccountId));
    if (
      !hasValidDepositoryIdentity
    ) continue;
    result.push({
      id: `custody-account:${p.id}`,
      portfolioId: p.id,
      snapshotId: "",
      entityId: p.entityId,
      isin: null,
      accountId: canonicalAccountId,
      custodySource: "NSDL_CDSL_CAS",
      isCustodyAccountIdentity: true,
      quantity: null,
      currentValue: null,
    });
    const sourceHoldings = await tx.select().from(equityHoldings)
      .where(eq(equityHoldings.snapshotId, latestSnap.id));
    const holdings = await overlayHoldingRows(tx, tenantId, "equity_holding", sourceHoldings);
    for (const h of holdings) {
      if (String(h.accountId ?? "").trim().toUpperCase() !== canonicalAccountId) continue;
      result.push({
        id: h.id, portfolioId: p.id, snapshotId: latestSnap.id, entityId: p.entityId,
        isin: extractHoldingIsin(h.isin, h.rawRowJson as Record<string, any> | null, h.rawHoldingText),
        accountId: canonicalAccountId,
        custodySource: "NSDL_CDSL_CAS",
        quantity: h.quantity, currentValue: h.currentValue,
      });
    }
  }
  return result;
}

function buildDematItemInserts(
  tenantId: string,
  rows: CasDematMutualFund[],
  sourceIndexOffset: number,
  custodyHoldings: CurrentHolding[],
): Omit<InsertMfReconciliationItem, "runId">[] {
  const duplicateMap = classifyDematSourceDuplicates(rows);
  return rows.map((f, index) => {
    const duplicateIndexes = duplicateMap.get(index);
    const comparison = duplicateIndexes
      ? { status: "SOURCE_DUPLICATE" as const, matchedHoldings: [], conflictHoldings: [] }
      : compareDematSourceToCurrentHoldings(
          f.isin, f.clientId, f.units, f.currentValue, custodyHoldings,
        );
    const firstMatch = comparison.matchedHoldings[0];
    const firstConflict = comparison.conflictHoldings[0];
    return {
      tenantId,
      sourceIndex: sourceIndexOffset + index,
      sourceKind: "DEMAT",
      sourceIsin: f.isin,
      sourceFolio: null,
      sourceDematClientId: f.clientId,
      sourceSchemeName: f.schemeName,
      sourceUnits: f.units,
      sourceNav: f.currentNav,
      sourceValue: f.currentValue,
      sourceAvgCost: f.avgCost,
      sourceTotalCost: f.totalCost,
      sourceRawJson: {
        sourceKind: "DEMAT", clientId: f.clientId, pageNumber: f.pageNumber,
        isin: f.isin, schemeName: f.schemeName, units: f.units,
        currentNav: f.currentNav, currentValue: f.currentValue,
      },
      assignedEntityId: firstMatch?.entityId ?? null,
      matchStatus: comparison.status,
      currentPortfolioId: firstMatch?.portfolioId ?? firstConflict?.portfolioId ?? null,
      currentSnapshotId: firstMatch?.snapshotId ?? firstConflict?.snapshotId ?? null,
      currentHoldingId: firstMatch?.id ?? firstConflict?.id ?? null,
      currentUnits: firstMatch?.quantity ?? null,
      currentValue: firstMatch?.currentValue ?? null,
      comparisonEvidenceJson: {
        ...buildComparisonEvidence(
          comparison,
          duplicateIndexes?.map(other => sourceIndexOffset + other),
        ),
        matchMethod: "UNIQUE_CLIENT_ID_ACCOUNT_AND_EXACT_ISIN",
        sourceClientId: f.clientId,
        custodyAccountId: firstMatch?.accountId ?? firstConflict?.accountId ?? null,
        custodySource: "NSDL_CDSL_CAS",
      },
      resolution: "PENDING",
      reviewedByUserId: null,
      reviewedAt: null,
      appliedSnapshotId: null,
      appliedAt: null,
      appliedByUserId: null,
    };
  });
}

async function loadCurrentDebtFunds(tx: TenantDbTx, tenantId: string): Promise<CurrentDebtFund[]> {
  const rows = await tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId));
  return rows.map(f => ({ id: f.id, entityId: f.entityId, sourceIsin: f.sourceIsin, sourceFolio: f.sourceFolio, units: f.units, currentValue: f.currentValue }));
}

// ─── TX-aware entity portfolio map builder ────────────────────────────────────

export async function buildEntityPortfolioMap(
  tx: TenantDbTx,
  tenantId: string,
): Promise<Map<string, Set<string>>> {
  const mfPortfolios = await tx.select({ id: portfolios.id, entityId: portfolios.entityId })
    .from(portfolios)
    .where(and(eq(portfolios.tenantId, tenantId), inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES])));

  const map = new Map<string, Set<string>>();
  for (const p of mfPortfolios) {
    if (!p.entityId) continue;
    const s = map.get(p.entityId) ?? new Set<string>();
    s.add(p.id);
    map.set(p.entityId, s);
  }
  return map;
}

async function loadLatestMfSnapshotDatesForEntity(
  tx: TenantDbTx,
  tenantId: string,
  entityId: string,
): Promise<Array<string | null>> {
  const entityPortfolios = await tx.select({ id: portfolios.id })
    .from(portfolios)
    .where(and(
      eq(portfolios.tenantId, tenantId),
      inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES]),
      eq(portfolios.entityId, entityId),
    ));

  const dates: Array<string | null> = [];
  for (const portfolio of entityPortfolios) {
    const latest = await getLatestPortfolioSnapshot(tx, portfolio.id);
    if (latest) dates.push(latest.asOfDate ?? null);
  }
  return dates;
}

function assertSourceDateCanAdvanceCurrentState(
  sourceAsOfDate: string | null | undefined,
  currentAsOfDates: Array<string | null | undefined>,
): void {
  const freshness = evaluateSourceDateFreshness(sourceAsOfDate, currentAsOfDates);
  if (freshness.ok) return;

  const message = freshness.reason === "SOURCE_IS_STALE"
    ? `Cannot apply an older CAS (${sourceAsOfDate}) over holdings current as of ${freshness.latestCurrentDate}`
    : freshness.reason === "CURRENT_DATE_INVALID"
      ? `Cannot safely order this CAS against the current snapshot date ${freshness.latestCurrentDate}`
      : "Cannot apply a CAS without a valid statement date";
  throw Object.assign(new Error(message), { code: "APPLY_STALE_DATE" });
}

// ─── TX-aware item comparison helper ─────────────────────────────────────────

interface ComparisonPatch {
  matchStatus: string;
  currentPortfolioId: string | null;
  currentSnapshotId: string | null;
  currentHoldingId: string | null;
  currentUnits: number | null;
  currentValue: number | null;
  comparisonEvidenceJson: Record<string, any>;
  _comparison: ComparisonResult; // not persisted; used by APPLY logic
}

async function compareItemTx(
  tx: TenantDbTx,
  tenantId: string,
  item: Pick<MfReconciliationItem, "assignedEntityId" | "sourceIsin" | "sourceFolio" | "sourceUnits" | "sourceValue">,
  allCurrentHoldings: CurrentHolding[],
): Promise<ComparisonPatch> {
  if (!item.assignedEntityId) {
    return {
      matchStatus: "UNMATCHED_ENTITY",
      currentPortfolioId: null,
      currentSnapshotId: null,
      currentHoldingId: null,
      currentUnits: null,
      currentValue: null,
      comparisonEvidenceJson: { matchedHoldings: [], conflictHoldings: [] },
      _comparison: { status: "UNMATCHED_ENTITY", matchedHoldings: [], conflictHoldings: [] },
    };
  }

  const entityPortfolioMap = await buildEntityPortfolioMap(tx, tenantId);
  const entityPortfolioIds = entityPortfolioMap.get(item.assignedEntityId) ?? new Set<string>();

  const comparison = compareSourceToCurrentHoldings(
    item.sourceIsin,
    item.sourceFolio,
    item.sourceUnits ?? undefined,
    item.sourceValue ?? undefined,
    item.assignedEntityId,
    entityPortfolioIds,
    allCurrentHoldings,
  );
  const debtStatus = compareSourceToCurrentDebtFunds(
    item.sourceIsin, item.sourceFolio, item.sourceUnits, item.sourceValue,
    item.assignedEntityId, await loadCurrentDebtFunds(tx, tenantId),
  );
  // An identity in both stores is ambiguous even if both happen to be owned by
  // this entity. Debt records intentionally are not presented as snapshots.
  if (debtStatus !== "MISSING") {
    if (comparison.matchedHoldings.length || comparison.conflictHoldings.length ||
      ["DUPLICATE", "ENTITY_CONFLICT"].includes(debtStatus)) {
      comparison.status = debtStatus === "DUPLICATE" ? "DUPLICATE" : "ENTITY_CONFLICT";
    } else {
      comparison.status = debtStatus;
    }
  }

  const firstMatch = comparison.matchedHoldings[0];
  const firstConflict = comparison.conflictHoldings[0];
  const evidence = buildComparisonEvidence(comparison);

  return {
    matchStatus: comparison.status,
    currentPortfolioId: firstMatch?.portfolioId ?? firstConflict?.portfolioId ?? null,
    currentSnapshotId: firstMatch?.snapshotId ?? firstConflict?.snapshotId ?? null,
    currentHoldingId: firstMatch?.id ?? firstConflict?.id ?? null,
    currentUnits: firstMatch?.quantity ?? null,
    currentValue: firstMatch?.currentValue ?? null,
    comparisonEvidenceJson: evidence,
    _comparison: comparison,
  };
}

// ─── TX-scoped run status refresh ────────────────────────────────────────────

/**
 * Recompute run status within the current tx.
 * COMPLETE if no open exceptions remain, otherwise PENDING.
 * Open = non-MATCHED item whose resolution is PENDING or ASSIGNED.
 */
async function refreshRunStatusTx(
  tx: TenantDbTx,
  runId: string,
  tenantId: string,
): Promise<void> {
  const items = await tx.select({
    matchStatus: mfReconciliationItems.matchStatus,
    resolution: mfReconciliationItems.resolution,
  })
    .from(mfReconciliationItems)
    .where(and(
      eq(mfReconciliationItems.runId, runId),
      eq(mfReconciliationItems.tenantId, tenantId),
    ));

  const hasOpenException = items.some(i =>
    i.matchStatus !== "MATCHED" &&
    (i.resolution === "PENDING" || i.resolution === "ASSIGNED"),
  );

  const newStatus = hasOpenException ? "PENDING" : "COMPLETE";
  await tx.update(mfReconciliationRuns)
    .set({ status: newStatus } as any)
    .where(and(
      eq(mfReconciliationRuns.id, runId),
      eq(mfReconciliationRuns.tenantId, tenantId),
    ));
}

// ─── Item presentation enrichment ────────────────────────────────────────────

function enrichItem(
  item: MfReconciliationItem,
  entityMap: Map<string, string>,
): Record<string, unknown> {
  const entityName = item.assignedEntityId ? (entityMap.get(item.assignedEntityId) ?? null) : null;
  const isOpen = item.matchStatus !== "MATCHED" && (item.resolution === "PENDING" || item.resolution === "ASSIGNED");
  return {
    ...item,
    entityId: item.assignedEntityId,
    entityName,
    schemeName: item.sourceSchemeName,
    folioNo: item.sourceKind === "DEMAT"
      ? `Demat client ${item.sourceDematClientId ?? "unavailable"}`
      : item.sourceFolio,
    sourceIdentifier: item.sourceKind === "DEMAT" ? item.sourceDematClientId : item.sourceFolio,
    comparisonStatus: item.matchStatus,
    resolutionStatus: isOpen ? "OPEN" : (item.resolution ?? "PENDING"),
  };
}

function persistedReconciliationDestination(item: MfReconciliationItem): AmfiReconciliationDestination | null {
  const raw = (item.sourceRawJson ?? {}) as Record<string, any>;
  const value = raw.reconciliationDestination ?? raw.publicIdentity?.destination;
  return value === "MUTUAL_FUND" || value === "SHORT_TERM_FUND" || value === "ALTERNATIVES" || value === "REVIEW" ? value : null;
}

export function requiredReconciliationInputs(
  item: MfReconciliationItem,
  lookup: AmfiReconciliationLookup,
): string[] {
  const missing: string[] = [];
  if (item.sourceKind === "DEMAT") {
    if (!isValidMfIsin(item.sourceIsin)) missing.push("isin");
    if (!String(item.sourceDematClientId ?? "").trim()) missing.push("demat_client_id");
    if (item.matchStatus !== "MATCHED") missing.push("custody_match");
    return Array.from(new Set(missing));
  }
  if (!item.assignedEntityId) missing.push("owner");
  if (!isValidMfIsin(item.sourceIsin)) missing.push("isin");
  if (!String(item.sourceFolio ?? "").trim()) missing.push("folio");
  const destination = persistedReconciliationDestination(item)
    ?? (
      lookup.status === "EXACT_ISIN"
      && lookup.recommended?.isin === normalizeMfIsin(item.sourceIsin)
        ? lookup.recommended.destination
        : null
    );
  if (!destination || destination === "REVIEW") missing.push("destination");
  const confirmedIdentity = (item.sourceRawJson as any)?.publicIdentity;
  const hasBoundConfirmation = Boolean(
    confirmedIdentity?.confirmedAt
    && normalizeMfIsin(confirmedIdentity.isin) === normalizeMfIsin(item.sourceIsin),
  );
  const hasBoundExactLookup = lookup.status === "EXACT_ISIN"
    && lookup.recommended?.isin === normalizeMfIsin(item.sourceIsin);
  if (!hasBoundExactLookup && !hasBoundConfirmation) {
    missing.push("public_match_confirmation");
  }
  if (["SOURCE_DUPLICATE", "DUPLICATE", "ENTITY_CONFLICT"].includes(String(item.matchStatus))) {
    missing.push("identity_conflict");
  }
  return Array.from(new Set(missing));
}

export function buildReconciliationTally(
  items: MfReconciliationItem[],
  lookups: Map<string, AmfiReconciliationLookup>,
): Record<string, unknown> {
  const tally = {
    sourceCount: items.length,
    sourceValue: 0,
    equityCount: 0,
    equityValue: 0,
    debtCount: 0,
    debtValue: 0,
    alternativesCount: 0,
    alternativesValue: 0,
    dematCount: 0,
    dematValue: 0,
    unresolvedCount: 0,
    unresolvedValue: 0,
    ignoredCount: 0,
    ignoredValue: 0,
    balanced: false,
    readyToConfirm: false,
  };
  for (const item of items) {
    const value = Number(item.sourceValue ?? 0);
    tally.sourceValue += value;
    if (item.sourceKind === "DEMAT") {
      if (item.matchStatus === "MATCHED") {
        tally.dematCount += 1;
        tally.dematValue += value;
      } else {
        tally.unresolvedCount += 1;
        tally.unresolvedValue += value;
      }
      continue;
    }
    if (item.resolution === "IGNORED") {
      tally.ignoredCount += 1;
      tally.ignoredValue += value;
      continue;
    }
    const lookup = lookups.get(item.id);
    const destination = persistedReconciliationDestination(item)
      ?? (lookup?.status === "EXACT_ISIN" ? lookup.recommended?.destination : null);
    const requiredInputs = lookup
      ? requiredReconciliationInputs(item, lookup)
      : ["public_match_confirmation"];
    if (requiredInputs.length > 0 || !destination || destination === "REVIEW") {
      tally.unresolvedCount += 1;
      tally.unresolvedValue += value;
      continue;
    }
    if (destination === "ALTERNATIVES") {
      tally.alternativesCount += 1;
      tally.alternativesValue += value;
    } else if (destination === "SHORT_TERM_FUND") {
      tally.debtCount += 1;
      tally.debtValue += value;
    } else {
      tally.equityCount += 1;
      tally.equityValue += value;
    }
  }
  const includedValue = tally.equityValue + tally.debtValue + tally.alternativesValue + tally.dematValue;
  tally.balanced = tally.ignoredCount === 0
    && tally.unresolvedCount === 0
    && Math.abs(tally.sourceValue - includedValue) <= 0.01;
  tally.readyToConfirm = tally.balanced;
  return tally;
}

/**
 * Compact, tenant-scoped explanation of why a run-wide apply remains locked.
 * Keep this derived from the same inputs as the tally so the UI cannot claim a
 * row is ready while the write preflight rejects the run.
 */
export function buildReconciliationBlockers(
  items: MfReconciliationItem[],
  lookups: Map<string, AmfiReconciliationLookup>,
): Array<Record<string, unknown>> {
  return items.flatMap(item => {
    const lookup = lookups.get(item.id);
    const requiredInputs = lookup
      ? requiredReconciliationInputs(item, lookup)
      : ["public_match_confirmation"];
    const reasons = [...requiredInputs];
    if (lookup?.status === "UNAVAILABLE") reasons.push("amfi_catalog_unavailable");
    if (item.resolution === "IGNORED") reasons.push("ignored");
    if (!reasons.length) return [];
    return [{
      id: item.id,
      runId: item.runId,
      sourceIndex: item.sourceIndex,
      sourceSchemeName: item.sourceSchemeName,
      sourceFolio: item.sourceFolio,
      sourceIsin: item.sourceIsin,
      assignedEntityId: item.assignedEntityId,
      matchStatus: item.matchStatus,
      resolution: item.resolution,
      sourceKind: item.sourceKind,
      requiredInputs: Array.from(new Set(reasons)),
      actionable: item.resolution !== "IGNORED" && item.sourceKind !== "DEMAT" && lookup?.status !== "UNAVAILABLE",
    }];
  });
}

async function loadAmfiLookupsForItems(
  items: MfReconciliationItem[],
): Promise<Map<string, AmfiReconciliationLookup>> {
  const byKey = new Map<string, Promise<AmfiReconciliationLookup>>();
  const itemKeys = new Map<string, string>();
  for (const item of items) {
    const key = `${normalizeMfIsin(item.sourceIsin)}::${String(item.sourceSchemeName ?? "").trim().toUpperCase()}`;
    itemKeys.set(item.id, key);
    if (!byKey.has(key)) {
      byKey.set(key, resolveAmfiReconciliationScheme({
        isin: item.sourceIsin,
        schemeName: item.sourceSchemeName,
      }));
    }
  }
  await Promise.all(byKey.values());
  const resolvedByKey = new Map<string, AmfiReconciliationLookup>();
  for (const [key, promise] of Array.from(byKey.entries())) {
    resolvedByKey.set(key, await promise);
  }
  return new Map(items.map(item => [item.id, resolvedByKey.get(itemKeys.get(item.id)!)!]));
}

async function assertItemReadyForDestination(
  item: MfReconciliationItem,
  requestedDestination: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES",
): Promise<void> {
  if (!isValidMfIsin(item.sourceIsin)) {
    throw Object.assign(new Error("Confirm a valid AMFI ISIN before applying this item"), { code: "SOURCE_INPUT_REQUIRED" });
  }
  if (!String(item.sourceFolio ?? "").trim()) {
    throw Object.assign(new Error("Confirm the folio number before applying this item"), { code: "SOURCE_INPUT_REQUIRED" });
  }
  const lookup = await resolveAmfiReconciliationScheme({
    isin: item.sourceIsin,
    schemeName: item.sourceSchemeName,
  });
  if (lookup.status === "UNAVAILABLE") {
    throw Object.assign(new Error(lookup.message), { code: "AMFI_UNAVAILABLE" });
  }
  assertItemDestinationFromLookup(item, requestedDestination, lookup);
}

export function assertItemDestinationFromLookup(
  item: MfReconciliationItem,
  requestedDestination: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES",
  lookup: AmfiReconciliationLookup,
): void {
  if (!isValidMfIsin(item.sourceIsin) || !String(item.sourceFolio ?? "").trim()) {
    throw Object.assign(new Error("Confirm the AMFI ISIN and folio before applying this item"), { code: "SOURCE_INPUT_REQUIRED" });
  }
  const confirmedIdentity = (item.sourceRawJson as any)?.publicIdentity;
  const hasBoundConfirmation = confirmedIdentity?.source === "AMFI"
    && normalizeMfIsin(confirmedIdentity.isin) === normalizeMfIsin(item.sourceIsin);
  let authoritativeDestination: AmfiReconciliationDestination | null = hasBoundConfirmation
    ? persistedReconciliationDestination(item)
    : null;
  if (!authoritativeDestination) {
    if (
      lookup.status !== "EXACT_ISIN"
      || !lookup.recommended
      || lookup.recommended.isin !== normalizeMfIsin(item.sourceIsin)
    ) {
      throw Object.assign(new Error("Confirm the public AMFI match before applying this item"), { code: "SOURCE_INPUT_REQUIRED" });
    }
    authoritativeDestination = lookup.recommended.destination;
  }
  if (!authoritativeDestination || authoritativeDestination === "REVIEW") {
    throw Object.assign(new Error("Confirm whether this scheme belongs in Equity Mutual Funds, Debt Funds or Alternatives"), { code: "SOURCE_INPUT_REQUIRED" });
  }
  if (authoritativeDestination !== requestedDestination) {
    throw Object.assign(new Error(
      authoritativeDestination === "ALTERNATIVES"
        ? "AMFI identifies a gold or commodity fund; route it to Alternatives"
        : authoritativeDestination === "SHORT_TERM_FUND"
        ? "AMFI classifies this scheme as debt; route it to Debt Funds"
        : "AMFI classifies this scheme as equity; route it to Equity Mutual Funds",
    ), { code: "SOURCE_DESTINATION_MISMATCH" });
  }
}

export function reconciliationRunLockKey(tenantId: string, runId: string): string {
  return `mf-reconciliation-run:${tenantId}:${runId}`;
}

async function acquireReconciliationRunLock(
  tx: TenantDbTx,
  tenantId: string,
  runId: string,
): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${reconciliationRunLockKey(tenantId, runId)}))`);
}

async function assertRunTallyReadyTx(
  tx: TenantDbTx,
  tenantId: string,
  runId: string,
  targetItemId: string,
  requestedDestination: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES",
  shortTermRegister = false,
): Promise<void> {
  const items = await tx.select().from(mfReconciliationItems).where(and(
    eq(mfReconciliationItems.runId, runId),
    eq(mfReconciliationItems.tenantId, tenantId),
  ));
  // Resolve against the rows selected under the run lock. Reusing a lookup
  // computed before this transaction would allow a concurrent source correction
  // to invalidate the public evidence between preflight and the holding write.
  const lookups = await loadAmfiLookupsForItems(items);
  const tally = buildReconciliationTally(items, lookups) as { readyToConfirm: boolean };
  if (!tally.readyToConfirm) {
    throw Object.assign(new Error(
      "The run changed or is incomplete. Recheck every owner, AMFI identity, folio and destination before applying.",
    ), { code: "RUN_TALLY_NOT_READY", tally });
  }
  const targetItem = items.find(item => item.id === targetItemId);
  const targetLookup = targetItem ? lookups.get(targetItem.id) : null;
  if (!targetItem || !targetLookup) {
    throw Object.assign(new Error("The reconciliation item changed; reload and review"), { code: "APPLY_STALE" });
  }
  assertItemDestinationFromLookup(targetItem, requestedDestination, targetLookup);
  if (((targetItem.sourceRawJson as any)?.publicIdentity?.register === "STF") !== shortTermRegister) {
    throw Object.assign(new Error("The destination register changed. Refresh and confirm it again."), { code: "APPLY_CONFLICT" });
  }
}

// ─── Entity advisory lock key (for MISSING target find/create serialization) ──

function entityTargetLockKey(tenantId: string, entityId: string): string {
  return `mf-recon-entity-target:${tenantId}:${entityId}`;
}

// ─── Route registration ──────────────────────────────────────────────────────

export function registerMfReconciliationRoutes(
  app: Express,
  requireAuth: (req: Request, res: Response, next: NextFunction) => void,
  getUserId: (req: Request) => string,
): void {

  // ── POST /api/mf-reconciliations/start ──────────────────────────────────
  app.post("/api/mf-reconciliations/start", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);

      const { sessionId, assignments } = req.body as {
        sessionId?: string;
        assignments?: Array<{ sourceIndex: number; entityId: string | null }>;
      };

      if (!sessionId) { res.status(400).json({ message: "sessionId required" }); return; }

      const session = getCasSession(sessionId);
      if (!session) { res.status(404).json({ message: "Parse session expired or not found" }); return; }
      if (session.tenantId !== tenantId || session.userId !== userId) {
        res.status(403).json({ message: "Session does not belong to this user/tenant" }); return;
      }

      const blockingSourceExceptions = (session.result.sourceExceptions ?? [])
        .filter(exception => exception.severity === "BLOCKING");
      if (blockingSourceExceptions.length) {
        res.status(422).json({
          message: `${blockingSourceExceptions.length} source row${blockingSourceExceptions.length === 1 ? "" : "s"} still lack a scheme name, units, or current value. Re-export the detailed MF Central statement before starting reconciliation.`,
          sourceExceptions: blockingSourceExceptions,
        });
        return;
      }

      const folios: CasMutualFund[] = session.result.mutualFunds.folios;
      const dematRows: CasDematMutualFund[] = session.result.dematMutualFunds ?? [];
      const fileHash = session.fileHash;

      // Build assignments map
      const assignmentMap = new Map<number, string | null>();
      for (const a of (assignments ?? [])) {
        assignmentMap.set(a.sourceIndex, a.entityId ?? null);
      }

      // Validate assigned entities belong to the active tenant
      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const tenantEntityIds = new Set(allTenantEntities.map(e => e.id));
      for (const [, eid] of Array.from(assignmentMap.entries())) {
        if (eid && !tenantEntityIds.has(eid)) {
          res.status(400).json({ message: `Entity ${eid} does not belong to this workspace` }); return;
        }
      }

      // Classify source-level duplicates (pure, no DB needed)
      const sourceDuplicateMap = classifySourceDuplicates(folios);

      // Everything else (duplicate check, holdings load, insert) in one transaction
      let run: MfReconciliationRun;
      let items: MfReconciliationItem[];

      try {
        ({ run, items } = await withTenantDbContext(userId, tenantId, async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cas-source:${tenantId}:${fileHash}`}))`);
          // Duplicate file check inside tx (RLS-context read)
          const [existing] = await tx.select({ id: mfReconciliationRuns.id })
            .from(mfReconciliationRuns)
            .where(and(
              eq(mfReconciliationRuns.tenantId, tenantId),
              or(
                eq(mfReconciliationRuns.sourceFileHash, fileHash),
                ...(session.legacyParsedFileHash
                  ? [eq(mfReconciliationRuns.sourceFileHash, session.legacyParsedFileHash)]
                  : []),
              ),
            ))
            .limit(1);
          if (existing) {
            throw Object.assign(
              new Error("This exact source file has already been reconciled for this workspace"),
              { code: "DUPLICATE_FILE", existingRunId: existing.id },
            );
          }

          // Load current MF holdings within the tx
          const allCurrentHoldings = await loadCurrentMfHoldings(tx, tenantId);
          const allCustodyHoldings = await loadCurrentCustodyHoldings(tx, tenantId);
          const allCurrentDebtFunds = await loadCurrentDebtFunds(tx, tenantId);

          // Build entity portfolio map within the tx
          const entityPortfolioMap = await buildEntityPortfolioMap(tx, tenantId);

          // Build item inserts with classifications
          const itemInserts: Omit<InsertMfReconciliationItem, "runId">[] = [];
          for (let i = 0; i < folios.length; i++) {
            const f = folios[i];
            const assignedEntityId = assignmentMap.get(i) ?? null;
            const dupIndexes = sourceDuplicateMap.get(i);

            let matchStatus: string;
            let currentPortfolioId: string | null = null;
            let currentSnapshotId: string | null = null;
            let currentHoldingId: string | null = null;
            let currentUnits: number | null = null;
            let currentValue: number | null = null;
            let comparisonEvidenceJson: Record<string, any>;

            if (dupIndexes !== undefined) {
              // Source duplicate: mark immediately, no holdings comparison needed
              matchStatus = "SOURCE_DUPLICATE";
              comparisonEvidenceJson = buildComparisonEvidence(
                { status: "SOURCE_DUPLICATE", matchedHoldings: [], conflictHoldings: [] },
                dupIndexes,
              );
            } else if (!assignedEntityId) {
              matchStatus = "UNMATCHED_ENTITY";
              comparisonEvidenceJson = { matchedHoldings: [], conflictHoldings: [] };
            } else if (!isValidMfIsin(f.isin)) {
              matchStatus = "MISSING";
              comparisonEvidenceJson = {
                matchedHoldings: [],
                conflictHoldings: [],
                sourceIssue: f.sourceIssue ?? "AMFI_IDENTITY_REQUIRED",
                requiredInputs: ["sourceIsin"],
              };
            } else {
              const epIds = entityPortfolioMap.get(assignedEntityId) ?? new Set<string>();
              const comparison = compareSourceToCurrentHoldings(
                f.isin,
                f.folioNo ?? null,
                f.units ?? undefined,
                f.currentValue,
                assignedEntityId,
                epIds,
                allCurrentHoldings,
              );
              const debtStatus = compareSourceToCurrentDebtFunds(
                f.isin, f.folioNo, f.units, f.currentValue, assignedEntityId,
                allCurrentDebtFunds,
              );
              if (debtStatus !== "MISSING") {
                comparison.status = comparison.matchedHoldings.length || comparison.conflictHoldings.length ||
                  ["DUPLICATE", "ENTITY_CONFLICT"].includes(debtStatus)
                  ? (debtStatus === "DUPLICATE" ? "DUPLICATE" : "ENTITY_CONFLICT")
                  : debtStatus;
              }
              matchStatus = comparison.status;
              const firstMatch = comparison.matchedHoldings[0];
              const firstConflict = comparison.conflictHoldings[0];
              currentPortfolioId = firstMatch?.portfolioId ?? firstConflict?.portfolioId ?? null;
              currentSnapshotId = firstMatch?.snapshotId ?? firstConflict?.snapshotId ?? null;
              currentHoldingId = firstMatch?.id ?? firstConflict?.id ?? null;
              currentUnits = firstMatch?.quantity ?? null;
              currentValue = firstMatch?.currentValue ?? null;
              comparisonEvidenceJson = buildComparisonEvidence(comparison);
            }

            itemInserts.push({
              tenantId,
              sourceIndex: i,
              sourceIsin: f.isin,
              sourceFolio: f.folioNo ?? null,
              sourceSchemeName: f.schemeName ?? null,
              sourceUnits: f.units ?? null,
              sourceNav: f.currentNav ?? null,
              sourceValue: f.currentValue,
              sourceAvgCost: f.avgCost ?? null,
              sourceTotalCost: f.totalCost ?? null,
              sourceRawJson: {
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
                isDebtFund: f.isDebtFund ?? false,
                sourceIssue: f.sourceIssue ?? null,
              },
              assignedEntityId,
              matchStatus,
              currentPortfolioId,
              currentSnapshotId,
              currentHoldingId,
              currentUnits,
              currentValue,
              comparisonEvidenceJson,
              resolution: "PENDING",
              reviewedByUserId: null,
              reviewedAt: null,
              appliedSnapshotId: null,
              appliedAt: null,
              appliedByUserId: null,
            });
          }

          itemInserts.push(...buildDematItemInserts(
            tenantId, dematRows, folios.length, allCustodyHoldings,
          ));

          // Compute initial run status
          const hasOpenException = itemInserts.some(it =>
            it.matchStatus !== "MATCHED" && (it.resolution === "PENDING" || it.resolution === "ASSIGNED"),
          );

          const [r] = await tx.insert(mfReconciliationRuns).values({
            tenantId,
            createdByUserId: userId,
            sessionId,
            sourceFileName: session.fileName,
            sourceFileHash: fileHash,
            sourceAsOfDate: session.result.statementDate,
            sourceHolderName: session.result.holderName,
            sourcePanNumber: session.result.panNumber,
            totalSourceRows: folios.length + dematRows.length,
            status: hasOpenException ? "PENDING" : "COMPLETE",
          } satisfies InsertMfReconciliationRun).returning();

          const [existingArchive] = await tx.select({ id: casStatementDocuments.id })
            .from(casStatementDocuments).where(and(
              eq(casStatementDocuments.tenantId, tenantId),
              eq(casStatementDocuments.fileSha256, fileHash),
            )).limit(1);
          if (!existingArchive) {
            await tx.insert(mfReconciliationDocuments).values({
              runId: r.id,
              tenantId,
              fileName: session.fileName,
              mimeType: session.mimeType,
              fileSize: session.fileData.length,
              fileHash,
              fileData: session.fileData,
            });
          }

          const withRunId = itemInserts.map(it => ({ ...it, runId: r.id }));
          const its = withRunId.length > 0
            ? await tx.insert(mfReconciliationItems).values(withRunId).returning()
            : [];

          return { run: r, items: its };
        }));
      } catch (err: any) {
        if (err?.code === "DUPLICATE_FILE") {
          // Older runs may predate source-document retention. Re-uploading the
          // same CAS repairs that audit gap without creating a second run.
          let sourceDocumentRestored = false;
          let upgradedDematRows = 0;
          await withTenantDbContext(userId, tenantId, async tx => {
            await acquireReconciliationRunLock(tx, tenantId, err.existingRunId);
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cas-source:${tenantId}:${fileHash}`}))`);
            const [existingRun] = await tx.select().from(mfReconciliationRuns).where(and(
              eq(mfReconciliationRuns.id, err.existingRunId),
              eq(mfReconciliationRuns.tenantId, tenantId),
            ));
            const [existingArchive] = await tx.select({ id: casStatementDocuments.id })
              .from(casStatementDocuments).where(and(
                eq(casStatementDocuments.tenantId, tenantId),
                eq(casStatementDocuments.fileSha256, fileHash),
              )).limit(1);
            if (existingArchive && existingRun?.sourceFileHash === fileHash) {
              sourceDocumentRestored = true;
            } else {
              const inserted = await tx.insert(mfReconciliationDocuments).values({
                runId: err.existingRunId,
                tenantId,
                fileName: session.fileName,
                mimeType: session.mimeType,
                fileSize: session.fileData.length,
                fileHash,
                fileData: session.fileData,
              }).onConflictDoNothing().returning({ id: mfReconciliationDocuments.id });
              sourceDocumentRestored = inserted.length > 0;
            }

            const existingItems = await tx.select().from(mfReconciliationItems).where(and(
              eq(mfReconciliationItems.runId, err.existingRunId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
            if (
              existingRun
              && dematRows.length > 0
              && !existingItems.some(item => item.sourceKind === "DEMAT")
            ) {
              const sourceOffset = existingItems.reduce(
                (max, item) => Math.max(max, item.sourceIndex + 1),
                0,
              );
              const dematInserts = buildDematItemInserts(
                tenantId,
                dematRows,
                sourceOffset,
                await loadCurrentCustodyHoldings(tx, tenantId),
              );
              const newItems = await tx.insert(mfReconciliationItems)
                .values(dematInserts.map(item => ({ ...item, runId: existingRun.id })))
                .returning();
              upgradedDematRows = newItems.length;
              for (const item of newItems) {
                await tx.insert(mfReconciliationEvents).values({
                  runId: existingRun.id,
                  itemId: item.id,
                  tenantId,
                  action: "AUTO_VERIFY_DEMAT",
                  actorUserId: userId,
                  beforeStateJson: null,
                  afterStateJson: {
                    sourceKind: item.sourceKind,
                    matchStatus: item.matchStatus,
                    currentHoldingId: item.currentHoldingId,
                  },
                  evidenceJson: (item.comparisonEvidenceJson ?? {}) as Record<string, any>,
                } satisfies InsertMfReconciliationEvent);
              }
              await tx.update(mfReconciliationRuns).set({
                totalSourceRows: existingRun.totalSourceRows + newItems.length,
              }).where(and(
                eq(mfReconciliationRuns.id, existingRun.id),
                eq(mfReconciliationRuns.tenantId, tenantId),
              ));
              await refreshRunStatusTx(tx, existingRun.id, tenantId);
            }
          });
          if (upgradedDematRows > 0) {
            res.json({
              message: `${upgradedDematRows} demat mutual-fund row${upgradedDematRows === 1 ? "" : "s"} added to the existing reconciliation run.`,
              existingRunId: err.existingRunId,
              sourceDocumentRestored,
              upgradedDematRows,
              run: { id: err.existingRunId },
            });
            return;
          }
          res.status(409).json({
            message: sourceDocumentRestored
              ? "This source was already reconciled. Its original PDF has now been attached to the existing run."
              : err.message,
            existingRunId: err.existingRunId,
            sourceDocumentRestored,
          });
          return;
        }
        if (err?.code === "23505") {
          res.status(409).json({ message: "This exact source file has already been reconciled for this workspace" });
          return;
        }
        throw err;
      }

      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));
      const enriched = items.map(it => enrichItem(it, entityMap));
      res.json({ run, items: enriched });
    } catch (err: any) {
      console.error("[mf-recon] start error:", err);
      res.status(500).json({ message: err.message || "Failed to start reconciliation" });
    }
  });

  // ── GET /api/mf-reconciliations ──────────────────────────────────────────
  app.get("/api/mf-reconciliations", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = getUserId(req);

      let runs: MfReconciliationRun[] = [];
      let allItems: MfReconciliationItem[] = [];
      let sourceDocuments: Array<{
        runId: string;
        fileName: string;
        mimeType: string;
        fileSize: number;
        createdAt: Date;
      }> = [];

      await withTenantDbContext(userId, tenantId, async (tx) => {
        runs = await tx.select()
          .from(mfReconciliationRuns)
          .where(eq(mfReconciliationRuns.tenantId, tenantId))
          .orderBy(desc(mfReconciliationRuns.createdAt))
          .limit(50);

        if (runs.length > 0) {
          allItems = await tx.select()
            .from(mfReconciliationItems)
            .where(and(
              inArray(mfReconciliationItems.runId, runs.map(r => r.id)),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
          sourceDocuments = await tx.select({
            runId: mfReconciliationDocuments.runId,
            fileName: mfReconciliationDocuments.fileName,
            mimeType: mfReconciliationDocuments.mimeType,
            fileSize: mfReconciliationDocuments.fileSize,
            createdAt: mfReconciliationDocuments.createdAt,
          }).from(mfReconciliationDocuments).where(and(
            inArray(mfReconciliationDocuments.runId, runs.map(r => r.id)),
            eq(mfReconciliationDocuments.tenantId, tenantId),
          ));
          const retainedRunIds = new Set(sourceDocuments.map(document => document.runId));
          const missingRuns = runs.filter(run => !retainedRunIds.has(run.id));
          if (missingRuns.length) {
            const archives = await tx.select({
              fileHash: casStatementDocuments.fileSha256,
              fileName: casStatementDocuments.fileName,
              mimeType: casStatementDocuments.mimeType,
              fileSize: casStatementDocuments.fileSize,
              createdAt: casStatementDocuments.createdAt,
            }).from(casStatementDocuments).where(and(
              eq(casStatementDocuments.tenantId, tenantId),
              inArray(casStatementDocuments.fileSha256, missingRuns.map(run => run.sourceFileHash)),
            ));
            const archiveByHash = new Map(archives.map(archive => [archive.fileHash, archive]));
            for (const run of missingRuns) {
              const archive = archiveByHash.get(run.sourceFileHash);
              if (archive) sourceDocuments.push({ runId: run.id, ...archive });
            }
          }
        }
      });

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));
      const publicLookups = await loadAmfiLookupsForItems(allItems);

      // Current and legacy MF portfolios → which entities have MF portfolios
      // (no tenant-context needed for portfolios — regular tenant predicate)
      const mfPortfolios = await withTenantDbContext(userId, tenantId, async (tx) => {
        return tx.select({ entityId: portfolios.entityId, id: portfolios.id })
          .from(portfolios)
          .where(and(
            eq(portfolios.tenantId, tenantId),
            inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES]),
          ));
      });
      const mfEntityIds = new Set<string>();
      for (const p of mfPortfolios) { if (p.entityId) mfEntityIds.add(p.entityId); }

      // Per-run summaries
      const sourceDocumentByRun = new Map(sourceDocuments.map(document => [document.runId, document]));
      const runSummaries = runs.map(run => {
        const runItems = allItems.filter(i => i.runId === run.id);
        const total = runItems.length;
        const matched = runItems.filter(i => i.matchStatus === "MATCHED").length;
        const different = runItems.filter(i => i.matchStatus === "DIFFERENT").length;
        const missing = runItems.filter(i => i.matchStatus === "MISSING").length;
        const conflict = runItems.filter(i => i.matchStatus === "ENTITY_CONFLICT").length;
        const duplicate = runItems.filter(i => i.matchStatus === "DUPLICATE").length;
        const srcDuplicate = runItems.filter(i => i.matchStatus === "SOURCE_DUPLICATE").length;
        const unmatched = runItems.filter(i => i.matchStatus === "UNMATCHED_ENTITY").length;
        const applied = runItems.filter(i => i.resolution === "APPLIED").length;
        const ignored = runItems.filter(i => i.resolution === "IGNORED").length;
        const pending = runItems.filter(i => i.resolution === "PENDING").length;
        const openExceptions = runItems.filter(i =>
          i.matchStatus !== "MATCHED" && (i.resolution === "PENDING" || i.resolution === "ASSIGNED"),
        ).length;
        const entityIds = new Set(runItems.map(i => i.assignedEntityId).filter(Boolean));
        return {
          ...run,
          holderName: run.sourceHolderName,
          statementDate: run.sourceAsOfDate,
          sourceDocument: sourceDocumentByRun.get(run.id) ?? null,
          summary: {
            total, matched, different, missing, conflict, duplicate, srcDuplicate, unmatched,
            applied, ignored, pending, openExceptions, entityCount: entityIds.size,
            tally: buildReconciliationTally(runItems, publicLookups),
            blockers: buildReconciliationBlockers(runItems, publicLookups),
          },
        };
      });

      // Entity coverage
      const entityRunMap = new Map<string, { runAt: Date; runId: string }>();
      for (const item of allItems) {
        if (!item.assignedEntityId) continue;
        const run = runs.find(r => r.id === item.runId);
        if (!run) continue;
        const existing = entityRunMap.get(item.assignedEntityId);
        if (!existing || run.createdAt > existing.runAt) {
          entityRunMap.set(item.assignedEntityId, { runAt: run.createdAt, runId: run.id });
        }
      }

      const openExceptionItems = allItems.filter(i => {
        if (i.matchStatus !== "MATCHED" && (i.resolution === "PENDING" || i.resolution === "ASSIGNED")) return true;
        const lookup = publicLookups.get(i.id);
        return Boolean(
          lookup
          && i.resolution !== "APPLIED"
          && i.resolution !== "IGNORED"
          && requiredReconciliationInputs(i, lookup).length > 0
        );
      });

      const entityOpenMap = new Map<string, number>();
      for (const item of openExceptionItems) {
        if (!item.assignedEntityId) continue;
        const latestForEntity = entityRunMap.get(item.assignedEntityId);
        if (!latestForEntity || item.runId !== latestForEntity.runId) continue;
        entityOpenMap.set(item.assignedEntityId, (entityOpenMap.get(item.assignedEntityId) ?? 0) + 1);
      }

      const entityCoverage = allTenantEntities.map(e => {
        const info = entityRunMap.get(e.id);
        return {
          entityId: e.id,
          entityName: e.name,
          hasMfPortfolio: mfEntityIds.has(e.id),
          reconciled: !!info,
          latestRunAt: info?.runAt ?? null,
          latestRunId: info?.runId ?? null,
          openExceptionCount: entityOpenMap.get(e.id) ?? 0,
        };
      });

      const coverageSummary = {
        totalEntities: allTenantEntities.length,
        mfEntities: mfEntityIds.size,
        reconciledEntities: entityRunMap.size,
        totalOpenExceptions: openExceptionItems.length,
      };

      const openExceptions = openExceptionItems.map(i => {
        const lookup = publicLookups.get(i.id)!;
        const requiredInputs = requiredReconciliationInputs(i, lookup);
        return {
          ...enrichItem(i, entityMap),
          runId: i.runId,
          publicLookup: lookup,
          requiredInputs,
          resolutionStatus: "OPEN",
        };
      });

      res.json({ runs: runSummaries, entityCoverage, coverageSummary, openExceptions });
    } catch (err: any) {
      console.error("[mf-recon] list error:", err);
      res.status(500).json({ message: err.message || "Failed to list reconciliation runs" });
    }
  });

  // ── GET /api/mf-reconciliations/:id ─────────────────────────────────────
  app.get("/api/mf-reconciliations/:id", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = getUserId(req);
      const runId = String(req.params.id);

      let run: MfReconciliationRun | undefined;
      let rawItems: MfReconciliationItem[] = [];
      let sourceDocument: {
        runId: string;
        fileName: string;
        mimeType: string;
        fileSize: number;
        createdAt: Date;
      } | null = null;

      await withTenantDbContext(userId, tenantId, async (tx) => {
        const [r] = await tx.select()
          .from(mfReconciliationRuns)
          .where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
        run = r;
        if (!r) return;

        rawItems = await tx.select()
          .from(mfReconciliationItems)
          .where(and(
            eq(mfReconciliationItems.runId, runId),
            eq(mfReconciliationItems.tenantId, tenantId),
          ))
          .orderBy(mfReconciliationItems.sourceIndex);
        const [document] = await tx.select({
          runId: mfReconciliationDocuments.runId,
          fileName: mfReconciliationDocuments.fileName,
          mimeType: mfReconciliationDocuments.mimeType,
          fileSize: mfReconciliationDocuments.fileSize,
          createdAt: mfReconciliationDocuments.createdAt,
        }).from(mfReconciliationDocuments).where(and(
          eq(mfReconciliationDocuments.runId, runId),
          eq(mfReconciliationDocuments.tenantId, tenantId),
        ));
        sourceDocument = document ?? null;
        if (!sourceDocument) {
          const [archive] = await tx.select({
            fileName: casStatementDocuments.fileName,
            mimeType: casStatementDocuments.mimeType,
            fileSize: casStatementDocuments.fileSize,
            createdAt: casStatementDocuments.createdAt,
          }).from(casStatementDocuments).where(and(
            eq(casStatementDocuments.tenantId, tenantId),
            eq(casStatementDocuments.fileSha256, r.sourceFileHash),
          )).limit(1);
          sourceDocument = archive ? { runId, ...archive } : null;
        }
      });

      if (!run) { res.status(404).json({ message: "Reconciliation run not found" }); return; }

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));
      const publicLookups = await loadAmfiLookupsForItems(rawItems);

      const items = rawItems.map(i => ({
        ...enrichItem(i, entityMap),
        publicLookup: publicLookups.get(i.id),
        requiredInputs: requiredReconciliationInputs(i, publicLookups.get(i.id)!),
      }));
      res.json({ run, sourceDocument, items, tally: buildReconciliationTally(rawItems, publicLookups) });
    } catch (err: any) {
      console.error("[mf-recon] get error:", err);
      res.status(500).json({ message: err.message || "Failed to get reconciliation run" });
    }
  });

  // ── GET /api/mf-reconciliations/:id/document ────────────────────────────
  app.get("/api/mf-reconciliations/:id/document", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = getUserId(req);
      const runId = String(req.params.id);
      const document = await withTenantDbContext(userId, tenantId, async tx => {
        const [row] = await tx.select({
          fileName: mfReconciliationDocuments.fileName,
          mimeType: mfReconciliationDocuments.mimeType,
          fileSize: mfReconciliationDocuments.fileSize,
          fileData: mfReconciliationDocuments.fileData,
        }).from(mfReconciliationDocuments).where(and(
          eq(mfReconciliationDocuments.runId, runId),
          eq(mfReconciliationDocuments.tenantId, tenantId),
        ));
        if (row) return row;
        const [run] = await tx.select({ sourceFileHash: mfReconciliationRuns.sourceFileHash })
          .from(mfReconciliationRuns).where(and(
            eq(mfReconciliationRuns.id, runId),
            eq(mfReconciliationRuns.tenantId, tenantId),
          )).limit(1);
        if (!run) return undefined;
        const [archive] = await tx.select({
          fileName: casStatementDocuments.fileName,
          mimeType: casStatementDocuments.mimeType,
          fileSize: casStatementDocuments.fileSize,
          fileData: casStatementDocuments.fileData,
        }).from(casStatementDocuments).where(and(
          eq(casStatementDocuments.tenantId, tenantId),
          eq(casStatementDocuments.fileSha256, run.sourceFileHash),
        )).limit(1);
        return archive;
      });
      if (!document) {
        res.status(404).json({ message: "The original PDF was not retained for this reconciliation run" });
        return;
      }
      // The upload route accepts PDF magic only. Never reflect a client-supplied
      // MIME type into a same-origin response.
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Length", String(document.fileSize));
      res.setHeader("Cache-Control", "private, no-store");
      const disposition = req.query.download === "true" ? "attachment" : "inline";
      res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
      res.send(document.fileData);
    } catch (err: any) {
      console.error("[mf-recon] source document error:", err);
      res.status(500).json({ message: err.message || "Failed to load source document" });
    }
  });

  // ── PATCH /api/mf-reconciliations/:runId/items/:itemId ──────────────────
  // Candidates are suggestions only; identity is always selected explicitly by
  // the reviewer and revalidated by PATCH under locks.
  app.get("/api/mf-reconciliations/:runId/items/:itemId/candidates", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = getUserId(req);
      const runId = String(req.params.runId);
      const itemId = String(req.params.itemId);
      const payload = await withTenantDbContext(userId, tenantId, async tx => {
        const [item] = await tx.select().from(mfReconciliationItems).where(and(
          eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId),
          eq(mfReconciliationItems.tenantId, tenantId),
        ));
        if (!item) throw Object.assign(new Error("Reconciliation item not found"), { code: "NOT_FOUND" });
        if (!item.assignedEntityId || item.resolution === "APPLIED" || item.resolution === "IGNORED") {
          throw Object.assign(new Error("Candidates are available only for an open assigned item"), { code: "ITEM_RESOLVED" });
        }
        const holdings = (await loadCurrentMfHoldings(tx, tenantId)).filter(h => h.entityId === item.assignedEntityId);
        const candidates: any[] = [];
        const holdingRows = holdings.length ? await tx.select().from(equityHoldings).where(inArray(equityHoldings.id, holdings.map(h => h.id))) : [];
        const holdingRowMap = new Map(holdingRows.map(row => [row.id, row]));
        const snapshotRows = holdings.length ? await tx.select({ id: snapshots.id, asOfDate: snapshots.asOfDate }).from(snapshots).where(inArray(snapshots.id, holdings.map(h => h.snapshotId))) : [];
        const snapshotMap = new Map(snapshotRows.map(row => [row.id, row]));
        const candidatePortfolios = holdings.length ? await tx.select({ id: portfolios.id, type: portfolios.type })
          .from(portfolios).where(and(eq(portfolios.tenantId, tenantId), inArray(portfolios.id, holdings.map(h => h.portfolioId)))) : [];
        const candidatePortfolioTypes = new Map(candidatePortfolios.map(p => [p.id, p.type]));
        for (const holding of holdings) {
          const row = holdingRowMap.get(holding.id);
          if (!row) continue;
          const snap = snapshotMap.get(holding.snapshotId);
          candidates.push({
            targetKind: candidatePortfolioTypes.get(holding.portfolioId) === "ALTERNATIVES" ? "ALTERNATIVE_HOLDING" : "MF_HOLDING", targetId: holding.id, name: row.companyName,
            entity: item.assignedEntityId, units: holding.quantity, value: holding.currentValue,
            nav: row.marketPrice, ISIN: holding.isin, folio: holding.accountId,
            exactIdentity: holdingKey(holding.isin, holding.accountId) === holdingKey(item.sourceIsin, item.sourceFolio), currentAsOfDate: snap?.asOfDate ?? null,
            currentDate: snap?.asOfDate ?? null,
            matchReasons: candidateMatchReasons(item.sourceSchemeName, item.sourceUnits, row.companyName, holding.quantity),
          });
        }
        const debts = await tx.select().from(debtFunds).where(and(
          eq(debtFunds.tenantId, tenantId), eq(debtFunds.entityId, item.assignedEntityId),
        ));
        for (const fund of debts) candidates.push({
          targetKind: "SHORT_TERM_FUND", targetId: fund.id, name: fund.fundName,
          entity: item.assignedEntityId, units: fund.units, value: fund.currentValue,
          nav: fund.nav, ISIN: fund.sourceIsin, folio: fund.sourceFolio,
          exactIdentity: holdingKey(fund.sourceIsin, fund.sourceFolio) === holdingKey(item.sourceIsin, item.sourceFolio), currentUpdatedAt: fund.updatedAt,
          currentDate: fund.sourceAsOfDate ?? fund.updatedAt,
          matchReasons: candidateMatchReasons(item.sourceSchemeName, item.sourceUnits, fund.fundName, fund.units),
        });
        const [owner] = await tx.select().from(entities).where(and(eq(entities.id, item.assignedEntityId), eq(entities.tenantId, tenantId)));
        const shortTerms = owner ? await tx.select().from(equityLineHoldings).where(and(
          eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"), eq(equityLineHoldings.entityName, owner.name),
        )) : [];
        for (const fund of shortTerms) candidates.push({
          targetKind: "STF_HOLDING", targetId: fund.id, name: fund.name, entity: item.assignedEntityId,
          units: fund.quantity, value: fund.currentValue, nav: fund.marketPrice, ISIN: fund.isin,
          folio: (fund.rawRowJson as any)?.accountId || (fund.rawRowJson as any)?.folioNo,
          currentDate: (fund.rawRowJson as any)?.asOfDate,
          exactIdentity: holdingKey(fund.isin, (fund.rawRowJson as any)?.accountId || (fund.rawRowJson as any)?.folioNo) === holdingKey(item.sourceIsin, item.sourceFolio),
          matchReasons: candidateMatchReasons(item.sourceSchemeName, item.sourceUnits, fund.name, fund.quantity),
        });
        candidates.sort((a, b) => {
          const score = (c: any) => (c.exactIdentity ? 8 : 0) + (c.matchReasons.includes("normalized_scheme_name") ? 4 : 0) + (c.matchReasons.includes("close_units") ? 2 : 0);
          return score(b) - score(a) || String(a.name).localeCompare(String(b.name));
        });
        return { item, candidates };
      });
      const publicLookup = await resolveAmfiReconciliationScheme({
        isin: payload.item.sourceIsin,
        schemeName: payload.item.sourceSchemeName,
      });
      res.json({
        ...payload,
        publicLookup,
        requiredInputs: requiredReconciliationInputs(payload.item, publicLookup),
        confirmedIdentity: (payload.item.sourceRawJson as any)?.publicIdentity ?? null,
      });
    } catch (err: any) {
      if (err?.code === "NOT_FOUND") { res.status(404).json({ message: err.message }); return; }
      if (err?.code === "ITEM_RESOLVED") { res.status(409).json({ message: err.message }); return; }
      console.error("[mf-recon] candidates error:", err);
      res.status(500).json({ message: err.message || "Failed to load candidates" });
    }
  });

  app.patch("/api/mf-reconciliations/:runId/items/:itemId", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const runId = String(req.params.runId);
      const itemId = String(req.params.itemId);
      let {
        action,
        entityId: bodyEntityId,
        entityName: bodyEntityName,
        targetKind,
        targetId,
        destination,
        sourceIsin,
        sourceFolio,
        schemeCode,
        register,
      } = req.body as {
        action: "ASSIGN" | "IGNORE" | "APPLY" | "LINK_EXISTING" | "ADD_NEW" | "UPDATE_EXISTING" | "CONFIRM_SOURCE";
        entityId?: string;
        entityName?: string;
        targetKind?: "MF_HOLDING" | "SHORT_TERM_FUND" | "ALTERNATIVE_HOLDING" | "STF_HOLDING";
        register?: "STF";
        targetId?: string;
        destination?: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES";
        sourceIsin?: string;
        sourceFolio?: string;
        schemeCode?: string;
      };

      if (!action || !["ASSIGN", "IGNORE", "APPLY", "LINK_EXISTING", "ADD_NEW", "UPDATE_EXISTING", "CONFIRM_SOURCE"].includes(action)) {
        res.status(400).json({ message: "Invalid reconciliation action" }); return;
      }
      const requestedAction = action;
      if (register !== undefined && (register !== "STF" || destination !== "SHORT_TERM_FUND")) {
        res.status(400).json({ message: "Short Term Funds requires the debt-fund destination and STF register." }); return;
      }

      const sourceKind = await withTenantDbContext(userId, tenantId, async tx => {
        const [item] = await tx.select({ sourceKind: mfReconciliationItems.sourceKind })
          .from(mfReconciliationItems)
          .where(and(
            eq(mfReconciliationItems.id, itemId),
            eq(mfReconciliationItems.runId, runId),
            eq(mfReconciliationItems.tenantId, tenantId),
          ));
        return item?.sourceKind;
      });
      if (!sourceKind) {
        res.status(404).json({ message: "Reconciliation item not found" }); return;
      }
      if (sourceKind === "DEMAT") {
        res.status(409).json({
          message: "Demat rows are read-only evidence. Re-import a current custody statement for the same client account to resolve this exception.",
        });
        return;
      }

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));

      if (["APPLY", "LINK_EXISTING", "ADD_NEW", "UPDATE_EXISTING"].includes(action)) {
        const requestedDestination =
          action === "LINK_EXISTING"
            ? (targetKind === "ALTERNATIVE_HOLDING" ? "ALTERNATIVES" : targetKind === "SHORT_TERM_FUND" || targetKind === "STF_HOLDING" ? "SHORT_TERM_FUND" : targetKind === "MF_HOLDING" ? "MUTUAL_FUND" : null)
            : action === "ADD_NEW"
              ? destination ?? null
              : destination ?? "MUTUAL_FUND";
        if (requestedDestination === "MUTUAL_FUND" || requestedDestination === "SHORT_TERM_FUND" || requestedDestination === "ALTERNATIVES") {
          const { item, runItems } = await withTenantDbContext(userId, tenantId, async tx => {
            const [row] = await tx.select().from(mfReconciliationItems).where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
            const rows = await tx.select().from(mfReconciliationItems).where(and(
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
            return { item: row, runItems: rows };
          });
          if (!item) { res.status(404).json({ message: "Reconciliation item not found" }); return; }
          if (((item.sourceRawJson as any)?.publicIdentity?.register === "STF") !== (register === "STF" || targetKind === "STF_HOLDING")) {
            res.status(409).json({ message: "Confirm the selected destination register before applying." }); return;
          }
          await assertItemReadyForDestination(item, requestedDestination);
          const lookups = await loadAmfiLookupsForItems(runItems);
          const tally = buildReconciliationTally(runItems, lookups) as { readyToConfirm: boolean };
          if (!tally.readyToConfirm) {
            res.status(409).json({
              message: "Complete every owner, ISIN, folio and destination first. Equity Mutual Funds, Debt Funds and Alternatives must reproduce the MF Central source total before anything is applied.",
              tally,
            }); return;
          }
        }
      }

      // ── CONFIRM SOURCE IDENTITY + DESTINATION ───────────────────────────
      if (action === "CONFIRM_SOURCE") {
        const normalizedIsin = normalizeMfIsin(sourceIsin);
        const normalizedFolio = String(sourceFolio ?? "").trim();
        if (!isValidMfIsin(normalizedIsin)) {
          res.status(400).json({ message: "Enter a valid 12-character Indian mutual-fund ISIN beginning with INF" }); return;
        }
        if (!normalizedFolio) {
          res.status(400).json({ message: "Folio number is required to establish the investment identity" }); return;
        }
        if (destination !== "MUTUAL_FUND" && destination !== "SHORT_TERM_FUND" && destination !== "ALTERNATIVES") {
          res.status(400).json({ message: "Choose Equity Mutual Funds, Debt Funds or Alternatives" }); return;
        }

        let currentItem: MfReconciliationItem | undefined;
        await withTenantDbContext(userId, tenantId, async tx => {
          [currentItem] = await tx.select().from(mfReconciliationItems).where(and(
            eq(mfReconciliationItems.id, itemId),
            eq(mfReconciliationItems.runId, runId),
            eq(mfReconciliationItems.tenantId, tenantId),
          ));
        });
        if (!currentItem) { res.status(404).json({ message: "Reconciliation item not found" }); return; }
        if (currentItem.resolution === "APPLIED" || currentItem.resolution === "IGNORED") {
          res.status(409).json({ message: "This reconciliation item has already been resolved" }); return;
        }

        const publicLookup = await resolveAmfiReconciliationScheme({
          isin: normalizedIsin,
          schemeName: currentItem.sourceSchemeName,
        });
        if (publicLookup.status === "UNAVAILABLE") {
          res.status(503).json({ message: publicLookup.message }); return;
        }
        const publicCandidate = publicLookup.candidates.find(candidate =>
          candidate.isin === normalizedIsin && (!schemeCode || candidate.schemeCode === schemeCode),
        ) ?? null;
        if (!publicCandidate) {
          res.status(400).json({
            message: "The selected ISIN is not present in the current public AMFI scheme master",
            publicLookup,
          }); return;
        }
        if (publicCandidate.destination !== "REVIEW" && publicCandidate.destination !== destination) {
          res.status(400).json({
            message: publicCandidate.destination === "ALTERNATIVES"
              ? "AMFI identifies a gold or commodity fund; route it to Alternatives"
              : publicCandidate.destination === "SHORT_TERM_FUND"
              ? "AMFI classifies this scheme as debt; route it to Debt Funds"
              : "AMFI classifies this scheme as equity; route it to Equity Mutual Funds",
          }); return;
        }

        let result: MfReconciliationItem;
        await withTenantDbContext(userId, tenantId, async tx => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          const [run] = await tx.select({ id: mfReconciliationRuns.id }).from(mfReconciliationRuns).where(and(
            eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId),
          ));
          const [item] = await tx.select().from(mfReconciliationItems).where(and(
            eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId),
            eq(mfReconciliationItems.tenantId, tenantId),
          ));
          if (!run || !item) throw Object.assign(new Error("Reconciliation run or item not found"), { code: "NOT_FOUND" });
          if (item.resolution === "APPLIED" || item.resolution === "IGNORED") {
            throw Object.assign(new Error("This reconciliation item has already been resolved"), { code: "ITEM_RESOLVED" });
          }
          const beforeState = {
            sourceIsin: item.sourceIsin,
            sourceFolio: item.sourceFolio,
            matchStatus: item.matchStatus,
            sourceRawJson: item.sourceRawJson,
          };
          const candidateItem = { ...item, sourceIsin: normalizedIsin, sourceFolio: normalizedFolio };
          const freshPatch = await compareItemTx(tx, tenantId, candidateItem, await loadCurrentMfHoldings(tx, tenantId));
          const sourceRawJson = {
            ...((item.sourceRawJson ?? {}) as Record<string, any>),
            isin: normalizedIsin,
            folioNo: normalizedFolio,
            reconciliationDestination: destination,
            publicIdentity: {
              source: "AMFI",
              schemeCode: publicCandidate.schemeCode,
              schemeName: publicCandidate.schemeName,
              navName: publicCandidate.navName,
              category: publicCandidate.category,
              isin: publicCandidate.isin,
              isinVariant: publicCandidate.isinVariant,
              destination,
              ...(register === "STF" ? { register: "STF" } : {}),
              confidence: publicCandidate.confidence,
              confirmedByUserId: userId,
              confirmedAt: new Date().toISOString(),
            },
          };
          const [updated] = await tx.update(mfReconciliationItems).set({
            sourceIsin: normalizedIsin,
            sourceFolio: normalizedFolio,
            sourceRawJson,
            matchStatus: freshPatch.matchStatus,
            currentPortfolioId: freshPatch.currentPortfolioId,
            currentSnapshotId: freshPatch.currentSnapshotId,
            currentHoldingId: freshPatch.currentHoldingId,
            currentUnits: freshPatch.currentUnits,
            currentValue: freshPatch.currentValue,
            comparisonEvidenceJson: freshPatch.comparisonEvidenceJson,
            resolution: item.assignedEntityId ? "ASSIGNED" : "PENDING",
            reviewedByUserId: userId,
            reviewedAt: new Date(),
          } as any).where(and(
            eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId),
            eq(mfReconciliationItems.tenantId, tenantId),
          )).returning();
          if (!updated) throw Object.assign(new Error("Reconciliation item changed; reload and review"), { code: "APPLY_STALE" });
          await tx.insert(mfReconciliationEvents).values({
            runId,
            itemId,
            tenantId,
            action: "CONFIRM_SOURCE",
            actorUserId: userId,
            beforeStateJson: beforeState,
            afterStateJson: {
              sourceIsin: updated.sourceIsin,
              sourceFolio: updated.sourceFolio,
              matchStatus: updated.matchStatus,
              publicIdentity: sourceRawJson.publicIdentity,
            },
            evidenceJson: { publicLookup, selectedCandidate: publicCandidate },
          } satisfies InsertMfReconciliationEvent);
          await refreshRunStatusTx(tx, runId, tenantId);
          result = updated;
        });
        res.json(enrichItem(result!, entityMap));
        return;
      }

      // ── ASSIGN ──────────────────────────────────────────────────────────
      if (action === "ASSIGN") {
        let newEntityId = bodyEntityId ?? null;
        const newEntityName = typeof bodyEntityName === "string" ? bodyEntityName.trim() : "";
        if (newEntityId && newEntityName) {
          res.status(400).json({ message: "Provide either entityId or entityName, not both" }); return;
        }
        if (newEntityName.length > 200) {
          res.status(400).json({ message: "Entity name must be 200 characters or fewer" }); return;
        }
        if (newEntityId && !allTenantEntities.find(e => e.id === newEntityId)) {
          res.status(400).json({ message: `Entity ${newEntityId} does not belong to this workspace` }); return;
        }

        let result: MfReconciliationItem;
        let createdEntityName: string | null = null;

        await withTenantDbContext(userId, tenantId, async (tx) => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          // Re-select item inside tx
          const [item] = await tx.select()
            .from(mfReconciliationItems)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
          if (!item) throw Object.assign(new Error("Reconciliation item not found"), { code: "NOT_FOUND" });
          if (item.resolution === "APPLIED") {
            throw Object.assign(new Error("Applied reconciliation items cannot be reassigned"), { code: "ITEM_RESOLVED" });
          }

          // Verify run belongs to tenant
          const [run] = await tx.select({ id: mfReconciliationRuns.id })
            .from(mfReconciliationRuns)
            .where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          if (!run) throw Object.assign(new Error("Reconciliation run not found"), { code: "NOT_FOUND" });

          // Create-and-assign is a single transaction. If assignment fails,
          // the new entity is rolled back instead of leaving an orphan behind.
          if (newEntityName) {
            const [createdEntity] = await tx.insert(entities).values({
              name: newEntityName,
              userId,
              tenantId,
            }).returning({ id: entities.id, name: entities.name });
            newEntityId = createdEntity.id;
            createdEntityName = createdEntity.name;
          }

          const allCurrentHoldings = await loadCurrentMfHoldings(tx, tenantId);
          const patch = item.matchStatus === "SOURCE_DUPLICATE"
            ? {
                matchStatus: "SOURCE_DUPLICATE",
                currentPortfolioId: item.currentPortfolioId,
                currentSnapshotId: item.currentSnapshotId,
                currentHoldingId: item.currentHoldingId,
                currentUnits: item.currentUnits,
                currentValue: item.currentValue,
                comparisonEvidenceJson: (item.comparisonEvidenceJson ?? {
                  matchedHoldings: [],
                  conflictHoldings: [],
                }) as Record<string, any>,
                _comparison: {
                  status: "SOURCE_DUPLICATE" as const,
                  matchedHoldings: [],
                  conflictHoldings: [],
                },
              }
            : await compareItemTx(tx, tenantId, { ...item, assignedEntityId: newEntityId }, allCurrentHoldings);

          const beforeState = { assignedEntityId: item.assignedEntityId, matchStatus: item.matchStatus, resolution: item.resolution };

          const [updated] = await tx.update(mfReconciliationItems)
            .set({
              assignedEntityId: newEntityId,
              resolution: "ASSIGNED",
              reviewedByUserId: userId,
              reviewedAt: new Date(),
              matchStatus: patch.matchStatus,
              currentPortfolioId: patch.currentPortfolioId,
              currentSnapshotId: patch.currentSnapshotId,
              currentHoldingId: patch.currentHoldingId,
              currentUnits: patch.currentUnits,
              currentValue: patch.currentValue,
              comparisonEvidenceJson: patch.comparisonEvidenceJson,
            } as any)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ))
            .returning();

          await tx.insert(mfReconciliationEvents).values({
            runId,
            itemId,
            tenantId,
            action: "ASSIGN",
            actorUserId: userId,
            beforeStateJson: beforeState,
            afterStateJson: { assignedEntityId: newEntityId, matchStatus: patch.matchStatus, resolution: "ASSIGNED" },
            evidenceJson: patch.comparisonEvidenceJson,
          } satisfies InsertMfReconciliationEvent);

          await refreshRunStatusTx(tx, runId, tenantId);
          result = updated;
        });

        if (newEntityId && createdEntityName) entityMap.set(newEntityId, createdEntityName);
        res.json(enrichItem(result!, entityMap));
        return;
      }

      // ── IGNORE ──────────────────────────────────────────────────────────
      if (action === "IGNORE") {
        let result: MfReconciliationItem;

        await withTenantDbContext(userId, tenantId, async (tx) => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          const [item] = await tx.select()
            .from(mfReconciliationItems)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
          if (!item) throw Object.assign(new Error("Reconciliation item not found"), { code: "NOT_FOUND" });
          if (item.resolution === "APPLIED") {
            throw Object.assign(new Error("Applied reconciliation items cannot be ignored"), { code: "ITEM_RESOLVED" });
          }

          const [run] = await tx.select({ id: mfReconciliationRuns.id })
            .from(mfReconciliationRuns)
            .where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          if (!run) throw Object.assign(new Error("Reconciliation run not found"), { code: "NOT_FOUND" });

          const beforeState = { matchStatus: item.matchStatus, resolution: item.resolution };

          const [updated] = await tx.update(mfReconciliationItems)
            .set({ resolution: "IGNORED", reviewedByUserId: userId, reviewedAt: new Date() } as any)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ))
            .returning();

          await tx.insert(mfReconciliationEvents).values({
            runId,
            itemId,
            tenantId,
            action: "IGNORE",
            actorUserId: userId,
            beforeStateJson: beforeState,
            afterStateJson: { matchStatus: item.matchStatus, resolution: "IGNORED" },
            evidenceJson: (item.comparisonEvidenceJson ?? {}) as Record<string, any>,
          } satisfies InsertMfReconciliationEvent);

          await refreshRunStatusTx(tx, runId, tenantId);
          result = updated;
        });

        res.json(enrichItem(result!, entityMap));
        return;
      }

      if ((action === "ADD_NEW" && register === "STF") || (action === "LINK_EXISTING" && targetKind === "STF_HOLDING")) {
        if (action === "LINK_EXISTING" && !targetId) { res.status(400).json({ message: "Select the Short Term Fund to link." }); return; }
        const result = await withTenantDbContext(userId, tenantId, async tx => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          await assertRunTallyReadyTx(tx, tenantId, runId, itemId, "SHORT_TERM_FUND", true);
          const [run] = await tx.select().from(mfReconciliationRuns).where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          const [item] = await tx.select().from(mfReconciliationItems).where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId), eq(mfReconciliationItems.tenantId, tenantId)));
          if (!run || !item) throw new Error("Reconciliation item not found.");
          await applyMfShortTermRegister(tx, tenantId, userId, run, item, action === "LINK_EXISTING" ? targetId : undefined,
            () => loadCurrentMfHoldings(tx, tenantId));
          await refreshRunStatusTx(tx, runId, tenantId);
          return { ...item, resolution: "APPLIED" };
        });
        res.json(enrichItem(result, entityMap)); return;
      }

      // Explicit candidate linking. This is intentionally separate from legacy
      // APPLY: a name/units suggestion never chooses a row implicitly.
      if (action === "LINK_EXISTING") {
        if (!targetId || !targetKind || !["MF_HOLDING", "SHORT_TERM_FUND", "ALTERNATIVE_HOLDING"].includes(targetKind)) {
          res.status(400).json({ message: "LINK_EXISTING requires targetKind and targetId" }); return;
        }
        let result: MfReconciliationItem;
        await withTenantDbContext(userId, tenantId, async tx => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          await assertRunTallyReadyTx(
            tx,
            tenantId,
            runId,
            itemId,
            targetKind === "ALTERNATIVE_HOLDING" ? "ALTERNATIVES" : targetKind === "SHORT_TERM_FUND" ? "SHORT_TERM_FUND" : "MUTUAL_FUND",
          );
          const [run] = await tx.select().from(mfReconciliationRuns).where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          const [item] = await tx.select().from(mfReconciliationItems).where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId), eq(mfReconciliationItems.tenantId, tenantId)));
          if (!run || !item) throw Object.assign(new Error("Reconciliation run or item not found"), { code: "NOT_FOUND" });
          if (!item.assignedEntityId) throw Object.assign(new Error("Cannot link without an assigned entity"), { code: "APPLY_NO_ENTITY" });
          if (item.resolution === "APPLIED" || item.resolution === "IGNORED") throw Object.assign(new Error("This reconciliation item has already been resolved"), { code: "ITEM_RESOLVED" });
          if (item.matchStatus === "SOURCE_DUPLICATE" || item.matchStatus === "MATCHED") throw Object.assign(new Error("This item cannot be linked"), { code: "APPLY_MATCHED" });
          const beforeState = { matchStatus: item.matchStatus, resolution: item.resolution, targetKind, targetId };
          let appliedSnapshotId: string | null = null;
          let debtAudit: any = null;
          if (targetKind === "MF_HOLDING" || targetKind === "ALTERNATIVE_HOLDING") {
            const currents = await loadCurrentMfHoldings(tx, tenantId);
            const target = currents.find(h => h.id === targetId && h.entityId === item.assignedEntityId);
            if (!target) throw Object.assign(new Error("Selected MF holding is not a current holding of the assigned entity"), { code: "APPLY_CONFLICT" });
            // deterministic portfolio locks precede tenant snapshot lock
            const portfolioRows = await tx.select({ id: portfolios.id }).from(portfolios).where(and(eq(portfolios.tenantId, tenantId), inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES])));
            for (const p of portfolioRows.map(x => x.id).sort()) await acquirePortfolioWriteLock(tx, tenantId, p);
            await acquireTenantMfSnapshotWriteLock(tx, tenantId);
            await acquireReconciliationInvestmentIdentityLock(tx, tenantId, item);
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${positionIdentityLockKey(tenantId, item.sourceIsin, item.sourceFolio)}))`);
            const live = await loadCurrentMfHoldings(tx, tenantId);
            const lockedTarget = live.find(h => h.id === targetId && h.entityId === item.assignedEntityId);
            if (!lockedTarget) throw Object.assign(new Error("Selected MF holding changed; reload candidates"), { code: "APPLY_STALE" });
            const [targetPortfolio] = await tx.select().from(portfolios).where(and(eq(portfolios.id, lockedTarget.portfolioId), eq(portfolios.tenantId, tenantId)));
            if ((targetPortfolio?.type === "ALTERNATIVES") !== (targetKind === "ALTERNATIVE_HOLDING")) {
              throw Object.assign(new Error("Selected holding does not belong to the confirmed destination"), { code: "SOURCE_DESTINATION_MISMATCH" });
            }
            const exactElsewhere = live.some(h => h.id !== targetId && holdingKey(h.isin, h.accountId) === holdingKey(item.sourceIsin, item.sourceFolio));
            const debtExact = await tx.select({ id: debtFunds.id }).from(debtFunds).where(and(eq(debtFunds.tenantId, tenantId), sql`upper(trim(${debtFunds.sourceIsin})) = upper(trim(${item.sourceIsin})) and upper(trim(coalesce(${debtFunds.sourceFolio}, ''))) = upper(trim(${item.sourceFolio ?? ""}))`));
            if (exactElsewhere || debtExact.length) throw Object.assign(new Error("Exact source identity already exists in another position"), { code: "APPLY_CONFLICT" });
            const latest = await getLatestPortfolioSnapshot(tx, lockedTarget.portfolioId);
            if (!latest) throw new Error("Selected MF holding has no current snapshot");
            assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, [latest.asOfDate]);
            const old = await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, latest.id));
            const effectiveOld = await overlayHoldingRows(tx, tenantId, "equity_holding", old);
            const [snap] = await tx.insert(snapshots).values({ portfolioId: lockedTarget.portfolioId, asOfDate: run.sourceAsOfDate!, sourceName: "MF Reconciliation Link", evidenceKind: "MF_CENTRAL_RECONCILIATION", totalValue: null }).returning();
            let total = 0;
            for (const h of effectiveOld) {
              const data: any = successorEquityHoldingData(h, snap.id);
              if (h.id === targetId) Object.assign(data, { isin: item.sourceIsin, accountId: item.sourceFolio, quantity: item.sourceUnits ?? h.quantity, currentValue: item.sourceValue ?? h.currentValue, marketPrice: item.sourceNav ?? h.marketPrice, avgCost: item.sourceAvgCost ?? h.avgCost, purchaseValue: item.sourceTotalCost ?? h.purchaseValue, rawRowJson: { ...((h.rawRowJson as any) ?? {}), isin: item.sourceIsin, folioNo: item.sourceFolio, reconciledFrom: item.id } });
              total += data.currentValue ?? 0; await tx.insert(equityHoldings).values(data);
            }
            await tx.update(snapshots).set({ totalValue: total }).where(eq(snapshots.id, snap.id));
            appliedSnapshotId = snap.id;
          } else {
            const [fund] = await tx.select().from(debtFunds).where(and(eq(debtFunds.id, targetId), eq(debtFunds.tenantId, tenantId), eq(debtFunds.entityId, item.assignedEntityId)));
            if (!fund) throw Object.assign(new Error("Selected short-term fund does not belong to the assigned entity"), { code: "APPLY_CONFLICT" });
            await acquireReconciliationInvestmentIdentityLock(tx, tenantId, item);
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${positionIdentityLockKey(tenantId, item.sourceIsin, item.sourceFolio)}))`);
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`mf-recon-debt-fund:${tenantId}:${targetId}`}))`);
            const currentDates = await loadLatestMfSnapshotDatesForEntity(tx, tenantId, item.assignedEntityId);
            assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, [fund.sourceAsOfDate, ...currentDates]);
            const mfExact = (await loadCurrentMfHoldings(tx, tenantId)).some(h => holdingKey(h.isin, h.accountId) === holdingKey(item.sourceIsin, item.sourceFolio));
            const debtExact = await tx.select({ id: debtFunds.id }).from(debtFunds).where(and(eq(debtFunds.tenantId, tenantId), sql`upper(trim(${debtFunds.sourceIsin})) = upper(trim(${item.sourceIsin})) and upper(trim(coalesce(${debtFunds.sourceFolio}, ''))) = upper(trim(${item.sourceFolio ?? ""}))`));
            if (mfExact || debtExact.some(d => d.id !== targetId)) throw Object.assign(new Error("Exact source identity already exists in another position"), { code: "APPLY_CONFLICT" });
            const [debtUpdated] = await tx.update(debtFunds).set({ sourceIsin: item.sourceIsin, sourceFolio: item.sourceFolio, sourceAsOfDate: run.sourceAsOfDate, reconciliationProvenance: { reconciliationItemId: item.id, runId }, units: item.sourceUnits ?? fund.units, currentValue: item.sourceValue ?? fund.currentValue, nav: item.sourceNav ?? fund.nav, investedAmount: deriveDebtInvestedAmount(item.sourceTotalCost, item.sourceAvgCost, item.sourceUnits, fund.investedAmount), updatedAt: new Date() }).where(and(eq(debtFunds.id, targetId), eq(debtFunds.tenantId, tenantId), eq(debtFunds.entityId, item.assignedEntityId))).returning();
            if (!debtUpdated) throw Object.assign(new Error("Selected short-term fund changed; reload candidates"), { code: "APPLY_STALE" });
            debtAudit = { before: { id: fund.id, entityId: fund.entityId, sourceIsin: fund.sourceIsin, sourceFolio: fund.sourceFolio, sourceAsOfDate: fund.sourceAsOfDate, reconciliationProvenance: fund.reconciliationProvenance, units: fund.units, currentValue: fund.currentValue, nav: fund.nav, investedAmount: fund.investedAmount, updatedAt: fund.updatedAt }, after: { id: debtUpdated.id, entityId: debtUpdated.entityId, sourceIsin: debtUpdated.sourceIsin, sourceFolio: debtUpdated.sourceFolio, sourceAsOfDate: debtUpdated.sourceAsOfDate, reconciliationProvenance: debtUpdated.reconciliationProvenance, units: debtUpdated.units, currentValue: debtUpdated.currentValue, nav: debtUpdated.nav, investedAmount: debtUpdated.investedAmount, updatedAt: debtUpdated.updatedAt } };
          }
          const [updated] = await tx.update(mfReconciliationItems).set({ resolution: "APPLIED", appliedSnapshotId, appliedAt: new Date(), appliedByUserId: userId, reviewedByUserId: userId, reviewedAt: new Date() } as any).where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId), eq(mfReconciliationItems.tenantId, tenantId))).returning();
          if (!updated) throw Object.assign(new Error("Reconciliation item changed; reload and review"), { code: "APPLY_STALE" });
          await tx.insert(mfReconciliationEvents).values({ runId, itemId, tenantId, action: "LINK_EXISTING", actorUserId: userId, beforeStateJson: { ...beforeState, debtFund: debtAudit?.before }, afterStateJson: { resolution: "APPLIED", targetKind, targetId, appliedSnapshotId, debtFund: debtAudit?.after }, evidenceJson: { selectedTarget: { targetKind, targetId }, debtFund: debtAudit } } satisfies InsertMfReconciliationEvent);
          await refreshRunStatusTx(tx, runId, tenantId); result = updated;
        });
        res.json(enrichItem(result!, entityMap)); return;
      }

      if (action === "ADD_NEW" && destination === "SHORT_TERM_FUND") {
        let result: MfReconciliationItem;
        await withTenantDbContext(userId, tenantId, async tx => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          await assertRunTallyReadyTx(tx, tenantId, runId, itemId, "SHORT_TERM_FUND");
          const [run] = await tx.select().from(mfReconciliationRuns).where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          const [item] = await tx.select().from(mfReconciliationItems).where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId), eq(mfReconciliationItems.tenantId, tenantId)));
          if (!run || !item) throw Object.assign(new Error("Reconciliation run or item not found"), { code: "NOT_FOUND" });
          if (!item.assignedEntityId || item.matchStatus !== "MISSING") throw Object.assign(new Error("ADD_NEW requires a MISSING item with an assigned entity"), { code: "APPLY_CONFLICT" });
          if (item.resolution === "APPLIED" || item.resolution === "IGNORED") throw Object.assign(new Error("This reconciliation item has already been resolved"), { code: "ITEM_RESOLVED" });
          await acquireReconciliationInvestmentIdentityLock(tx, tenantId, item);
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${positionIdentityLockKey(tenantId, item.sourceIsin, item.sourceFolio)}))`);
          assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, await loadLatestMfSnapshotDatesForEntity(tx, tenantId, item.assignedEntityId));
          const exactMf = (await loadCurrentMfHoldings(tx, tenantId)).some(h => holdingKey(h.isin, h.accountId) === holdingKey(item.sourceIsin, item.sourceFolio));
          const exactDebt = await tx.select({ id: debtFunds.id }).from(debtFunds).where(and(eq(debtFunds.tenantId, tenantId), sql`upper(trim(${debtFunds.sourceIsin})) = upper(trim(${item.sourceIsin})) and upper(trim(coalesce(${debtFunds.sourceFolio}, ''))) = upper(trim(${item.sourceFolio ?? ""}))`));
          if (exactMf || exactDebt.length) throw Object.assign(new Error("Exact source identity already exists"), { code: "APPLY_CONFLICT" });
          const [newDebt] = await tx.insert(debtFunds).values({ tenantId, userId, entityId: item.assignedEntityId, fundName: item.sourceSchemeName ?? item.sourceIsin, category: "Short Term Funds", investedAmount: deriveDebtInvestedAmount(item.sourceTotalCost, item.sourceAvgCost, item.sourceUnits, item.sourceValue), currentValue: item.sourceValue ?? 0, units: item.sourceUnits, nav: item.sourceNav, sourceIsin: item.sourceIsin, sourceFolio: item.sourceFolio, sourceAsOfDate: run.sourceAsOfDate, reconciliationProvenance: { reconciliationItemId: item.id, runId } }).returning();
          if (!newDebt) throw new Error("Failed to create short-term fund");
          const [updated] = await tx.update(mfReconciliationItems).set({ resolution: "APPLIED", appliedAt: new Date(), appliedByUserId: userId, reviewedByUserId: userId, reviewedAt: new Date() } as any).where(and(eq(mfReconciliationItems.id, itemId), eq(mfReconciliationItems.runId, runId), eq(mfReconciliationItems.tenantId, tenantId))).returning();
          if (!updated) throw Object.assign(new Error("Reconciliation item changed; reload and review"), { code: "APPLY_STALE" });
          const newDebtAudit = { id: newDebt.id, entityId: newDebt.entityId, sourceIsin: newDebt.sourceIsin, sourceFolio: newDebt.sourceFolio, sourceAsOfDate: newDebt.sourceAsOfDate, reconciliationProvenance: newDebt.reconciliationProvenance, units: newDebt.units, currentValue: newDebt.currentValue, nav: newDebt.nav, investedAmount: newDebt.investedAmount, updatedAt: newDebt.updatedAt };
          await tx.insert(mfReconciliationEvents).values({ runId, itemId, tenantId, action: "ADD_NEW", actorUserId: userId, beforeStateJson: { resolution: item.resolution, debtFund: null }, afterStateJson: { resolution: "APPLIED", destination, debtFund: newDebtAudit }, evidenceJson: { debtFund: { before: null, after: newDebtAudit } } } satisfies InsertMfReconciliationEvent);
          await refreshRunStatusTx(tx, runId, tenantId); result = updated;
        });
        res.json(enrichItem(result!, entityMap)); return;
      }
      if (action === "ADD_NEW" && destination !== "MUTUAL_FUND" && destination !== "ALTERNATIVES") { res.status(400).json({ message: "ADD_NEW requires destination MUTUAL_FUND, SHORT_TERM_FUND or ALTERNATIVES" }); return; }
      if (action === "ADD_NEW" || action === "UPDATE_EXISTING") action = "APPLY";

      // ── APPLY ────────────────────────────────────────────────────────────
      if (action === "APPLY") {
        let result: MfReconciliationItem;

        await withTenantDbContext(userId, tenantId, async (tx) => {
          await acquireReconciliationRunLock(tx, tenantId, runId);
          await assertRunTallyReadyTx(tx, tenantId, runId, itemId, destination === "ALTERNATIVES" ? "ALTERNATIVES" : "MUTUAL_FUND");
          // Re-select run + item inside tx
          const [run] = await tx.select()
            .from(mfReconciliationRuns)
            .where(and(eq(mfReconciliationRuns.id, runId), eq(mfReconciliationRuns.tenantId, tenantId)));
          if (!run) throw Object.assign(new Error("Reconciliation run not found"), { code: "NOT_FOUND" });

          const [item] = await tx.select()
            .from(mfReconciliationItems)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ));
          if (!item) throw Object.assign(new Error("Reconciliation item not found"), { code: "NOT_FOUND" });

          if (!item.assignedEntityId) {
            throw Object.assign(new Error("Cannot apply: no entity assigned to this item"), { code: "APPLY_NO_ENTITY" });
          }
          if (item.resolution === "APPLIED" || item.resolution === "IGNORED") {
            throw Object.assign(new Error("This reconciliation item has already been resolved"), { code: "ITEM_RESOLVED" });
          }
          if (item.matchStatus === "SOURCE_DUPLICATE") {
            throw Object.assign(new Error("Cannot apply: source duplicate rows must be resolved manually"), { code: "APPLY_SOURCE_DUPLICATE" });
          }
          if (item.matchStatus === "MATCHED") {
            throw Object.assign(new Error("Cannot apply: item is already MATCHED — no change needed"), { code: "APPLY_MATCHED" });
          }
          if (requestedAction === "UPDATE_EXISTING" && item.matchStatus !== "DIFFERENT") {
            throw Object.assign(new Error("UPDATE_EXISTING is only valid for a DIFFERENT item"), { code: "APPLY_CONFLICT" });
          }
          if (requestedAction === "ADD_NEW" && item.matchStatus !== "MISSING") {
            throw Object.assign(new Error("ADD_NEW MUTUAL_FUND is only valid for a MISSING item"), { code: "APPLY_CONFLICT" });
          }

          const assignedEntityId = item.assignedEntityId;

          // Serialize every apply for the same economic position across the
          // entire tenant, including requests assigned to different entities.
          // The live ownership comparison below therefore observes any earlier
          // successful apply before deciding whether this request may write.
          // Lock every existing MF portfolio in deterministic order before the
          // tenant-wide snapshot lock. Existing writers take portfolio then the
          // DB-triggered tenant lock, so this order prevents lock inversion while
          // making the subsequent tenant-wide current-state read stable.
          const mfPortfolioRows = await tx.select({ id: portfolios.id })
            .from(portfolios)
            .where(and(
              eq(portfolios.tenantId, tenantId),
              inArray(portfolios.type, [...MF_RECONCILIATION_PORTFOLIO_TYPES]),
            ));
          for (const portfolioId of mfPortfolioRows.map(p => p.id).sort()) {
            await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
          }
          await acquireTenantMfSnapshotWriteLock(tx, tenantId);
          await acquireReconciliationInvestmentIdentityLock(tx, tenantId, item);
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${positionIdentityLockKey(tenantId, item.sourceIsin, item.sourceFolio)}))`);

          if (item.matchStatus === "MISSING") {
            // Acquire entity-level advisory lock to serialize portfolio find/create
            const eKey = entityTargetLockKey(tenantId, assignedEntityId);
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${eKey}))`);
          }

          // Now re-check live state (after acquiring the relevant lock)
          let allCurrentHoldings = await loadCurrentMfHoldings(tx, tenantId);
          let freshPatch = await compareItemTx(tx, tenantId, item, allCurrentHoldings);

          // If the live match moved to a different portfolio, lock that portfolio
          // and repeat the read so the evidence and snapshot source are lock-stable.
          if (
            freshPatch.matchStatus === "DIFFERENT" &&
            freshPatch.currentPortfolioId &&
            freshPatch.currentPortfolioId !== item.currentPortfolioId
          ) {
            await acquirePortfolioWriteLock(tx, tenantId, freshPatch.currentPortfolioId);
            allCurrentHoldings = await loadCurrentMfHoldings(tx, tenantId);
            freshPatch = await compareItemTx(tx, tenantId, item, allCurrentHoldings);
          }

          let currentStatus = freshPatch.matchStatus;
          if (requestedAction === "UPDATE_EXISTING" && currentStatus !== "DIFFERENT") {
            throw Object.assign(new Error("Selected position is no longer DIFFERENT; reload and review"), { code: "APPLY_CONFLICT" });
          }
          if (requestedAction === "ADD_NEW" && currentStatus !== "MISSING") {
            throw Object.assign(new Error("Position is no longer MISSING; reload and review"), { code: "APPLY_CONFLICT" });
          }

          // Reject states that cannot be applied
          if (currentStatus === "MATCHED") {
            throw Object.assign(new Error("Cannot apply: item is now MATCHED — no change needed"), { code: "APPLY_MATCHED" });
          }
          if (currentStatus === "UNMATCHED_ENTITY") {
            throw Object.assign(new Error("Cannot apply: entity has no MF portfolios"), { code: "APPLY_NO_ENTITY" });
          }
          if (currentStatus === "ENTITY_CONFLICT") {
            throw Object.assign(new Error("Cannot apply: ISIN+folio belongs to another entity"), { code: "APPLY_CONFLICT" });
          }
          if (currentStatus === "DUPLICATE") {
            throw Object.assign(new Error("Cannot apply: duplicate holdings detected — resolve manually"), { code: "APPLY_DUPLICATE" });
          }
          if (currentStatus === "SOURCE_DUPLICATE") {
            throw Object.assign(new Error("Cannot apply: source duplicate rows must be resolved manually"), { code: "APPLY_SOURCE_DUPLICATE" });
          }
          // A reconciliation identity cannot be represented simultaneously in
          // the MF snapshot store and the short-term-fund store.
          const debtIdentityConflict = await tx.select({ id: debtFunds.id }).from(debtFunds).where(and(
            eq(debtFunds.tenantId, tenantId),
            sql`upper(trim(${debtFunds.sourceIsin})) = upper(trim(${item.sourceIsin})) and upper(trim(coalesce(${debtFunds.sourceFolio}, ''))) = upper(trim(${item.sourceFolio ?? ""}))`,
          ));
          const isDebtUpdateTarget = requestedAction === "UPDATE_EXISTING" &&
            currentStatus === "DIFFERENT" && !freshPatch.currentPortfolioId;
          if (debtIdentityConflict.length && !isDebtUpdateTarget) {
            throw Object.assign(new Error("Cannot apply: exact source identity already exists as a short-term fund"), { code: "APPLY_CONFLICT" });
          }

          const beforeState = { matchStatus: item.matchStatus, resolution: item.resolution };
          let appliedSnapshotId: string | null = null;
          let debtUpdateAudit: any = null;

          if (currentStatus === "DIFFERENT") {
            // A DIFFERENT status with no MF snapshot is an exact debt-fund
            // identity. UPDATE_EXISTING updates that mutable record directly.
            if (!freshPatch.currentPortfolioId) {
              if (destination === "ALTERNATIVES") {
                throw Object.assign(new Error("The exact holding is in Debt Funds, not Alternatives. Review its asset class before updating."), { code: "SOURCE_DESTINATION_MISMATCH" });
              }
              const debtRows = await tx.select().from(debtFunds).where(and(
                eq(debtFunds.tenantId, tenantId), eq(debtFunds.entityId, assignedEntityId),
                sql`upper(trim(${debtFunds.sourceIsin})) = upper(trim(${item.sourceIsin})) and upper(trim(coalesce(${debtFunds.sourceFolio}, ''))) = upper(trim(${item.sourceFolio ?? ""}))`,
              ));
              if (debtRows.length !== 1) throw Object.assign(new Error("Exact short-term fund identity is no longer unique"), { code: "APPLY_CONFLICT" });
              const fund = debtRows[0];
              assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, [
                fund.sourceAsOfDate,
                ...(await loadLatestMfSnapshotDatesForEntity(tx, tenantId, assignedEntityId)),
              ]);
              await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`mf-recon-debt-fund:${tenantId}:${fund.id}`}))`);
              const [updatedFund] = await tx.update(debtFunds).set({
                units: item.sourceUnits ?? fund.units, currentValue: item.sourceValue ?? fund.currentValue,
                nav: item.sourceNav ?? fund.nav, investedAmount: deriveDebtInvestedAmount(item.sourceTotalCost, item.sourceAvgCost, item.sourceUnits, fund.investedAmount),
                sourceAsOfDate: run.sourceAsOfDate, reconciliationProvenance: { reconciliationItemId: item.id, runId }, updatedAt: new Date(),
              }).where(and(eq(debtFunds.id, fund.id), eq(debtFunds.tenantId, tenantId), eq(debtFunds.entityId, assignedEntityId))).returning();
              if (!updatedFund) throw Object.assign(new Error("Short-term fund changed; reload and review"), { code: "APPLY_STALE" });
              debtUpdateAudit = { before: { id: fund.id, entityId: fund.entityId, sourceIsin: fund.sourceIsin, sourceFolio: fund.sourceFolio, sourceAsOfDate: fund.sourceAsOfDate, reconciliationProvenance: fund.reconciliationProvenance, units: fund.units, currentValue: fund.currentValue, nav: fund.nav, investedAmount: fund.investedAmount, updatedAt: fund.updatedAt }, after: { id: updatedFund.id, entityId: updatedFund.entityId, sourceIsin: updatedFund.sourceIsin, sourceFolio: updatedFund.sourceFolio, sourceAsOfDate: updatedFund.sourceAsOfDate, reconciliationProvenance: updatedFund.reconciliationProvenance, units: updatedFund.units, currentValue: updatedFund.currentValue, nav: updatedFund.nav, investedAmount: updatedFund.investedAmount, updatedAt: updatedFund.updatedAt } };
            } else {
            const livePortfolioId = freshPatch.currentPortfolioId!;
            const [livePortfolio] = await tx.select().from(portfolios).where(and(eq(portfolios.id, livePortfolioId), eq(portfolios.tenantId, tenantId)));
            if ((livePortfolio?.type === "ALTERNATIVES") !== (destination === "ALTERNATIVES")) {
              throw Object.assign(new Error("The exact holding is in a different asset class. Review its destination before updating; reconciliation will not silently reclassify it."), { code: "SOURCE_DESTINATION_MISMATCH" });
            }

            const latestSnap = await getLatestPortfolioSnapshot(tx, livePortfolioId);
            if (!latestSnap) throw new Error("No latest snapshot found for portfolio");
            assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, [latestSnap.asOfDate]);

            const oldHoldings = await tx.select()
              .from(equityHoldings)
              .where(eq(equityHoldings.snapshotId, latestSnap.id));
            const effectiveOldHoldings = await overlayHoldingRows(tx, tenantId, "equity_holding", oldHoldings);

            const [newSnap] = await tx.insert(snapshots).values({
              portfolioId: livePortfolioId,
              asOfDate: run.sourceAsOfDate ?? latestSnap.asOfDate,
              sourceName: `MF Reconciliation Apply - ${new Date().toISOString().split("T")[0]}`,
              totalValue: null,
            }).returning();

            let newTotal = 0;
            for (const h of effectiveOldHoldings) {
              const isTargetHolding = h.id === freshPatch.currentHoldingId;
              const holdingData: any = successorEquityHoldingData(h, newSnap.id);

              if (isTargetHolding) {
                holdingData.quantity = item.sourceUnits ?? h.quantity;
                holdingData.currentValue = item.sourceValue ?? h.currentValue;
                holdingData.marketPrice = item.sourceNav ?? h.marketPrice;
                holdingData.avgCost = item.sourceAvgCost ?? h.avgCost;
                holdingData.purchaseValue = item.sourceTotalCost ?? h.purchaseValue;
                holdingData.accountId = item.sourceFolio ?? h.accountId;
                holdingData.isin = item.sourceIsin;
                holdingData.rawRowJson = {
                  ...((h.rawRowJson as any) ?? {}),
                  isin: item.sourceIsin,
                  folioNo: item.sourceFolio,
                  reconciledFrom: item.id,
                };
              }
              await tx.insert(equityHoldings).values(holdingData);
              newTotal += isTargetHolding ? (item.sourceValue ?? h.currentValue ?? 0) : (h.currentValue ?? 0);
            }
            await tx.update(snapshots).set({ totalValue: newTotal }).where(eq(snapshots.id, newSnap.id));
            appliedSnapshotId = newSnap.id;
            }
          } else if (currentStatus === "MISSING") {
            if (item.matchStatus !== "MISSING") {
              const eKey = entityTargetLockKey(tenantId, assignedEntityId);
              await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${eKey}))`);
            }

            // Find or create entity-owned reconciliation portfolio (serialized by advisory lock above)
            const portfolioName = destination === "ALTERNATIVES"
              ? `${item.sourceSchemeName ?? item.sourceIsin} · ${item.sourceFolio}`
              : `MF Central Reconciliation - ${entityMap.get(assignedEntityId) ?? assignedEntityId}`;

            const existingPortfolios = await tx.select()
              .from(portfolios)
              .where(and(
                eq(portfolios.tenantId, tenantId),
                eq(portfolios.entityId, assignedEntityId),
                eq(portfolios.type, destination === "ALTERNATIVES" ? "ALTERNATIVES" : "MUTUAL_FUND"),
              ));
            let reconPortfolio = existingPortfolios.find(p => p.name === portfolioName);

            if (!reconPortfolio) {
              const [created] = await tx.insert(portfolios).values({
                name: portfolioName,
                type: destination === "ALTERNATIVES" ? "ALTERNATIVES" : "MUTUAL_FUND",
                category: destination === "ALTERNATIVES" ? "Gold & Commodity Funds" : null,
                entityId: assignedEntityId,
                tenantId,
                userId,
                market: "India",
                currency: "INR",
                description: "Auto-created by MF Central Reconciliation",
              }).returning();
              reconPortfolio = created;
            }

            // Existing portfolios were acquired in sorted order before the
            // tenant lock. A just-created target is private to this transaction,
            // so no post-tenant portfolio lock is taken (avoids inversion).

            // Final re-read within the portfolio lock
            const latestSnap = await getLatestPortfolioSnapshot(tx, reconPortfolio.id);
            const currentEntitySnapshotDates = await loadLatestMfSnapshotDatesForEntity(
              tx,
              tenantId,
              assignedEntityId,
            );
            assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, currentEntitySnapshotDates);
            const oldHoldings = latestSnap
              ? await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, latestSnap.id))
              : [];
            const effectiveOldHoldings = await overlayHoldingRows(tx, tenantId, "equity_holding", oldHoldings);

            // A target-portfolio writer may have committed while this request was
            // waiting for the lock. Never append a second copy from stale MISSING evidence.
            const sourceIdentity = holdingKey(item.sourceIsin, item.sourceFolio);
            const targetMatches = effectiveOldHoldings.filter(h =>
              holdingKey(
                extractHoldingIsin(
                  h.isin,
                  h.rawRowJson as Record<string, any> | null | undefined,
                  h.rawHoldingText,
                ),
                h.accountId,
              ) === sourceIdentity,
            );
            if (targetMatches.length > 0) {
              throw Object.assign(
                new Error("Holdings changed while applying; refresh this reconciliation item and review again"),
                { code: "APPLY_STALE" },
              );
            }

            const [newSnap] = await tx.insert(snapshots).values({
              portfolioId: reconPortfolio.id,
              asOfDate: run.sourceAsOfDate ?? new Date().toISOString().split("T")[0],
              sourceName: `MF Reconciliation Apply - ${new Date().toISOString().split("T")[0]}`,
              totalValue: null,
            }).returning();

            let newTotal = 0;
            for (const h of effectiveOldHoldings) {
              const holdingData: any = successorEquityHoldingData(h, newSnap.id);
              await tx.insert(equityHoldings).values(holdingData);
              newTotal += h.currentValue ?? 0;
            }

            const newHoldingValue = item.sourceValue ?? 0;
            await tx.insert(equityHoldings).values({
              positionId: sql`gen_random_uuid()`,
              snapshotId: newSnap.id,
              entityId: assignedEntityId,
              isin: item.sourceIsin,
              companyName: item.sourceSchemeName ?? item.sourceIsin,
              ticker: null,
              exchange: null,
              market: "India",
              currency: "INR",
              accountId: item.sourceFolio ?? null,
              quantity: item.sourceUnits ?? 0,
              lotSize: null,
              avgCost: item.sourceAvgCost ?? null,
              allocationPct: null,
              purchaseValue: item.sourceTotalCost ?? null,
              marketPrice: item.sourceNav ?? null,
              currentValue: newHoldingValue,
              gainValue: null,
              gainPct: null,
              needsReview: false,
              rawHoldingText: `ISIN: ${item.sourceIsin}${item.sourceFolio ? `, Folio: ${item.sourceFolio}` : ""}`,
              rawRowJson: {
                isin: item.sourceIsin,
                folioNo: item.sourceFolio,
                schemeName: item.sourceSchemeName,
                reconciledFrom: item.id,
                ...(item.sourceRawJson ?? {}),
              },
            });
            newTotal += newHoldingValue;
            await tx.update(snapshots).set({ totalValue: newTotal }).where(eq(snapshots.id, newSnap.id));
            appliedSnapshotId = newSnap.id;
          } else {
            throw new Error(`Cannot apply item with status ${currentStatus}`);
          }

          // Update item to APPLIED in the same transaction (atomic with snapshot creation)
          const [updated] = await tx.update(mfReconciliationItems)
            .set({
              resolution: "APPLIED",
              appliedSnapshotId,
              appliedAt: new Date(),
              appliedByUserId: userId,
              reviewedByUserId: userId,
              reviewedAt: new Date(),
              matchStatus: freshPatch.matchStatus,
              currentPortfolioId: freshPatch.currentPortfolioId,
              currentSnapshotId: freshPatch.currentSnapshotId,
              currentHoldingId: freshPatch.currentHoldingId,
              currentUnits: freshPatch.currentUnits,
              currentValue: freshPatch.currentValue,
              comparisonEvidenceJson: freshPatch.comparisonEvidenceJson,
            } as any)
            .where(and(
              eq(mfReconciliationItems.id, itemId),
              eq(mfReconciliationItems.runId, runId),
              eq(mfReconciliationItems.tenantId, tenantId),
            ))
            .returning();
          if (!updated) throw Object.assign(new Error("Reconciliation item changed; reload and review"), { code: "APPLY_STALE" });

          await tx.insert(mfReconciliationEvents).values({
            runId,
            itemId,
            tenantId,
            action: requestedAction,
            actorUserId: userId,
            beforeStateJson: { ...beforeState, debtFund: debtUpdateAudit?.before },
            afterStateJson: { matchStatus: freshPatch.matchStatus, resolution: "APPLIED", appliedSnapshotId, debtFund: debtUpdateAudit?.after },
            evidenceJson: { ...freshPatch.comparisonEvidenceJson, debtFund: debtUpdateAudit },
          } satisfies InsertMfReconciliationEvent);

          await refreshRunStatusTx(tx, runId, tenantId);
          result = updated;
        });

        res.json(enrichItem(result!, entityMap));
        return;
      }
    } catch (err: any) {
      const code = err?.code;
      if (code === "NOT_FOUND") { res.status(404).json({ message: err.message }); return; }
      if (code === "APPLY_MATCHED") { res.status(400).json({ message: err.message }); return; }
      if (code === "APPLY_NO_ENTITY") { res.status(400).json({ message: err.message }); return; }
      if (code === "APPLY_CONFLICT") { res.status(400).json({ message: err.message }); return; }
      if (code === "APPLY_DUPLICATE") { res.status(400).json({ message: err.message }); return; }
      if (code === "APPLY_SOURCE_DUPLICATE") { res.status(400).json({ message: err.message }); return; }
      if (code === "APPLY_STALE") { res.status(409).json({ message: err.message }); return; }
      if (code === "APPLY_STALE_DATE") { res.status(409).json({ message: err.message }); return; }
      if (code === "ITEM_RESOLVED") { res.status(409).json({ message: err.message }); return; }
      if (code === "SOURCE_INPUT_REQUIRED" || code === "SOURCE_DESTINATION_MISMATCH") {
        res.status(409).json({ message: err.message }); return;
      }
      if (code === "RUN_TALLY_NOT_READY") {
        res.status(409).json({ message: err.message, tally: err.tally }); return;
      }
      if (code === "AMFI_UNAVAILABLE") { res.status(503).json({ message: err.message }); return; }
      if (code === "P0001" && String(err?.message ?? "").includes("INVESTMENT_IDENTITY_CONFLICT")) {
        res.status(409).json({ message: err.message }); return;
      }
      if (code === "23505") { res.status(409).json({ message: "Conflict: duplicate resource" }); return; }
      console.error("[mf-recon] patch error:", err);
      res.status(500).json({ message: err.message || "Failed to update reconciliation item" });
    }
  });
}
