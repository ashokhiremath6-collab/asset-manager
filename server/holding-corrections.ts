import { reviewedVarunPurchaseCost } from "./reviewed-varun-purchase-cost";
import { alternativeUnitCorrection } from "./alternative-unit-correction";
import { reviewedGmrHolding } from "./reviewed-gmr-history";
import { effectivePrivateEquityMultiples } from "@shared/private-equity-metrics";
import type { Express, Request, Response } from "express";
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  debtFunds,
  entities,
  equityHoldings,
  equityLineHoldings,
  fixedIncomeHoldings,
  holdingCorrections,
  manualAssetCashFlows,
  assetValuationObservations,
  contractNoteImports,
  portfolios,
  privateEquityFunds,
  privateInvestments,
  realEstateProperties,
  snapshots,
  tradeTransactions,
} from "@shared/schema";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext } from "./tenantContext";
import { purchaseDateValidationError } from "./purchase-date-validation";
import { currentIdentityHoldingsQuery } from "./holding-identity-query";
import {
  calculatePrivateInvestmentMetrics,
  isManualPrivateInvestmentSource,
  normalizePrivateInvestmentPricing,
  reconcilePrivateInvestmentEdit,
  privateInvestmentMetricsAreInvalidated,
} from "@shared/private-investment-domain";
import {
  extractHoldingIsin,
  holdingKey,
  investmentIdentityWriteLockKey,
} from "./mf-reconciliation";
import { acquireManualAssetWriteLock } from "./manual-asset-write-lock";
import { assertLockedStockPositionChange, StockHistoryLockedError } from "./stock-history-locks";
import { isReviewedIrbPortfolio, projectReviewedIrbHolding } from "./reviewed-irb-history";

export type HoldingFamily =
  | "equity_holding"
  | "equity_line"
  | "real_estate"
  | "private_investment"
  | "private_equity"
  | "fixed_income"
  | "debt_fund";

type Adapter = {
  table: any;
  editable: readonly string[];
  sourceKind: (row: Record<string, unknown>) => "IMPORTED" | "MANUAL";
  tenantRecord: (tx: any, id: string, tenantId: string) => Promise<Record<string, any> | undefined>;
};

const directTenantRecord = (table: any) =>
  async (tx: any, id: string, tenantId: string) => {
    const [row] = await tx.select().from(table).where(and(eq(table.id, id), eq(table.tenantId, tenantId))).limit(1);
    return row;
  };

const importedWhenSource = (row: Record<string, unknown>) =>
  isManualPrivateInvestmentSource(row.source)
    ? "MANUAL" as const
    : "IMPORTED" as const;

// Families whose legacy import rows do not retain a source discriminator are
// deliberately treated as imported. An overlay is safer than falsifying an
// unknown source row; new manual records with a reliable source can use DIRECT.
const conservativeImported = () => "IMPORTED" as const;

const adapters: Record<HoldingFamily, Adapter> = {
  equity_holding: {
    table: equityHoldings,
    editable: ["companyName", "entityId", "accountId", "isin", "description", "quantity", "avgCost", "purchaseValue", "marketPrice", "currentValue", "purchaseDate"],
    sourceKind: conservativeImported,
    tenantRecord: async (tx, id, tenantId) => {
      const [row] = await tx.select({ holding: equityHoldings })
        .from(equityHoldings)
        .innerJoin(snapshots, eq(equityHoldings.snapshotId, snapshots.id))
        .innerJoin(portfolios, eq(snapshots.portfolioId, portfolios.id))
        .where(and(eq(equityHoldings.id, id), eq(portfolios.tenantId, tenantId)))
        .limit(1);
      return row?.holding;
    },
  },
  equity_line: {
    table: equityLineHoldings,
    editable: ["name", "entityName", "isin", "accountId", "quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue", "irrPct", "purchaseDate", "notes"],
    sourceKind: importedWhenSource,
    tenantRecord: directTenantRecord(equityLineHoldings),
  },
  real_estate: {
    table: realEstateProperties,
    editable: ["propertyName", "propertyType", "address", "city", "purchasePrice", "currentValue", "purchaseDate", "area", "ownership", "rentalIncome", "loanOutstanding", "status", "notes"],
    sourceKind: importedWhenSource,
    tenantRecord: directTenantRecord(realEstateProperties),
  },
  private_investment: {
    table: privateInvestments,
    editable: ["companyName", "entityId", "sector", "stage", "instrumentType", "investmentDate", "quantity", "avgCost", "marketPrice", "amountInvested", "currentValuation", "stakePct", "currency", "status", "exitDate", "exitAmount", "notes"],
    sourceKind: importedWhenSource,
    tenantRecord: directTenantRecord(privateInvestments),
  },
  private_equity: {
    table: privateEquityFunds,
    editable: ["fundName", "entityId", "fundManager", "strategy", "vintageYear", "committedCapital", "calledCapital", "distributions", "nav", "irr", "currency", "status", "investmentDate", "maturityDate", "notes", "latestEntryDate"],
    sourceKind: conservativeImported,
    tenantRecord: directTenantRecord(privateEquityFunds),
  },
  fixed_income: {
    table: fixedIncomeHoldings,
    editable: ["instrumentName", "entityId", "instrumentType", "quantity", "faceValuePerUnit", "purchasePrice", "purchaseDate", "currentValue", "couponRate", "maturityDate", "issuer", "creditRating", "interestFrequency", "notes"],
    sourceKind: conservativeImported,
    tenantRecord: directTenantRecord(fixedIncomeHoldings),
  },
  debt_fund: {
    table: debtFunds,
    editable: ["fundName", "entityId", "sourceIsin", "sourceFolio", "investedAmount", "currentValue", "units", "nav", "purchaseDate", "notes"],
    sourceKind: conservativeImported,
    tenantRecord: directTenantRecord(debtFunds),
  },
};

