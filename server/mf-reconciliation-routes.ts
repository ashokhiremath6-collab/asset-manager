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
import crypto from "crypto";
import { desc, eq, and, inArray, sql } from "drizzle-orm";
import {
  mfReconciliationRuns,
  mfReconciliationItems,
  mfReconciliationEvents,
  entities,
  portfolios,
  snapshots,
  equityHoldings,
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
import {
  computeEntityMatch,
  toEntityMatchResult,
  classifySourceDuplicates,
  compareSourceToCurrentHoldings,
  buildComparisonEvidence,
  extractHoldingIsin,
  holdingKey,
  positionIdentityLockKey,
  evaluateSourceDateFreshness,
  type CurrentHolding,
  type EntityRecord,
  type AliasRecord,
  type EntityMatchResult,
  type ComparisonResult,
} from "./mf-reconciliation";
import type { CasParseResult, CasMutualFund } from "./cas-parser";

export const MF_RECONCILIATION_PORTFOLIO_TYPES = ["MUTUAL_FUND", "EQUITY_MF"] as const;

// ─── In-memory CAS parse session cache ──────────────────────────────────────

interface CasSession {
  tenantId: string;
  userId: string;
  result: CasParseResult;
  fileHash: string;
  fileName: string;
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

    const holdings = await tx.select()
      .from(equityHoldings)
      .where(eq(equityHoldings.snapshotId, latestSnap.id));

    for (const h of holdings) {
      const isin = extractHoldingIsin(
        h.isin,
        h.rawRowJson as Record<string, any> | null | undefined,
        h.rawHoldingText,
      );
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
    folioNo: item.sourceFolio,
    comparisonStatus: item.matchStatus,
    resolutionStatus: isOpen ? "OPEN" : (item.resolution ?? "PENDING"),
  };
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

      const folios: CasMutualFund[] = session.result.mutualFunds.folios;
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
          // Duplicate file check inside tx (RLS-context read)
          const [existing] = await tx.select({ id: mfReconciliationRuns.id })
            .from(mfReconciliationRuns)
            .where(and(
              eq(mfReconciliationRuns.tenantId, tenantId),
              eq(mfReconciliationRuns.sourceFileHash, fileHash),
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
            totalSourceRows: folios.length,
            status: hasOpenException ? "PENDING" : "COMPLETE",
          } satisfies InsertMfReconciliationRun).returning();

          const withRunId = itemInserts.map(it => ({ ...it, runId: r.id }));
          const its = withRunId.length > 0
            ? await tx.insert(mfReconciliationItems).values(withRunId).returning()
            : [];

          return { run: r, items: its };
        }));
      } catch (err: any) {
        if (err?.code === "DUPLICATE_FILE") {
          res.status(409).json({
            message: err.message,
            existingRunId: err.existingRunId,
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
        }
      });

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));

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
          summary: {
            total, matched, different, missing, conflict, duplicate, srcDuplicate, unmatched,
            applied, ignored, pending, openExceptions, entityCount: entityIds.size,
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

      const openExceptionItems = allItems.filter(i =>
        i.matchStatus !== "MATCHED" && (i.resolution === "PENDING" || i.resolution === "ASSIGNED"),
      );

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

      const openExceptions = openExceptionItems.map(i => ({
        ...enrichItem(i, entityMap),
        runId: i.runId,
      }));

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
      });

      if (!run) { res.status(404).json({ message: "Reconciliation run not found" }); return; }

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));

      const items = rawItems.map(i => enrichItem(i, entityMap));
      res.json({ run, items });
    } catch (err: any) {
      console.error("[mf-recon] get error:", err);
      res.status(500).json({ message: err.message || "Failed to get reconciliation run" });
    }
  });

  // ── PATCH /api/mf-reconciliations/:runId/items/:itemId ──────────────────
  app.patch("/api/mf-reconciliations/:runId/items/:itemId", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const runId = String(req.params.runId);
      const itemId = String(req.params.itemId);
      const {
        action,
        entityId: bodyEntityId,
        entityName: bodyEntityName,
      } = req.body as {
        action: "ASSIGN" | "IGNORE" | "APPLY";
        entityId?: string;
        entityName?: string;
      };

      if (!action || !["ASSIGN", "IGNORE", "APPLY"].includes(action)) {
        res.status(400).json({ message: "action must be ASSIGN, IGNORE, or APPLY" }); return;
      }

      const allTenantEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = new Map(allTenantEntities.map(e => [e.id, e.name]));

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

      // ── APPLY ────────────────────────────────────────────────────────────
      if (action === "APPLY") {
        let result: MfReconciliationItem;

        await withTenantDbContext(userId, tenantId, async (tx) => {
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

          const assignedEntityId = item.assignedEntityId;

          // Serialize every apply for the same economic position across the
          // entire tenant, including requests assigned to different entities.
          // The live ownership comparison below therefore observes any earlier
          // successful apply before deciding whether this request may write.
          const identityLock = positionIdentityLockKey(
            tenantId,
            item.sourceIsin,
            item.sourceFolio,
          );
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${identityLock}))`);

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

          const beforeState = { matchStatus: item.matchStatus, resolution: item.resolution };
          let appliedSnapshotId: string;

          if (currentStatus === "DIFFERENT") {
            const livePortfolioId = freshPatch.currentPortfolioId!;

            const latestSnap = await getLatestPortfolioSnapshot(tx, livePortfolioId);
            if (!latestSnap) throw new Error("No latest snapshot found for portfolio");
            assertSourceDateCanAdvanceCurrentState(run.sourceAsOfDate, [latestSnap.asOfDate]);

            const oldHoldings = await tx.select()
              .from(equityHoldings)
              .where(eq(equityHoldings.snapshotId, latestSnap.id));

            const [newSnap] = await tx.insert(snapshots).values({
              portfolioId: livePortfolioId,
              asOfDate: run.sourceAsOfDate ?? latestSnap.asOfDate,
              sourceName: `MF Reconciliation Apply - ${new Date().toISOString().split("T")[0]}`,
              totalValue: null,
            }).returning();

            let newTotal = 0;
            for (const h of oldHoldings) {
              const isTargetHolding = h.id === freshPatch.currentHoldingId;
              const holdingData: any = { ...h, id: undefined, snapshotId: newSnap.id };
              delete holdingData.id;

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
          } else if (currentStatus === "MISSING") {
            if (item.matchStatus !== "MISSING") {
              const eKey = entityTargetLockKey(tenantId, assignedEntityId);
              await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${eKey}))`);
            }

            // Find or create entity-owned reconciliation portfolio (serialized by advisory lock above)
            const portfolioName = `MF Central Reconciliation - ${entityMap.get(assignedEntityId) ?? assignedEntityId}`;

            const existingPortfolios = await tx.select()
              .from(portfolios)
              .where(and(
                eq(portfolios.tenantId, tenantId),
                eq(portfolios.entityId, assignedEntityId),
                eq(portfolios.type, "MUTUAL_FUND"),
              ));
            let reconPortfolio = existingPortfolios.find(p => p.name === portfolioName);

            if (!reconPortfolio) {
              const [created] = await tx.insert(portfolios).values({
                name: portfolioName,
                type: "MUTUAL_FUND",
                entityId: assignedEntityId,
                tenantId,
                userId,
                market: "India",
                currency: "INR",
                description: "Auto-created by MF Central Reconciliation",
              }).returning();
              reconPortfolio = created;
            }

            // Acquire portfolio write lock after find/create
            await acquirePortfolioWriteLock(tx, tenantId, reconPortfolio.id);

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

            // A target-portfolio writer may have committed while this request was
            // waiting for the lock. Never append a second copy from stale MISSING evidence.
            const sourceIdentity = holdingKey(item.sourceIsin, item.sourceFolio);
            const targetMatches = oldHoldings.filter(h =>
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
            for (const h of oldHoldings) {
              const holdingData: any = { ...h, id: undefined, snapshotId: newSnap.id };
              delete holdingData.id;
              await tx.insert(equityHoldings).values(holdingData);
              newTotal += h.currentValue ?? 0;
            }

            const newHoldingValue = item.sourceValue ?? 0;
            await tx.insert(equityHoldings).values({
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
              eq(mfReconciliationItems.tenantId, tenantId),
            ))
            .returning();

          await tx.insert(mfReconciliationEvents).values({
            runId,
            itemId,
            tenantId,
            action: "APPLY",
            actorUserId: userId,
            beforeStateJson: beforeState,
            afterStateJson: { matchStatus: freshPatch.matchStatus, resolution: "APPLIED", appliedSnapshotId },
            evidenceJson: freshPatch.comparisonEvidenceJson,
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
      if (code === "23505") { res.status(409).json({ message: "Conflict: duplicate resource" }); return; }
      console.error("[mf-recon] patch error:", err);
      res.status(500).json({ message: err.message || "Failed to update reconciliation item" });
    }
  });
}