export function applyHoldingCorrectionOverlay(
  source: Record<string, unknown>,
  corrections: Array<{ afterValues: unknown }>,
  family?: HoldingFamily,
): Record<string, unknown> {
  const overlaid = corrections.reduce((value, correction) => ({
    ...value,
    ...(correction.afterValues && typeof correction.afterValues === "object" ? correction.afterValues : {}),
  }), { ...source });
  // Derive after replaying delta-only corrections. This keeps quantity/price
  // corrections responsive to future source refreshes without persisting a
  // stale copied total in the correction delta.
  if (family === "private_equity" && corrections.some(correction =>
    correction.afterValues != null && typeof correction.afterValues === "object" &&
    ["calledCapital", "distributions", "nav"].some(field => field in (correction.afterValues as object)))) {
    return { ...overlaid, ...effectivePrivateEquityMultiples(overlaid) };
  }
  if (family !== "private_investment") return family === "equity_holding" ? reviewedGmrHolding(reviewedVarunPurchaseCost(overlaid)) : overlaid;
  const priced = normalizePrivateInvestmentPricing(overlaid);
  // A stated/imported IRR remains evidence until a correction changes an input
  // used by the return calculation. Then all effective metrics move together.
  return privateInvestmentMetricsAreInvalidated(corrections)
    ? { ...priced, ...calculatePrivateInvestmentMetrics(priced) }
    : priced;
}

export function validateHoldingChanges(editable: readonly string[], input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("changes must be an object");
  const entries = Object.entries(input);
  if (!entries.length) throw new Error("At least one corrected field is required");
  const unknown = entries.find(([key]) => !editable.includes(key));
  if (unknown) throw new Error(`Field '${unknown[0]}' is not editable`);
  const nonnegativeFields = new Set([
    "quantity", "avgCost", "purchaseValue", "marketPrice", "currentValue",
    "purchasePrice", "rentalIncome", "loanOutstanding", "amountInvested",
    "currentValuation", "stakePct", "committedCapital", "calledCapital",
    "distributions", "nav", "faceValuePerUnit", "investedAmount", "units",
    "exitAmount",
  ]);
  const requiredNames = new Set(["companyName", "name", "propertyName", "fundName", "instrumentName"]);
  const normalizedEntries: Array<[string, unknown]> = [];
  for (const [key, originalValue] of entries) {
    let value = originalValue;
    if (key === "description") {
      if (value !== null && typeof value !== "string") throw new Error("Description must be text or null");
      value = typeof value === "string" ? value.trim() || null : null;
      if (typeof value === "string" && value.length > 2000) throw new Error("Description must be at most 2000 characters");
    }
    if (key === "sourceFolio") {
      if (typeof value !== "string" || !value.trim()) throw new Error("Folio number cannot be empty");
      value = value.trim();
      if (value.length > 60) throw new Error("Folio number must be at most 60 characters");
    }
    if (key === "sourceIsin") {
      if (typeof value !== "string" || !/^INF[A-Z0-9]{8}\d$/i.test(value.trim())) {
        throw new Error("Enter a valid 12-character mutual fund ISIN beginning with INF");
      }
      value = value.trim().toUpperCase();
    }
    if (key === "accountId") {
      if (value !== null && typeof value !== "string") throw new Error("accountId must be a string or null");
      value = typeof value === "string" ? value.trim() || null : null;
      if (typeof value === "string" && value.length > 60) throw new Error("accountId must be at most 60 characters");
    }
    if (key === "isin") {
      if (typeof value !== "string" || !value.trim()) throw new Error("isin cannot be empty");
      value = value.trim().toUpperCase();
      if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value)) {
        throw new Error("isin must be 12 characters: 2 letters, 9 letters or digits, and a final digit");
      }
    }
    if (nonnegativeFields.has(key) && value !== null && typeof value !== "number") {
      throw new Error(`${key} must be a number or null`);
    }
    if (key === "irr" && value !== null && typeof value !== "number") throw new Error("irr must be a number or null");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`${key} must be finite`);
    if (typeof value === "number" && nonnegativeFields.has(key) && value < 0) {
      throw new Error(`${key} must not be negative`);
    }
    if (typeof value === "string" && value.length > 2000) throw new Error(`${key} is too long`);
    if (requiredNames.has(key) && (typeof value !== "string" || !value.trim())) {
      throw new Error(`${key} cannot be empty`);
    }
    if ((key === "purchaseDate" || key === "investmentDate" || key === "latestEntryDate") && value != null) {
      const dateError = purchaseDateValidationError(value);
      if (dateError) throw new Error(dateError.replace(/^Purchase date/, key));
    }
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
      throw new Error(`${key} has an invalid value`);
    }
    normalizedEntries.push([key, value]);
  }
  return Object.fromEntries(normalizedEntries);
}

const requestSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(1000),
  changes: z.record(z.unknown()),
  unitsOnly: z.boolean().optional(),
}).strict();

const iiflOwnershipCorrectionShapeSchema = z.object({
  holdingIds: z.array(z.string().min(1)).min(1).max(100),
  targetEntityId: z.string().min(1),
  reason: z.string().trim().min(1).max(1000),
}).strict();

const rejectDuplicateIiflHoldingIds = (value: { holdingIds: string[] }, context: z.RefinementCtx) => {
  if (new Set(value.holdingIds).size !== value.holdingIds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Holding IDs must be unique" });
  }
};

export const iiflOwnershipCorrectionPreviewRequestSchema = iiflOwnershipCorrectionShapeSchema
  .superRefine(rejectDuplicateIiflHoldingIds);
export const iiflOwnershipCorrectionApplyRequestSchema = iiflOwnershipCorrectionShapeSchema.extend({
  expectedVersions: z.record(z.string().min(1)),
}).strict().superRefine(rejectDuplicateIiflHoldingIds);

export type IiflOwnershipCorrectionPreview = {
  targetOwner: { id: string; name: string };
  rows: Array<{
    id: string;
    name: string;
    fromOwner: string | null;
    toOwner: string;
    expectedVersion: string;
    currentValue: number | null;
    purchaseValue: number | null;
    purchaseDate: string | null;
  }>;
  message: string;
};

export type IiflOwnershipCorrectionApplyResult = {
  updated: number;
  holdingIds: string[];
};

type IiflOwnerEntity = { id: string; name: string; tenantId: string | null };
type IiflOwnerCorrection = {
  version: number;
  afterValues: unknown;
};

/**
 * The ownership batch service is deliberately separated from Drizzle so its
 * full preflight/append behavior can be exercised with a transactional store
 * spy. The route supplies a store backed by the existing tenant transaction.
 */
export interface IiflOwnershipCorrectionStore {
  lockBook(tenantId: string): Promise<void>;
  lockHolding(tenantId: string, holdingId: string): Promise<void>;
  lockHistory(tenantId: string, holdingId: string): Promise<void>;
  getEntities(tenantId: string): Promise<IiflOwnerEntity[]>;
  getHolding(tenantId: string, holdingId: string): Promise<Record<string, any> | undefined>;
  getCorrections(tenantId: string, holdingId: string): Promise<IiflOwnerCorrection[]>;
  hasBoundHistory(tenantId: string, holdingId: string): Promise<boolean>;
  appendCorrection(values: Record<string, unknown>): Promise<void>;
}

type PreparedIiflOwnershipRow = {
  source: Record<string, any>;
  before: Record<string, any>;
  version: number;
};

function normalizeOwnerName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

async function prepareIiflOwnershipRows(
  store: IiflOwnershipCorrectionStore,
  tenantId: string,
  holdingIds: string[],
  targetEntityId: string,
): Promise<{ targetOwner: IiflOwnerEntity; rows: PreparedIiflOwnershipRow[] }> {
  // Contract-note history can be linked to a destination book without an
  // appliedHoldingId. Serialize with that writer and inspect the whole IIFL
  // destination before making any per-row ownership claim.
  await store.lockBook(tenantId);
  const tenantEntities = (await store.getEntities(tenantId)).filter(entity => entity.tenantId === tenantId);
  const targetOwner = tenantEntities.find(entity => entity.id === targetEntityId);
  if (!targetOwner) throw new CorrectionInputError("Choose an entity in this workspace.", 400);

  const normalizedTarget = normalizeOwnerName(targetOwner.name);
  if (!normalizedTarget || tenantEntities.filter(entity => normalizeOwnerName(entity.name) === normalizedTarget).length !== 1) {
    throw new CorrectionInputError("The target owner name is ambiguous in this workspace.", 409);
  }

  // Both lock sets are acquired in deterministic ID order. The first lock is
  // the same one used by individual holding corrections; the second is shared
  // with IIFL manual cash-flow and valuation writes.
  const lockOrder = [...holdingIds].sort();
  for (const holdingId of lockOrder) await store.lockHolding(tenantId, holdingId);
  for (const holdingId of lockOrder) await store.lockHistory(tenantId, holdingId);

  const rows: PreparedIiflOwnershipRow[] = [];
  for (const holdingId of holdingIds) {
    const source = await store.getHolding(tenantId, holdingId);
    if (!source || source.bucket !== "IIFL") {
      throw new CorrectionInputError("One or more selected IIFL holdings were not found in this workspace.", 404);
    }
    if (adapters.equity_line.sourceKind(source) === "MANUAL") {
      throw new CorrectionInputError(
        "Manual IIFL holdings cannot be reassigned in a batch. Use the individual audited correction flow.",
        409,
      );
    }

    const corrections = await store.getCorrections(tenantId, holdingId);
    const history = [...corrections].sort((a, b) => a.version - b.version);
    const before = applyHoldingCorrectionOverlay(source, history, "equity_line");
    if (await store.hasBoundHistory(tenantId, holdingId)) {
      throw new CorrectionInputError(
        "Ownership changes are blocked while IIFL book history exists.",
        409,
      );
    }
    rows.push({
      source,
      before,
      version: history.length ? history[history.length - 1].version : 0,
    });
  }

  return { targetOwner, rows };
}

export async function previewIiflOwnershipCorrection(
  store: IiflOwnershipCorrectionStore,
  tenantId: string,
  input: { holdingIds: string[]; targetEntityId: string },
): Promise<IiflOwnershipCorrectionPreview> {
  const { targetOwner, rows } = await prepareIiflOwnershipRows(store, tenantId, input.holdingIds, input.targetEntityId);
  return {
    targetOwner: { id: targetOwner.id, name: targetOwner.name },
    rows: rows.map(({ source, before, version }) => ({
      id: source.id,
      name: String(before.name ?? source.name),
      fromOwner: typeof before.entityName === "string" ? before.entityName : null,
      toOwner: targetOwner.name,
      expectedVersion: String(version),
      currentValue: typeof before.currentValue === "number" ? before.currentValue : null,
      purchaseValue: typeof before.purchaseValue === "number" ? before.purchaseValue : null,
      purchaseDate: typeof before.purchaseDate === "string" ? before.purchaseDate : null,
    })),
    message: "Review these selected IIFL holdings before confirming the ownership change.",
  };
}

export async function applyIiflOwnershipCorrection(
  store: IiflOwnershipCorrectionStore,
  tenantId: string,
  actorUserId: string,
  input: { holdingIds: string[]; targetEntityId: string; reason: string; expectedVersions: Record<string, string> },
): Promise<IiflOwnershipCorrectionApplyResult> {
  const idSet = new Set(input.holdingIds);
  if (Object.keys(input.expectedVersions).length !== idSet.size
    || Object.keys(input.expectedVersions).some(id => !idSet.has(id))
    || input.holdingIds.some(id => typeof input.expectedVersions[id] !== "string" || !input.expectedVersions[id])) {
    throw new CorrectionInputError("Expected versions must match the selected holding IDs exactly.", 400);
  }
  if (!input.reason.trim()) throw new CorrectionInputError("A reason is required.", 400);

  const { targetOwner, rows } = await prepareIiflOwnershipRows(store, tenantId, input.holdingIds, input.targetEntityId);
  const stale = rows.some(({ source, version }) => input.expectedVersions[source.id] !== String(version));
  if (stale) {
    throw new CorrectionInputError("One or more selected holdings changed since preview. Preview again before applying.", 409);
  }

  const changedIds: string[] = [];
  // All selected rows and versions are checked before the first insert. The
  // route runs this service in one DB transaction, so an insert failure also
  // rolls the entire batch back.
  for (const { source, before, version } of rows) {
    if (before.entityName === targetOwner.name) continue;
    await store.appendCorrection({
      tenantId,
      holdingFamily: "equity_line",
      holdingId: source.id,
      correctionMode: "OVERLAY",
      version: version + 1,
      beforeValues: before,
      // A delta overlay leaves all imported values and earlier correction
      // fields intact; ownership is the only changed effective field.
      afterValues: { entityName: targetOwner.name },
      reason: input.reason.trim(),
      actorUserId,
    });
    changedIds.push(source.id);
  }
  return { updated: changedIds.length, holdingIds: changedIds };
}

export function createIiflOwnershipCorrectionStore(tx: any): IiflOwnershipCorrectionStore {
  return {
    lockBook: async tenantId => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"contract-note:" + tenantId + ":IIFL"}))`);
    },
    lockHolding: async (tenantId, holdingId) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_line:" + holdingId}))`);
    },
    lockHistory: async (tenantId, holdingId) => acquireManualAssetWriteLock(tx, tenantId, "IIFL", holdingId),
    getEntities: async tenantId => tx.select({
      id: entities.id, name: entities.name, tenantId: entities.tenantId,
    }).from(entities).where(eq(entities.tenantId, tenantId)),
    getHolding: async (tenantId, holdingId) =>
      adapters.equity_line.tenantRecord(tx, holdingId, tenantId),
    getCorrections: async (tenantId, holdingId) =>
      correctionsFor(tx, tenantId, "equity_line", holdingId),
    hasBoundHistory: async (tenantId, holdingId) => {
      const iiflDestinationKey = createHash("sha256")
        .update(`dest:${tenantId}:IIFL`, "utf8")
        .digest("hex");
      const [flows, valuations, linkedTrades, bookTrades, contractNotes] = await Promise.all([
        tx.select({ id: manualAssetCashFlows.id }).from(manualAssetCashFlows).where(and(
          eq(manualAssetCashFlows.tenantId, tenantId),
          eq(manualAssetCashFlows.assetClass, "IIFL"),
          eq(manualAssetCashFlows.assetId, holdingId),
        )).limit(1),
        tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(and(
          eq(assetValuationObservations.tenantId, tenantId),
          eq(assetValuationObservations.assetClass, "IIFL"),
          eq(assetValuationObservations.assetId, holdingId),
        )).limit(1),
        tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
          eq(tradeTransactions.tenantId, tenantId),
          eq(tradeTransactions.appliedHoldingId, holdingId),
        )).limit(1),
        // Contract-note rows can retain owner and destination-book evidence
        // while appliedHoldingId is null (including HISTORY_ONLY). The
        // contractNoteImports row records the actual bucket; destinationKey
        // guards detached/orphaned ledger rows in that same book as well.
        tx.select({ id: tradeTransactions.id }).from(tradeTransactions).where(and(
          eq(tradeTransactions.tenantId, tenantId),
          eq(tradeTransactions.destinationKey, iiflDestinationKey),
        )).limit(1),
        tx.select({ id: contractNoteImports.id }).from(contractNoteImports).where(and(
          eq(contractNoteImports.tenantId, tenantId),
          eq(contractNoteImports.bucket, "IIFL"),
        )).limit(1),
      ]);
      return flows.length > 0 || valuations.length > 0
        || linkedTrades.length > 0 || bookTrades.length > 0 || contractNotes.length > 0;
    },
    appendCorrection: async values => {
      await tx.insert(holdingCorrections).values(values);
    },
  };
}

const familyOf = (value: string): HoldingFamily | null =>
  Object.prototype.hasOwnProperty.call(adapters, value) ? value as HoldingFamily : null;

// Legacy update endpoints cannot prove provenance for several older tables.
// Only rows with an explicit, trustworthy manual marker may still use them;
// every ambiguous or imported row must use the correction endpoint.
export function canLegacyDirectHoldingUpdate(family: HoldingFamily, row: Record<string, unknown>): boolean {
  return adapters[family].sourceKind(row) === "MANUAL";
}

async function correctionsFor(tx: any, tenantId: string, family: HoldingFamily, holdingId: string) {
  return tx.select().from(holdingCorrections)
    .where(and(
      eq(holdingCorrections.tenantId, tenantId),
      eq(holdingCorrections.holdingFamily, family),
      eq(holdingCorrections.holdingId, holdingId),
    ))
    .orderBy(holdingCorrections.version);
}

// Corporate-action marks initialise the retained position; they are not a
// request to freeze future quotes. Other reviewed valuation edits stay protected,
// including edits made before or after the corporate action.
export function quoteProtectedCorrectionFields(
  corrections: Array<{ afterValues: unknown; reason?: string | null }>,
): string[] {
  return Array.from(new Set(corrections.flatMap(correction => {
    const after = correction.afterValues;
    if (!after || typeof after !== "object") return [];
    const fields = Object.keys(after);
    const corporateAction = correction.reason ===
      "Demerger: original shares retained; published acquisition-cost allocation applied."
      && !!(after as any).rawRowJson?.mergerEventId;
    // Full-history position replacements rescale the old mark to the reviewed
    // units; they do not review or freeze a market price. Recognise existing
    // receipts too, so already-confirmed replacements need no repeat write.
    const historyPositionReplacement = correction.reason?.startsWith(
      "Confirmed full-history and position replacement: ",
    ) && ["quantity", "purchaseValue", "avgCost", "currentValue"].every(field => fields.includes(field))
      && !fields.includes("marketPrice");
    return corporateAction || historyPositionReplacement
      ? fields.filter(field => field !== "currentValue" && field !== "marketPrice")
      : fields;
  })));
}

export async function overlayHoldingRows<T extends Record<string, any>>(
  tx: any,
  tenantId: string,
  family: HoldingFamily,
  rows: T[],
): Promise<Array<T & Record<string, any>>> {
  if (!rows.length) return rows;
  const history = await tx.select().from(holdingCorrections)
    .where(and(
      eq(holdingCorrections.tenantId, tenantId),
      eq(holdingCorrections.holdingFamily, family),
      inArray(holdingCorrections.holdingId, rows.map(row => row.id)),
    ))
    .orderBy(holdingCorrections.version);
  const byHolding = new Map<string, typeof history>();
  for (const correction of history) {
    const list = byHolding.get(correction.holdingId) || [];
    list.push(correction);
    byHolding.set(correction.holdingId, list);
  }
  const effective = rows.map(originalSourceValues => {
    // Reconciled STF rows retain statement identity/date alongside source evidence.
    const raw = originalSourceValues.rawRowJson;
    const sourceValues = family === "equity_line" && originalSourceValues.bucket === "STF" && raw?.reconciliationRunId
      ? { ...originalSourceValues, accountId: raw.accountId, asOfDate: raw.asOfDate }
      : originalSourceValues;
    const corrections = byHolding.get(sourceValues.id) || [];
    if (!corrections.length) {
      return family === "private_investment"
        ? { ...sourceValues, ...normalizePrivateInvestmentPricing(sourceValues) }
        : sourceValues;
    }
    const latest = corrections[corrections.length - 1];
    return {
      ...sourceValues,
      ...applyHoldingCorrectionOverlay(sourceValues, corrections, family),
      correction: {
        version: latest.version,
        mode: latest.correctionMode,
        correctedAt: latest.createdAt,
        quoteProtectedFields: quoteProtectedCorrectionFields(corrections),
        correctedFields: Array.from(new Set(corrections.flatMap((correction: { afterValues: unknown }) =>
          correction.afterValues && typeof correction.afterValues === "object"
            ? Object.keys(correction.afterValues as Record<string, unknown>)
            : []))),
        sourceValues,
      },
    };
  });
  if (family === "equity_holding") {
    const { projectPmsLedgerCapital } = await import("./pms-ledger-capital");
    const { projectReviewedIrbHolding } = await import("./reviewed-irb-history");
    return projectPmsLedgerCapital(tx, tenantId, effective.map(row => projectReviewedIrbHolding(row, tenantId)));
  }
  return effective;
}

/** Build a successor snapshot row from effective values, never UI-only metadata. */
export function successorEquityHoldingData(
  effective: Record<string, any>,
  snapshotId: string,
): Record<string, any> {
  const { id, correction: _correction, ...data } = effective;
  return { ...data, positionId: data.positionId || id || null, snapshotId };
}

export function equityHoldingIdentityCollision(
  holdingId: string,
  isin: string,
  accountId: string | null | undefined,
  debtRows: Array<{ isin: string | null; folio: string | null }>,
  holdingRows: Array<{ id: string; isin: string | null; accountId: string | null }>,
): "DEBT_FUND" | "MF_HOLDING" | null {
  const key = holdingKey(isin, accountId);
  if (debtRows.some(row => row.isin && holdingKey(row.isin, row.folio) === key)) return "DEBT_FUND";
  if (holdingRows.some(row => row.id !== holdingId && row.isin && holdingKey(row.isin, row.accountId) === key)) {
    return "MF_HOLDING";
  }
  return null;
}

async function assertEquityHoldingIdentityAvailable(
  tx: any,
  tenantId: string,
  holdingId: string,
  effective: Record<string, any>,
  debtHoldingId?: string,
): Promise<void> {
  const isin = extractHoldingIsin(
    effective.isin,
    effective.rawRowJson as Record<string, any> | null | undefined,
    effective.rawHoldingText,
  );
  if (!isin) return;

  const debtMatches = await tx.select({ id: debtFunds.id, isin: debtFunds.sourceIsin, folio: debtFunds.sourceFolio })
    .from(debtFunds)
    .where(eq(debtFunds.tenantId, tenantId));
  const currentRows = (await currentIdentityHoldingsQuery(tx, tenantId))
    .map((row: { holding: Record<string, any> }) => row.holding);
  const effectiveRows = await overlayHoldingRows(tx, tenantId, "equity_holding", currentRows);
  const shortTermRows = await tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"),
  ));
  const effectiveShortTermRows = await overlayHoldingRows(tx, tenantId, "equity_line", shortTermRows);
  const collision = equityHoldingIdentityCollision(
    holdingId,
    isin,
    effective.accountId,
    debtMatches.filter((row: { id: string }) => row.id !== debtHoldingId),
    [...effectiveRows, ...effectiveShortTermRows].map(row => {
      const rowIsin = extractHoldingIsin(row.isin, row.rawRowJson, row.rawHoldingText);
      return { id: row.id, isin: rowIsin, accountId: row.accountId };
    }),
  );
  if (collision === "DEBT_FUND") {
    throw new CorrectionInputError("This ISIN and folio already identify a current debt fund", 409);
  }
  if (collision === "MF_HOLDING") {
    throw new CorrectionInputError("This ISIN and folio already identify another current mutual fund holding", 409);
  }
}

/**
 * Overlay several holding row sets with one tenant-scoped correction query.
 * Aggregate endpoints use this to avoid a transaction/query per portfolio.
 */
export async function overlayHoldingRowSets(
  tx: any,
  tenantId: string,
  sets: Array<{ family: HoldingFamily; rows: Array<Record<string, any>> }>,
): Promise<Array<Array<Record<string, any>>>> {
  const populated = sets.filter(set => set.rows.length > 0);
  if (!populated.length) return sets.map(set => set.rows);
  const idsByFamily: Partial<Record<HoldingFamily, Set<string>>> = {};
  for (const set of populated) {
    const ids = idsByFamily[set.family] || new Set<string>();
    set.rows.forEach(row => ids.add(row.id));
    idsByFamily[set.family] = ids;
  }
  const predicates = Object.entries(idsByFamily).map(([family, ids]) => and(
    eq(holdingCorrections.holdingFamily, family),
    inArray(holdingCorrections.holdingId, Array.from(ids)),
  ));
  const history = await tx.select().from(holdingCorrections)
    .where(and(eq(holdingCorrections.tenantId, tenantId), or(...predicates)))
    .orderBy(holdingCorrections.version);
  const byHolding = new Map<string, typeof history>();
  for (const correction of history) {
    const key = `${correction.holdingFamily}:${correction.holdingId}`;
    const list = byHolding.get(key) || [];
    list.push(correction);
    byHolding.set(key, list);
  }
  return sets.map(({ family, rows }) => rows.map(sourceValues => {
    const corrections = byHolding.get(`${family}:${sourceValues.id}`) || [];
    if (!corrections.length) {
      return family === "private_investment"
        ? normalizePrivateInvestmentPricing(sourceValues)
        : sourceValues;
    }
    const latest = corrections[corrections.length - 1];
    return {
      ...applyHoldingCorrectionOverlay(sourceValues, corrections, family),
      correction: {
        version: latest.version,
        mode: latest.correctionMode,
        correctedAt: latest.createdAt,
        quoteProtectedFields: quoteProtectedCorrectionFields(corrections),
        correctedFields: Array.from(new Set(corrections.flatMap((correction: { afterValues: unknown }) =>
          correction.afterValues && typeof correction.afterValues === "object"
            ? Object.keys(correction.afterValues as Record<string, unknown>)
            : []))),
        sourceValues,
      },
    };
  }));
}

export function isLedgerIdentityCorrection(family: string, changes: Record<string, unknown>): boolean {
  const keys = Object.keys(changes);
  return (family === "equity_holding" || family === "equity_line")
    && keys.length > 0 && keys.every(key => key === "isin" || key === "accountId" || (family === "equity_holding" && key === "description"));
}

export function registerHoldingCorrectionRoutes(app: Express) {
  app.post("/api/iifl-investments/ownership-corrections/preview", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const parsed = iiflOwnershipCorrectionPreviewRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message || "Invalid ownership correction request" });
      return;
    }
    const userId = (req.user as any).id as string;
    try {
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        await tx.execute(sql`SELECT set_config('lock_timeout', '8s', true), set_config('statement_timeout', '20s', true)`);
        return previewIiflOwnershipCorrection(createIiflOwnershipCorrectionStore(tx), tenantId, parsed.data);
      });
      res.json(result);
    } catch (error: any) {
      const code = error?.cause?.code || error?.code;
      if (code === "55P03" || code === "57014") {
        res.status(503).json({ message: "Selected holdings are busy. Nothing was changed; please retry shortly." });
        return;
      }
      if (error instanceof StockHistoryLockedError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      if (error instanceof CorrectionInputError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      res.status(500).json({ message: "Unable to prepare this ownership change." });
    }
  });

  app.post("/api/iifl-investments/ownership-corrections/apply", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const parsed = iiflOwnershipCorrectionApplyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message || "Invalid ownership correction request" });
      return;
    }
    const selectedIds = new Set(parsed.data.holdingIds);
    const expectedIds = Object.keys(parsed.data.expectedVersions);
    if (expectedIds.length !== selectedIds.size || expectedIds.some(id => !selectedIds.has(id))) {
      res.status(400).json({ message: "Expected versions must match the selected holding IDs exactly." });
      return;
    }
    const userId = (req.user as any).id as string;
    try {
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        await tx.execute(sql`SELECT set_config('lock_timeout', '8s', true), set_config('statement_timeout', '20s', true)`);
        return applyIiflOwnershipCorrection(createIiflOwnershipCorrectionStore(tx), tenantId, userId, parsed.data);
      });
      res.json(result);
    } catch (error: any) {
      const code = error?.cause?.code || error?.code;
      if (code === "55P03" || code === "57014") {
        res.status(503).json({ message: "Selected holdings are busy. Nothing was changed; please retry shortly." });
        return;
      }
      if (error instanceof CorrectionInputError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      res.status(500).json({ message: "The ownership change failed; no rows were saved." });
    }
  });

  app.get("/api/holding-corrections/transaction-derived/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    res.json({
      holdingId: String(req.params.id),
      sourceKind: "TRANSACTION_DERIVED",
      canDirectEdit: false,
      correctionEndpoint: `/api/trade-transactions/${String(req.params.id)}`,
    });
  });
  app.get("/api/holding-corrections/aggregate/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    res.json({
      holdingId: String(req.params.id),
      sourceKind: "AGGREGATE",
      canDirectEdit: false,
      message: "Aggregate rows are read-only; correct an underlying constituent holding",
    });
  });

  app.get("/api/holding-corrections/:family/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const family = familyOf(String(req.params.family));
    if (!family) { res.status(404).json({ message: "Unsupported holding family" }); return; }
    const userId = (req.user as any).id as string;
    const result = await withTenantDbContext(userId, tenantId, async (tx) => {
      const source = await adapters[family].tenantRecord(tx, String(req.params.id), tenantId);
      if (!source) return null;
      const corrections = await correctionsFor(tx, tenantId, family, source.id);
      const [ledgerRow] = family === "equity_holding" || family === "equity_line"
        ? await tx.select({ id: tradeTransactions.id }).from(tradeTransactions)
            .where(and(
              eq(tradeTransactions.tenantId, tenantId),
              eq(tradeTransactions.appliedHoldingId, source.id),
              ne(tradeTransactions.entryMode, "HISTORY_ONLY"),
            ))
            .limit(1)
        : [];
      const transactionDerived = !!ledgerRow;
      return {
        family,
        holdingId: source.id,
        sourceKind: transactionDerived ? "TRANSACTION_DERIVED" : adapters[family].sourceKind(source),
        canDirectEdit: !transactionDerived,
        editableIdentityFields: family === "equity_holding" ? ["isin", "accountId", "description"]
          : family === "equity_line" ? ["isin", "accountId"] : [],
        correctionEndpoint: transactionDerived ? `/api/trade-transactions/${ledgerRow.id}` : undefined,
        correctionMode: adapters[family].sourceKind(source) === "MANUAL" ? "DIRECT" : "OVERLAY",
        version: corrections.length ? corrections[corrections.length - 1].version : 0,
        editableFields: adapters[family].editable,
        sourceValues: source,
        effectiveValues: applyHoldingCorrectionOverlay(source, corrections, family),
        corrections,
      };
    });
    if (!result) { res.status(404).json({ message: "Holding not found" }); return; }
    res.json(result);
  });

  // Positions projected from a ledger intentionally have no overwrite API.
  // Keep this route before the generic family route.
  app.post("/api/holding-corrections/transaction-derived/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    res.status(409).json({
      message: "Transaction-derived holdings cannot be overwritten; correct the underlying ledger transaction",
      correctionEndpoint: `/api/trade-transactions/${String(req.params.id)}`,
    });
  });

  app.post("/api/holding-corrections/:family/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const family = familyOf(String(req.params.family));
    if (!family) { res.status(404).json({ message: "Unsupported holding family" }); return; }
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: parsed.error.issues[0]?.message || "Invalid correction" }); return; }
    let changes: Record<string, unknown>;
    try { changes = validateHoldingChanges(adapters[family].editable, parsed.data.changes); }
    catch (error: any) { res.status(400).json({ message: error.message }); return; }
    const userId = (req.user as any).id as string;
    try {
      const result = await withTenantDbContext(userId, tenantId, async (tx) => {
        // These limits roll back a blocked correction, without affecting imports
        // or leaving session settings on the pooled connection.
        await tx.execute(sql`SELECT set_config('lock_timeout', '8s', true), set_config('statement_timeout', '20s', true)`);
        if (family === "private_equity") {
          await acquireManualAssetWriteLock(tx, tenantId, "PRIVATE_EQUITY", String(req.params.id));
        }
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":" + family + ":" + String(req.params.id)}))`);
        const source = await adapters[family].tenantRecord(tx, String(req.params.id), tenantId);
        if (!source) return null;
        if (family === "equity_holding" && (source.rawRowJson as any)?.__removedDirectStock) {
          throw new CorrectionInputError("This holding was removed. Add a new entry instead.", 409);
        }
        if (family === "equity_holding" || family === "equity_line") {
          const [ledgerRow] = await tx.select({ id: tradeTransactions.id }).from(tradeTransactions)
            .where(and(
              eq(tradeTransactions.tenantId, tenantId),
              eq(tradeTransactions.appliedHoldingId, source.id),
              ne(tradeTransactions.entryMode, "HISTORY_ONLY"),
            ))
            .limit(1);
          if (ledgerRow && !isLedgerIdentityCorrection(family, changes)) {
            throw new CorrectionInputError(
              "Transaction-derived holdings cannot be overwritten; correct the underlying ledger transaction",
              409,
              `/api/trade-transactions/${ledgerRow.id}`,
            );
          }
        }
        if ("entityId" in changes && changes.entityId !== null) {
          if (typeof changes.entityId !== "string") throw new CorrectionInputError("entityId must be a string or null");
          const [entity] = await tx.select({ id: entities.id }).from(entities)
            .where(and(eq(entities.id, changes.entityId), eq(entities.tenantId, tenantId))).limit(1);
          if (!entity) throw new CorrectionInputError("Invalid entity for this workspace");
        }
        const history = await correctionsFor(tx, tenantId, family, source.id);
        const version = history.length ? history[history.length - 1].version : 0;
        if (version !== parsed.data.expectedVersion) {
          return { conflict: true as const, version };
        }
         const before = applyHoldingCorrectionOverlay(source, history, family);
         if (parsed.data.unitsOnly) {
           if (family !== "equity_holding" || Object.keys(changes).length !== 1 || !("quantity" in changes)) {
             throw new CorrectionInputError("A unit correction may only change the unit quantity.");
           }
           const [parent] = await tx.select({ type: portfolios.type })
             .from(snapshots).innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
             .where(and(eq(snapshots.id, source.snapshotId), eq(portfolios.tenantId, tenantId)));
           if (parent?.type !== "ALTERNATIVES") {
             throw new CorrectionInputError("Unit-only correction is available for Alternative investments.");
           }
           try { changes = alternativeUnitCorrection(before, changes.quantity); }
           catch (error: any) { throw new CorrectionInputError(error.message); }
         }
         if (family === "equity_holding") {
           const [parent] = await tx.select({ portfolio: portfolios }).from(snapshots)
             .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId)).where(eq(snapshots.id, source.snapshotId));
           if (parent && (parent.portfolio.type === "DIRECT_EQUITY" || isReviewedIrbPortfolio(parent.portfolio, tenantId))) {
             await assertLockedStockPositionChange(tx, tenantId, {
               ...projectReviewedIrbHolding(before, tenantId), portfolioId: parent.portfolio.id,
               entityId: before.entityId || parent.portfolio.entityId || null,
               currency: before.currency || parent.portfolio.currency || "INR",
             }, changes);
           }
         }
         if (family === "private_investment") {
           try { changes = reconcilePrivateInvestmentEdit(before, changes); }
           catch (error: any) { throw new CorrectionInputError(error.message); }
         }
         const after = family === "private_investment"
           ? applyHoldingCorrectionOverlay(before, [{ afterValues: changes }], family)
           : { ...before, ...changes };
         if ((family === "equity_holding" || family === "equity_line") && ("isin" in changes || "accountId" in changes)) {
           await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
           await assertEquityHoldingIdentityAvailable(tx, tenantId, source.id, after);
         }
         if (family === "debt_fund" && ("sourceIsin" in changes || "sourceFolio" in changes)) {
           await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${investmentIdentityWriteLockKey(tenantId)}))`);
           await assertEquityHoldingIdentityAvailable(tx, tenantId, source.id, {
             isin: after.sourceIsin, accountId: after.sourceFolio,
           }, source.id);
           // These are the canonical identity columns consumed by reconciliation
           // and database uniqueness guards. Retain their previous values in the
           // append-only correction below, in the same transaction.
           await tx.update(debtFunds).set({
             ...("sourceIsin" in changes ? { sourceIsin: changes.sourceIsin as string } : {}),
             ...("sourceFolio" in changes ? { sourceFolio: changes.sourceFolio as string } : {}),
           }).where(and(eq(debtFunds.id, source.id), eq(debtFunds.tenantId, tenantId)));
         }
        // Identity metadata stays audited and never rewrites source trades.
        // equity_line folios live in the overlay, not an undeclared DB column.
        const mode = (family === "private_equity" && "latestEntryDate" in changes)
          || (family === "equity_line" && ("isin" in changes || "accountId" in changes))
          ? "OVERLAY" : adapters[family].sourceKind(source) === "MANUAL" ? "DIRECT" : "OVERLAY";
        if (mode === "DIRECT") {
          const directChanges = family === "private_investment"
            ? {
                ...changes,
                quantity: after.quantity,
                avgCost: after.avgCost,
                marketPrice: after.marketPrice,
                amountInvested: after.amountInvested,
                currentValuation: after.currentValuation,
                moic: after.moic,
                irr: after.irr,
              }
            : changes;
          await tx.update(adapters[family].table).set(directChanges).where(eq(adapters[family].table.id, source.id));
        }
        const [correction] = await tx.insert(holdingCorrections).values({
          tenantId,
          holdingFamily: family,
          holdingId: source.id,
          correctionMode: mode,
          version: version + 1,
          beforeValues: before,
          // Persist only the reviewed delta. Replaying a copied full row would
          // mask legitimate source changes made later (for example, a new
          // ledger-backed trade that changes quantity or value).
          afterValues: changes,
          reason: parsed.data.reason,
          actorUserId: userId,
        }).returning();
        return { conflict: false as const, correction, effectiveValues: after, sourceValues: source };
      });
      if (!result) { res.status(404).json({ message: "Holding not found" }); return; }
      if (result.conflict) {
        res.status(409).json({ message: "Holding was corrected by another user", currentVersion: result.version });
        return;
      }
      res.status(201).json(result);
    } catch (error: any) {
      const code = error?.cause?.code || error?.code;
      if (code === "55P03" || code === "57014") {
        res.status(503).json({ message: "The holding is busy. This correction was rolled back; your changes were not saved. Please retry shortly." });
        return;
      }
      if (error instanceof CorrectionInputError) {
        res.status(error.status).json({ message: error.message, correctionEndpoint: error.correctionEndpoint });
        return;
      }
      res.status(500).json({ message: error.message || "Correction failed" });
    }
  });
}

class CorrectionInputError extends Error {
  constructor(message: string, readonly status = 400, readonly correctionEndpoint?: string) {
    super(message);
  }
}