import type { Express, Request, Response } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  equityHoldings,
  lrsAdvisors,
  lrsEntryMetadata,
  lrsRecordHistoryEvents,
  portfolios,
  snapshots,
  tradeTransactions,
} from "@shared/schema";
import {
  isLrsCouponInstrument,
  isRecognizedLrsInvestmentType,
  toLrsDisplayInvestmentType,
} from "@shared/lrs-entry";
import { isLrsIncomeAction, type LrsRecordHistoryAction } from "@shared/lrs-record-history";
import { resolveInvestmentCurrency } from "@shared/investment-currency";
import { normalizeDateToIso } from "./xirr";
import { buildLrsStatementContinuity } from "./lrs-statement-continuity";
import { applyConfirmedChitraHistory, applyConfirmedGoldHistory, applyConfirmedMetaHistory, isReviewedLrsPosition, isReviewedMetaSettlement, selectReviewedLrsCalculationRows } from "./lrs-reviewed-calculation";
import type { TenantDbTx, TenantRole } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import {
  projectHoldingLedger,
  selectHoldingLedgerRows,
  selectCurrentLedgerVersions,
  type HoldingLedgerDiagnostic,
} from "./holding-xirr-cashflows";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

const commonHistoryFields = {
  tradeDate: z.string().regex(isoDate).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Invalid trade date"),
  currency: z.string().trim().min(3).max(12).regex(/^[A-Za-z][A-Za-z0-9._-]*$/),
  notes: z.string().max(10_000).nullable().optional(),
};

const tradeHistoryFields = {
  ...commonHistoryFields,
  quantity: z.number().finite().positive(),
  price: z.number().finite().nonnegative(),
  fees: z.number().finite().nonnegative().default(0),
};

const dividendHistoryFields = {
  ...commonHistoryFields,
  grossAmount: z.number().finite().positive(),
  taxWithheld: z.number().finite().nonnegative().default(0),
};

const splitHistoryFields = {
  ...commonHistoryFields,
  // Signed unit delta: positive for additional post-split units, negative for
  // a consolidation. It is explicit record evidence and is never inferred.
  quantity: z.number().finite().refine((value) => value !== 0, "Split adjustment must be nonzero"),
};

const tradeHistorySchema = z.object({ action: z.enum(["BUY", "SELL"]), ...tradeHistoryFields }).strict().superRefine((value, context) => {
  if (!Number.isFinite(value.quantity * value.price + value.fees)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "Derived amount must be finite" });
  }
  if (value.action === "SELL" && value.fees > value.quantity * value.price) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fees"], message: "Fees cannot exceed sale amount" });
  }
});

const dividendHistorySchema = z.object({ action: z.enum(["DIVIDEND", "INTEREST"]), ...dividendHistoryFields }).strict()
  .refine((value) => value.taxWithheld <= value.grossAmount, {
    path: ["taxWithheld"], message: "Tax withheld cannot exceed gross income",
  });

const splitHistorySchema = z.object({ action: z.literal("SPLIT"), ...splitHistoryFields }).strict();

export const lrsHistoryInputSchema = z.union([tradeHistorySchema, dividendHistorySchema, splitHistorySchema]);

const revisionVersionFields = {
  version: z.number().int().positive().optional(),
  metadataVersion: z.number().int().positive().optional(),
};
const lrsHistoryRevisionSchema = z.union([
  z.object({ action: z.enum(["BUY", "SELL"]), ...tradeHistoryFields, ...revisionVersionFields }).strict().superRefine((value, context) => {
    if (!Number.isFinite(value.quantity * value.price + value.fees)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "Derived amount must be finite" });
    }
    if (value.action === "SELL" && value.fees > value.quantity * value.price) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["fees"], message: "Fees cannot exceed sale amount" });
    }
  }),
  z.object({ action: z.enum(["DIVIDEND", "INTEREST"]), ...dividendHistoryFields, ...revisionVersionFields }).strict()
    .refine((value) => value.taxWithheld <= value.grossAmount, {
      path: ["taxWithheld"], message: "Tax withheld cannot exceed gross income",
    }),
  z.object({ action: z.literal("SPLIT"), ...splitHistoryFields, ...revisionVersionFields }).strict(),
]).refine((value) => value.version !== undefined || value.metadataVersion !== undefined, {
  message: "Version is required",
}).refine((value) => value.version === undefined || value.metadataVersion === undefined || value.version === value.metadataVersion, {
  message: "Version fields must match",
});

export function deriveLrsHistoryAmount(input: {
  action: "BUY" | "SELL"; quantity: number; price: number; fees: number;
}): number {
  const gross = input.quantity * input.price;
  return input.action === "BUY" ? gross + input.fees : gross - input.fees;
}

export function deriveLrsDividendAmounts(input: { grossAmount: number; taxWithheld: number }) {
  const netAmount = Number((input.grossAmount - input.taxWithheld).toPrecision(15));
  return { grossAmount: input.grossAmount, taxWithheld: input.taxWithheld, netAmount };
}

function deriveHistoryStorageValues(input: z.infer<typeof lrsHistoryInputSchema>) {
  if (input.action === "DIVIDEND" || input.action === "INTEREST") {
    const dividend = deriveLrsDividendAmounts(input);
    return {
      quantity: null, price: null, fees: 0, amount: dividend.netAmount,
      ...dividend,
    };
  }
  if (input.action === "SPLIT") {
    return {
      quantity: input.quantity, price: null, fees: 0, amount: 0,
      grossAmount: null, taxWithheld: null, netAmount: null,
    };
  }
  if (!("fees" in input)) throw new Error("Unsupported LRS history action");
  return {
    quantity: input.quantity, price: input.price, fees: input.fees,
    amount: deriveLrsHistoryAmount(input),
    grossAmount: null, taxWithheld: null, netAmount: null,
  };
}

type Dependencies = {
  resolveTenantId(req: Request, res: Response): Promise<string | null>;
  checkRole(req: Request, res: Response, tenantId: string, role: TenantRole): Promise<boolean>;
  userId(req: Request): string;
  withTenant<T>(userId: string, tenantId: string, callback: (tx: TenantDbTx) => Promise<T>): Promise<T>;
  invalidateDashboardCache(tenantId: string): void;
};

type ScopedHolding = {
  holding: typeof equityHoldings.$inferSelect;
  metadata: typeof lrsEntryMetadata.$inferSelect | null;
  portfolio: typeof portfolios.$inferSelect;
  snapshotAsOfDate: string;
  snapshotCreatedAt?: Date | string;
};

const routeParam = (req: Request, name: string): string => {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] : value;
};

function objectValue(value: unknown, key: string): string | null {
  if (!value || typeof value !== "object") return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === "string" && found ? found : null;
}

async function loadScopedLrsHoldings(tx: TenantDbTx, tenantId: string) {
  return tx.select({
    holding: equityHoldings,
    metadata: lrsEntryMetadata,
    portfolio: portfolios,
    snapshotAsOfDate: snapshots.asOfDate,
    snapshotCreatedAt: snapshots.createdAt,
  }).from(equityHoldings)
    .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .leftJoin(lrsEntryMetadata, and(
      eq(lrsEntryMetadata.holdingId, equityHoldings.id),
      eq(lrsEntryMetadata.tenantId, tenantId),
    ))
    .where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "FOREIGN_STOCKS")));
}

export type LrsHistoryReadSnapshot = {
  tenantId: string;
  rows: ScopedHolding[];
  trades: Array<typeof tradeTransactions.$inferSelect>;
  events: Array<typeof lrsRecordHistoryEvents.$inferSelect>;
  correctedHoldings: Map<string, typeof equityHoldings.$inferSelect & Record<string, any>>;
};

const statementContinuityBySnapshot = new WeakMap<LrsHistoryReadSnapshot, ReturnType<typeof buildLrsStatementContinuity<ScopedHolding>>>();

/** An explicit record revision can replace an automatically retired settlement
 * companion, but can never revive a directly corrected/reversed trade. */
function currentLrsImportedEvidence(
  trades: Array<typeof tradeTransactions.$inferSelect>,
  events: Array<typeof lrsRecordHistoryEvents.$inferSelect>,
) {
  const retiredIds = new Set(trades.flatMap(row => [
    row.reversalOfTransactionId, row.correctionOfTransactionId,
    row.reversalOfTransactionId ? row.id : null,
  ]).filter((id): id is string => !!id));
  const retainedEvents = events.filter(event => !retiredIds.has(event.sourceTradeTransactionId || event.recordId));
  const revisedIds = new Set(retainedEvents.map(event => event.sourceTradeTransactionId || event.recordId));
  const activeIds = new Set(selectCurrentLedgerVersions(trades).map(row => row.id));
  return {
    rows: trades.filter(row => activeIds.has(row.id) || (!retiredIds.has(row.id) &&
      (revisedIds.has(row.id) || isReviewedMetaSettlement(row)))),
    events: retainedEvents,
  };
}

/** Request-local evidence only; never shared across tenants or cached after edits. */
export async function loadLrsHistoryReadSnapshot(tx: TenantDbTx, tenantId: string): Promise<LrsHistoryReadSnapshot> {
  const rows = await loadScopedLrsHoldings(tx, tenantId);
  const ids = rows.map(row => row.holding.id);
  const [trades, events, corrected] = await Promise.all([
    ids.length ? tx.select().from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantId),
    )) : [],
    ids.length ? tx.select().from(lrsRecordHistoryEvents).where(and(
      eq(lrsRecordHistoryEvents.tenantId, tenantId), inArray(lrsRecordHistoryEvents.holdingId, ids),
    )) : [],
    overlayHoldingRows(tx, tenantId, "equity_holding", rows.map(row => row.holding)),
  ]);
  return {
    tenantId, rows: rows as ScopedHolding[], trades, events,
    correctedHoldings: new Map(corrected.map(row => [row.id, row as typeof equityHoldings.$inferSelect])),
  };
}

async function loadLineage(tx: TenantDbTx, tenantId: string, targetId: string, snapshot?: LrsHistoryReadSnapshot, statementContinuity = false) {
  if (snapshot && snapshot.tenantId !== tenantId) throw new Error("LRS history snapshot tenant mismatch");
  const rows = snapshot?.rows ?? await loadScopedLrsHoldings(tx, tenantId);
  const byId = new Map(rows.map((row) => [row.holding.id, row as ScopedHolding]));
  const target = byId.get(targetId);
  if (!target) return null;
  if (statementContinuity) {
    let lookup = snapshot ? statementContinuityBySnapshot.get(snapshot) : undefined;
    if (!lookup) {
      lookup = buildLrsStatementContinuity(rows as ScopedHolding[]);
      if (snapshot) statementContinuityBySnapshot.set(snapshot, lookup);
    }
    if (lookup.invalidIds.has(targetId)) return null;
    const linked = lookup.get(targetId);
    if (linked) return {
      target, current: { ...linked.head, metadata: linked.metadata } as ScopedHolding,
      ids: linked.ids,
    };
  }

  const adjacency = new Map<string, Set<string>>();
  const connect = (left: string, right: string | null) => {
    if (!right || !byId.has(right)) return;
    if (!adjacency.has(left)) adjacency.set(left, new Set());
    if (!adjacency.has(right)) adjacency.set(right, new Set());
    adjacency.get(left)!.add(right);
    adjacency.get(right)!.add(left);
  };
  for (const row of rows) {
    connect(row.holding.id, objectValue(row.holding.rawRowJson, "supersedesHoldingId"));
    connect(row.holding.id, objectValue(row.metadata?.deletionSnapshot, "successorHoldingId"));
    const deletedHolding = row.metadata?.deletionSnapshot && typeof row.metadata.deletionSnapshot === "object"
      ? (row.metadata.deletionSnapshot as any).holding : null;
    connect(row.holding.id, objectValue(deletedHolding?.rawRowJson, "supersedesHoldingId"));
  }
  const ids = new Set<string>([targetId]);
  const queue = [targetId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const linked of Array.from(adjacency.get(current) || [])) {
      if (!ids.has(linked)) { ids.add(linked); queue.push(linked); }
    }
  }
  let current = target;
  if (statementContinuity) {
    let lookup = snapshot ? statementContinuityBySnapshot.get(snapshot) : undefined;
    if (!lookup) {
      lookup = buildLrsStatementContinuity(rows as ScopedHolding[]);
      if (snapshot) statementContinuityBySnapshot.set(snapshot, lookup);
    }
    const continuity = lookup.get(targetId);
    if (continuity) {
      for (const id of continuity.ids) ids.add(id);
      current = { ...continuity.head, metadata: continuity.metadata } as ScopedHolding;
    }
  }
  const visited = new Set<string>();
  while (!visited.has(current.holding.id)) {
    visited.add(current.holding.id);
    const declaredSuccessor = objectValue(current.metadata?.deletionSnapshot, "successorHoldingId");
    const inferredSuccessors = rows.filter((row) =>
      objectValue(row.holding.rawRowJson, "supersedesHoldingId") === current.holding.id);
    const next = declaredSuccessor ? byId.get(declaredSuccessor) : (
      inferredSuccessors.length === 1 ? byId.get(inferredSuccessors[0].holding.id) : undefined
    );
    if (!next || !ids.has(next.holding.id)) break;
    current = next as ScopedHolding;
  }
  return { target, current, ids: Array.from(ids) };
}

function displayEvent(row: typeof lrsRecordHistoryEvents.$inferSelect) {
  return {
    id: row.recordId,
    version: row.version,
    metadataVersion: row.version,
    action: row.action as LrsRecordHistoryAction,
    tradeDate: row.tradeDate,
    quantity: row.quantity,
    price: row.price,
    fees: row.fees,
    amount: isLrsIncomeAction(row.action) ? row.netAmount : row.amount,
    grossAmount: row.grossAmount,
    taxWithheld: row.taxWithheld,
    netAmount: row.netAmount,
    currency: row.currency,
    notes: row.notes,
    source: row.source as "manual" | "imported",
    isRecordHistoryRevision: true as const,
  };
}

export function importedDisplay(row: typeof tradeTransactions.$inferSelect) {
  const action = row.action as "BUY" | "SELL" | "DIVIDEND" | "INTEREST";
  const income = isLrsIncomeAction(action);
  const quantity = income ? null : Number(row.quantity);
  const price = income ? null : Number(row.price ?? 0);
  const fees = income ? 0 : Number(row.charges ?? 0);
  const amount = income ? Math.abs(Number(row.signedCashAmount ?? row.amount))
    : row.evidenceJson?.reviewedHistoryCashAmount === true && row.signedCashAmount != null &&
      Number.isFinite(Number(row.signedCashAmount))
      ? Math.abs(Number(row.signedCashAmount))
      : deriveLrsHistoryAmount({ action: action as "BUY" | "SELL", quantity: quantity!, price: price!, fees });
  return {
    id: row.id,
    version: 1,
    metadataVersion: 1,
    action,
    tradeDate: income ? row.valueDate || row.tradeDate : row.tradeDate,
    quantity,
    price,
    fees,
    amount,
    grossAmount: null,
    taxWithheld: null,
    // Imported cash evidence establishes the receipt, not its gross/tax split.
    netAmount: income ? amount : null,
    currency: (row.currency || "USD").toUpperCase(),
    notes: row.notes,
    source: "imported" as const,
    isRecordHistoryRevision: false as const,
  };
}

export type EffectiveLrsRecordHistoryTransaction =
  | ReturnType<typeof displayEvent>
  | ReturnType<typeof importedDisplay>;

export function resolveLrsValuationQuantity(input: {
  nativeCurrentValue: unknown;
  nativeMarketPrice: unknown;
  effectiveQuantity: number;
}): number {
  const value = Number(input.nativeCurrentValue);
  const price = Number(input.nativeMarketPrice);
  const inferred = value > 0 && Number.isFinite(value) && price > 0 && Number.isFinite(price)
    ? value / price
    : null;
  return inferred != null && Number.isFinite(inferred) && inferred >= 0
    ? inferred
    : input.effectiveQuantity;
}

export function applyEffectiveLrsHistoryToTerminal<T extends {
  quantity: number | null;
  currentValue: number | null;
  valuationDate: string | null;
  valuationQuantity?: number | null;
  investmentType?: string | null;
}>(transactions: EffectiveLrsRecordHistoryTransaction[], terminal: T): T {
  // ELN histories can mix note counts with face/notional amounts. Preserve
  // statement values and let coverage validation flag incompatible history.
  if (terminal.investmentType?.startsWith("ELN")) return terminal;
  if (!terminal.valuationDate || !/^\d{4}-\d{2}-\d{2}$/.test(terminal.valuationDate)) return terminal;
  let purchased = 0;
  let sold = 0;
  let hasPurchase = false;
  for (const transaction of transactions) {
    if (isLrsIncomeAction(transaction.action) || transaction.tradeDate > terminal.valuationDate) continue;
    const quantity = Number(transaction.quantity);
    if (!Number.isFinite(quantity) ||
        (transaction.action === "SPLIT" ? quantity === 0 : quantity <= 0)) return terminal;
    if (transaction.action === "SPLIT") {
      purchased += quantity;
    } else if (transaction.action === "BUY") {
      purchased += quantity;
      hasPurchase = true;
    } else {
      sold += quantity;
    }
  }
  const originalQuantity = Number(terminal.quantity || 0);
  const valuationQuantity = Number(terminal.valuationQuantity ?? originalQuantity);
  const tolerance = Math.max(1e-6, Math.abs(originalQuantity) * 1e-5);
  const remaining = purchased - sold;
  if (!hasPurchase || purchased + tolerance < originalQuantity || remaining < -tolerance) return terminal;
  const quantity = Math.abs(remaining) <= tolerance ? 0 : remaining;
  // Scale only from the quantity represented by the terminal valuation.
  // A correction overlay can carry an older quantity while retained native
  // valuation evidence already reflects the post-sale source quantity.
  const currentValue = terminal.currentValue != null && valuationQuantity > 0
    ? terminal.currentValue * (quantity / valuationQuantity)
    : terminal.currentValue;
  return { ...terminal, quantity, currentValue };
}

/**
 * Canonical current projection for record-only history. Consumers such as
 * performance/XIRR must use this projection so imported evidence is overlaid
 * exactly once by its append-only manual revisions.
 */
export async function loadEffectiveLrsRecordHistory(
  tx: TenantDbTx,
  tenantId: string,
  holdingId: string,
  snapshot?: LrsHistoryReadSnapshot,
): Promise<EffectiveLrsRecordHistoryTransaction[] | null> {
  const lineage = await loadLineage(tx, tenantId, holdingId, snapshot, true);
  if (!lineage) return null;
  const [events, allImported] = snapshot ? [
    snapshot.events.filter(row => lineage.ids.includes(row.holdingId)),
    snapshot.trades,
  ] : await Promise.all([
    tx.select().from(lrsRecordHistoryEvents).where(and(
      eq(lrsRecordHistoryEvents.tenantId, tenantId),
      inArray(lrsRecordHistoryEvents.holdingId, lineage.ids),
    )),
    tx.select().from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantId),
    )),
  ]);
  // Corrections can move to another holding or action. Resolve the complete
  // tenant ledger before selecting this lineage, including for buys and sales.
  const resolved = currentLrsImportedEvidence(allImported, events);
  const imported = applyConfirmedChitraHistory(applyConfirmedGoldHistory(applyConfirmedMetaHistory(resolved.rows.filter(row =>
    row.appliedHoldingId && lineage.ids.includes(row.appliedHoldingId)).map(row => ({
      ...row, appliedHoldingId: lineage.current.holding.id, portfolioId: lineage.current.portfolio.id,
    }))))).filter(row => ["BUY", "SELL", "DIVIDEND", "INTEREST"].includes(row.action || ""));
  const latest = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const event of resolved.events) {
    if (!latest.has(event.recordId) || latest.get(event.recordId)!.version < event.version) {
      latest.set(event.recordId, event);
    }
  }
  const output: EffectiveLrsRecordHistoryTransaction[] = [];
  // Reuse ledger versioning and linked cash/security deduplication for imported
  // income. Adding a manual coupon must not discard or duplicate earlier receipts.
  const incomeIds = new Set(lineage.ids.flatMap(id =>
    selectHoldingLedgerRows({
      holding: { ...lineage.current.holding, id, currency: resolveInvestmentCurrency(lineage.current.holding, lineage.current.portfolio) },
      portfolioId: lineage.current.portfolio.id,
      transactions: imported,
      allowIdentityMatch: false,
    }).rows.filter(row => isLrsIncomeAction(row.action)).map(row => row.id),
  ));
  for (const trade of imported) {
    if (isLrsIncomeAction(trade.action) && !incomeIds.has(trade.id)) continue;
    const override = latest.get(trade.id);
    if (override) {
      latest.delete(trade.id);
      if (!override.isDeleted) output.push(displayEvent(override));
    } else {
      output.push(importedDisplay(trade));
    }
  }
  for (const event of Array.from(latest.values())) {
    if (!event.isDeleted) output.push(displayEvent(event));
  }
  return output.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id));
}

/** The reconstruction page consumes the same connected, native-currency history as XIRR. */
export async function loadEffectiveLrsPositionTrades(tx: TenantDbTx, tenantId: string, holdingId: string) {
  const snapshot = await loadLrsHistoryReadSnapshot(tx, tenantId);
  const lineage = await loadLineage(tx, tenantId, holdingId, snapshot, true);
  if (!lineage) return null;
  const history = await loadEffectiveLrsRecordHistory(tx, tenantId, holdingId, snapshot);
  return projectLrsPositionTrades(history || [], snapshot.trades.filter(row =>
    !!row.appliedHoldingId && lineage.ids.includes(row.appliedHoldingId)),
  { holdingId, portfolioId: lineage.target.portfolio.id, entityId: lineage.current.holding.entityId });
}

export function projectLrsPositionTrades(
  history: EffectiveLrsRecordHistoryTransaction[],
  originals: Array<typeof tradeTransactions.$inferSelect>,
  position: { holdingId: string; portfolioId: string; entityId: string | null },
) {
  const byId = new Map(originals.map(row => [row.id, row]));
  const activeIds = new Set(history.map(row => row.id));
  const identity = { appliedHoldingId: position.holdingId, resolvedHoldingId: position.holdingId,
    portfolioId: position.portfolioId, entityId: position.entityId };
  return [
    ...originals.filter(row => !activeIds.has(row.id)).map(row => ({ ...row, ...identity,
      isCurrentVersion: false, historySuperseded: true })),
    ...history.map(row => ({ ...byId.get(row.id), ...identity, id: row.id, action: row.action,
      tradeDate: row.tradeDate, quantity: row.quantity ?? 0, price: row.price,
      amount: row.amount, currency: row.currency, charges: row.fees,
      grossAmount: row.grossAmount, withholdingTax: row.taxWithheld, notes: row.notes,
      legKind: null, linkedEventId: null, reversalOfTransactionId: null, correctionOfTransactionId: null,
      isCurrentVersion: true, historySuperseded: false })),
  ];
}

/** The corrected/manual lineage head supplies the terminal LRS valuation. */
export async function loadEffectiveLrsCurrentHolding(
  tx: TenantDbTx, tenantId: string, holdingId: string,
  snapshot?: LrsHistoryReadSnapshot,
): Promise<{
  holdingId: string; entityId: string | null; instrumentName: string;
  isActive: boolean; advisorId: string | null;
  quantity: number; valuationQuantity: number; currentValue: number | null;
  valuationDate: string | null; currency: string | null; irr: number | null;
  investmentType: string | null;
} | null> {
  const lineage = await loadLineage(tx, tenantId, holdingId, snapshot, true);
  if (!lineage) return null;
  const holding = snapshot
    ? snapshot.correctedHoldings.get(lineage.current.holding.id)
    : (await overlayHoldingRows(tx, tenantId, "equity_holding", [lineage.current.holding]))[0];
  if (!holding) return null;
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  const currency = resolveInvestmentCurrency(holding, lineage.current.portfolio);
  const storedCurrency = String(holding.currency || lineage.current.portfolio.currency || "").trim().toUpperCase();
  const correctedFields = new Set<string>(
    Array.isArray(holding.correction?.correctedFields)
      ? holding.correction.correctedFields
      : [],
  );
  const hasCorrectedCurrentValue = correctedFields.has("currentValue");
  const nativeCurrentValue = raw.nativeCurrentValue == null || raw.nativeCurrentValue === ""
    ? Number.NaN
    : Number(raw.nativeCurrentValue);
  const storedNativeCurrentValue = storedCurrency === currency &&
    holding.currentValue != null &&
    Number.isFinite(Number(holding.currentValue));
  const investmentType = lineage.current.metadata?.investmentType
    ?? (typeof raw.investmentType === "string" ? raw.investmentType : null);
  const valuationQuantity = hasCorrectedCurrentValue || investmentType?.startsWith("ELN")
    ? Number(holding.quantity)
    : resolveLrsValuationQuantity({
        nativeCurrentValue: raw.nativeCurrentValue,
        nativeMarketPrice: raw.nativeMarketPrice,
        effectiveQuantity: holding.quantity,
      });
  const currentValue = hasCorrectedCurrentValue && storedNativeCurrentValue
    ? Number(holding.currentValue)
    : Number.isFinite(nativeCurrentValue)
    ? nativeCurrentValue
    : storedNativeCurrentValue ? Number(holding.currentValue) : null;
  return {
    holdingId: lineage.current.holding.id,
    entityId: lineage.current.holding.entityId ?? lineage.current.portfolio.entityId ?? null,
    instrumentName: holding.companyName,
    isActive: !lineage.current.metadata?.deletedAt,
    advisorId: lineage.current.metadata?.advisorId ?? null,
    quantity: holding.quantity,
    valuationQuantity,
    currentValue,
    // Explicit manual valuation dates are authoritative. Imported/corrected
    // statement rows use their own source snapshot date, matching the LRS
    // current-view response without introducing a live quote valuation.
    // Native imported value and source snapshot date form one observation.
    // A correction to a holding already stored in its native currency corrects
    // that same source-snapshot observation, so it retains the snapshot date.
    valuationDate: lineage.current.metadata?.isManualEntry
      ? normalizeDateToIso(lineage.current.metadata.valuationDate)
      : (Number.isFinite(nativeCurrentValue) || storedNativeCurrentValue
          ? normalizeDateToIso(lineage.current.snapshotAsOfDate)
          : null),
    currency,
    irr: holding.irr,
    investmentType,
  };
}

export function mergeLrsRecordRevisionsIntoLedger(
  currentRows: Array<typeof tradeTransactions.$inferSelect>,
  events: Array<typeof lrsRecordHistoryEvents.$inferSelect>,
  holdingId: string,
  portfolioId: string,
): Array<typeof tradeTransactions.$inferSelect> {
  const latest = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const event of events) {
    const prior = latest.get(event.recordId);
    if (!prior || prior.version < event.version) latest.set(event.recordId, event);
  }
  const revisionTargets = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const event of Array.from(latest.values())) {
    if (event.sourceTradeTransactionId) revisionTargets.set(event.sourceTradeTransactionId, event);
  }
  const revisedLinkedEvents = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const row of currentRows) {
    const event = revisionTargets.get(row.id);
    if (event && row.linkedEventId) revisedLinkedEvents.set(row.linkedEventId, event);
  }
  const revisedUnlinkedCashRows = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const sourceRow of currentRows) {
    const event = revisionTargets.get(sourceRow.id);
    if (!event || Number(sourceRow.quantity) <= 0 || !sourceRow.appliedHoldingId) continue;
    const sourceAmount = Math.abs(Number(
      sourceRow.signedCashAmount ?? sourceRow.amount
        ?? (Number(sourceRow.quantity) * Number(sourceRow.price)),
    ));
    for (const candidate of currentRows) {
      if (!candidate.id || candidate.id === sourceRow.id ||
          candidate.appliedHoldingId !== sourceRow.appliedHoldingId ||
          candidate.action !== sourceRow.action ||
          (candidate.currency || "") !== (sourceRow.currency || "") ||
          Number(candidate.quantity) !== 0) continue;
      const candidateAmount = Math.abs(Number(candidate.signedCashAmount ?? candidate.amount));
      const sourceDate = new Date(`${sourceRow.tradeDate}T00:00:00Z`).getTime();
      const candidateDate = new Date(`${candidate.tradeDate}T00:00:00Z`).getTime();
      const closeDate = Number.isFinite(sourceDate) && Number.isFinite(candidateDate) &&
        Math.abs(sourceDate - candidateDate) <= 86_400_000;
      if (closeDate && sourceAmount > 0 && candidateAmount > 0 &&
          Math.abs(sourceAmount - candidateAmount) <= Math.max(1, sourceAmount * 0.02)) {
        revisedUnlinkedCashRows.set(candidate.id, event);
      }
    }
  }
  const filteredRows = currentRows.filter((row) => {
    const event = revisionTargets.get(row.id);
    const linkedSecurityRevision = row.legKind === "CASH" && row.linkedEventId
      ? revisedLinkedEvents.get(row.linkedEventId)
      : null;
    const controllingRevision = event ?? linkedSecurityRevision ??
      (row.id ? revisedUnlinkedCashRows.get(row.id) : undefined);
    if (!controllingRevision) return true;
    const revisedAmount = Math.abs(Number(controllingRevision.amount));
    const oldAmount = Math.abs(Number(row.signedCashAmount ?? row.amount));
    const economicsChanged = !Number.isFinite(revisedAmount) || !Number.isFinite(oldAmount)
      || Math.abs(revisedAmount - oldAmount) > Math.max(0.01, revisedAmount * 1e-6);
    if (!economicsChanged && controllingRevision.action !== "SPLIT" && !controllingRevision.isDeleted) return true;
    // A cash leg carrying the old economics is no longer evidence for the
    // revised security event. Remove it rather than allowing stale cash to
    // override the revised amount; a matching companion remains authoritative
    // and retains its own settlement date.
    if ((row.id != null && revisedUnlinkedCashRows.has(row.id)) ||
      (row.legKind === "CASH" && (
      (row.linkedEventId != null && revisedLinkedEvents.has(row.linkedEventId)) ||
      (row.appliedHoldingId === controllingRevision.holdingId &&
        row.action === controllingRevision.action &&
        Number(row.quantity) === 0)
    ))) return false;
    return true;
  });
  const revised = filteredRows.flatMap((row) => {
    const event = Array.from(latest.values()).find(candidate =>
      (candidate.sourceTradeTransactionId || candidate.recordId) === row.id);
    if (!event) return [row];
    latest.delete(event.recordId);
    if (event.isDeleted) return [];
    return [{
      ...row,
      action: event.action,
      tradeDate: event.tradeDate,
      quantity: event.quantity ?? 0,
      price: event.price,
      charges: event.fees,
      amount: event.amount,
      grossAmount: event.grossAmount,
      currency: event.currency,
      signedCashAmount: null,
      linkedEventId: row.linkedEventId,
      // Keep stale settlement metadata on a corrected security record; the
      // projection deliberately uses its revised tradeDate unless a distinct
      // cash companion supplies its own settlement observation.
      valueDate: row.valueDate,
    }];
  });
  for (const event of Array.from(latest.values())) {
    if (!event.isDeleted && !event.sourceTradeTransactionId) revised.push({
      id: event.recordId, action: event.action, tradeDate: event.tradeDate,
      quantity: event.quantity ?? 0, price: event.price, charges: event.fees,
      amount: event.amount, currency: event.currency, valueDate: event.tradeDate,
      appliedHoldingId: holdingId, portfolioId, entryMode: "APPLIED",
    } as typeof revised[number]);
  }
  return revised;
}

/**
 * Canonical imported-ledger projection used by aggregate performance. Unlike
 * record history, this intentionally retains subscriptions, redemptions,
 * distributions, fees, splits, and linked cash evidence.
 */
export async function loadEffectiveLrsLedgerCashFlows(
  tx: TenantDbTx,
  tenantId: string,
  holdingId: string,
  onDiagnostic?: (diagnostic: HoldingLedgerDiagnostic) => void,
  throughDate?: string,
  options?: { nativeOnly?: boolean; snapshot?: LrsHistoryReadSnapshot; reviewedCalculation?: boolean },
): Promise<{
  cashFlows: Array<{ date: string; amount: number; currency: string }>;
  projectedQuantity: number;
  purchasedQuantity: number;
  soldQuantity: number;
  reviewedCalculation?: boolean;
} | null> {
  const snapshot = options?.snapshot;
  const lineage = await loadLineage(tx, tenantId, holdingId, snapshot, true);
  if (!lineage) return null;
  const terminal = snapshot
    ? snapshot.correctedHoldings.get(lineage.current.holding.id)
    : (await overlayHoldingRows(tx, tenantId, "equity_holding", [lineage.current.holding]))[0];
  if (!terminal) return null;
  const rows = snapshot
    ? snapshot.trades
    : await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
  ));
  const events = snapshot
    ? snapshot.events.filter(row => lineage.ids.includes(row.holdingId))
    : await tx.select().from(lrsRecordHistoryEvents).where(and(
    eq(lrsRecordHistoryEvents.tenantId, tenantId),
    inArray(lrsRecordHistoryEvents.holdingId, lineage.ids),
  ));
  const resolved = currentLrsImportedEvidence(rows, events);
  const currentRows = resolved.rows.filter(row => row.appliedHoldingId && lineage.ids.includes(row.appliedHoldingId));
  // Legacy LRS rows may inherit ownership from their exact parent. This is
  // not an identity/name match and must never overwrite a conflicting owner.
  const parentRows = snapshot?.rows ?? await loadScopedLrsHoldings(tx, tenantId);
  const parents = new Map(parentRows.map(row => [row.holding.id, row]));
  const scopedRows = currentRows.map(row => {
    const parent = row.appliedHoldingId ? parents.get(row.appliedHoldingId) : undefined;
    return parent && row.portfolioId === parent.portfolio.id && !row.entityId
      ? { ...row, entityId: parent.holding.entityId || parent.portfolio.entityId || null }
      : row;
  });
  const revised = mergeLrsRecordRevisionsIntoLedger(
    scopedRows, resolved.events,
    lineage.current.holding.id, lineage.current.portfolio.id,
  ).map(row => ({
    ...row,
    // The lineage head is the canonical projection identity. This is an
    // exact predecessor mapping (not broad security-name matching), so
    // predecessor transactions and their companions remain in the ledger.
    appliedHoldingId: lineage.current.holding.id,
    portfolioId: lineage.current.portfolio.id,
  }));
  const investmentCurrency = resolveInvestmentCurrency(terminal, lineage.current.portfolio);
  const investmentType = toLrsDisplayInvestmentType(
    lineage.current.metadata?.investmentType,
    terminal.companyName,
  );
  // Individual holding performance uses its native-currency evidence. The
  // category adapter opts into exactly that boundary; lifetime aggregation
  // retains its existing mixed-currency policy until separately reviewed.
  const nativeRows = options?.nativeOnly
    ? revised.filter(row => row.currency?.toUpperCase() === investmentCurrency?.toUpperCase())
    : revised;
  const reviewedCalculation = options?.reviewedCalculation === true
    && lineage.ids.some(isReviewedLrsPosition);
  const confirmedRows = applyConfirmedChitraHistory(applyConfirmedGoldHistory(applyConfirmedMetaHistory(nativeRows), true), true);
  const eligible = reviewedCalculation
    ? selectReviewedLrsCalculationRows(confirmedRows) : confirmedRows;
  const emitDiagnostic = (diagnostic: HoldingLedgerDiagnostic) => onDiagnostic?.({
    ...diagnostic,
    reasonCode: options?.nativeOnly && diagnostic.reasonCode === "no_cash_flows" && revised.length > 0 && eligible.length === 0
      ? `Transactions are recorded in ${Array.from(new Set(revised.map(row => row.currency || "unknown"))).join(", ")}, but the holding currency is ${investmentCurrency}. Review the transaction currencies.`
      : diagnostic.reasonCode,
    storedRowCount: rows.length,
    currentRowCount: currentRows.length,
  });
  const projection = projectHoldingLedger({
    holding: {
      ...terminal,
      id: lineage.current.holding.id,
      quantity: terminal.quantity,
      currency: investmentCurrency,
    },
    portfolioId: lineage.current.portfolio.id,
    preferLinkedSettlementCash: isLrsCouponInstrument(investmentType),
    transactions: throughDate
      ? eligible.filter(row => {
          const date = row.valueDate || row.tradeDate;
          // Keep malformed dates for validation; only exclude proven future flows.
          const parsed = new Date(`${date}T00:00:00.000Z`);
          return !/^\d{4}-\d{2}-\d{2}$/.test(date)
            || !Number.isFinite(parsed.getTime())
            || parsed.toISOString().slice(0, 10) !== date
            || date <= throughDate;
        })
      : eligible,
    allowIdentityMatch: false,
  }, emitDiagnostic);
  if (!projection) return { cashFlows: [], projectedQuantity: 0, purchasedQuantity: 0, soldQuantity: 0 };
  return {
    reviewedCalculation,
    projectedQuantity: projection.netQuantity,
    purchasedQuantity: projection.purchasedQuantity,
    soldQuantity: projection.soldQuantity,
    cashFlows: projection.cashFlows.map((flow) => ({
      date: flow.date.toISOString().slice(0, 10),
      amount: flow.amount,
      currency: String(flow.currency || investmentCurrency || "").toUpperCase(),
    })),
  };
}

async function assertWritableSetup(tx: TenantDbTx, lineage: NonNullable<Awaited<ReturnType<typeof loadLineage>>>) {
  const current = lineage.target;
  if ((current.holding.rawRowJson as any)?.summaryOnly === true) {
    throw Object.assign(new Error("Aggregate LRS summary rows cannot have instrument purchase/sale history"), { status: 409 });
  }
  if (current.metadata?.deletedAt) {
    throw Object.assign(new Error("Deleted or superseded LRS entries are read-only; history remains record-only"), { status: 409 });
  }
  if (!current.metadata?.advisorId || !current.metadata.investmentType ||
      !isRecognizedLrsInvestmentType(current.metadata.investmentType)) {
    throw Object.assign(new Error("Assign an advisor and documented investment type before changing record-only history"), { status: 409 });
  }
  const [advisor] = await tx.select({ id: lrsAdvisors.id }).from(lrsAdvisors).where(and(
    eq(lrsAdvisors.id, current.metadata.advisorId),
    eq(lrsAdvisors.tenantId, current.metadata.tenantId),
    sql`${lrsAdvisors.archivedAt} is null`,
  )).limit(1);
  if (!advisor) throw Object.assign(new Error("Assigned advisor is not active for this tenant"), { status: 409 });
}

export function registerLrsRecordHistoryRoutes(app: Express, deps: Dependencies) {
  app.get("/api/lrs/entries/:holdingId/history", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    try {
      const transactions = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const output = await loadEffectiveLrsRecordHistory(
          tx, tenantId, routeParam(req, "holdingId"),
        );
        if (!output) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        const { calculateLrsHistoryXirr } = await import("./lrs-xirr");
        const terminal = await loadEffectiveLrsCurrentHolding(tx, tenantId, routeParam(req, "holdingId"));
        const terminalWithHistory = terminal
          ? applyEffectiveLrsHistoryToTerminal(output, terminal)
          : terminal;
        const xirr = calculateLrsHistoryXirr({
              transactions: output,
              terminal: terminalWithHistory ?? {
                quantity: null, currentValue: null, valuationDate: null, currency: null,
              },
            });
        return {
          transactions: output,
          xirr,
        };
      });
      const status = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const lineage = await loadLineage(tx, tenantId, routeParam(req, "holdingId"));
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        const targetIsCurrent = lineage.target.holding.id === lineage.current.holding.id &&
          !lineage.target.metadata?.deletedAt;
        let reason: string | null = null;
        if (!targetIsCurrent) reason = lineage.current.holding.id !== lineage.target.holding.id
          ? "This is a predecessor revision; reopen the current LRS entry to change history"
          : "This deleted LRS entry is read-only";
        else if ((lineage.target.holding.rawRowJson as any)?.summaryOnly === true) {
          reason = "Aggregate LRS summary rows cannot have instrument purchase/sale history";
        } else if (!lineage.target.metadata?.advisorId || !lineage.target.metadata?.investmentType ||
          !isRecognizedLrsInvestmentType(lineage.target.metadata.investmentType)) {
          reason = "Assign an advisor and documented investment type before changing record-only history";
        } else {
          const [advisor] = await tx.select({ id: lrsAdvisors.id }).from(lrsAdvisors).where(and(
            eq(lrsAdvisors.id, lineage.target.metadata.advisorId),
            eq(lrsAdvisors.tenantId, tenantId),
            sql`${lrsAdvisors.archivedAt} is null`,
          )).limit(1);
          if (!advisor) reason = "Assigned advisor is not active for this tenant";
        }
        return {
          currentHoldingId: lineage.current.holding.id,
          isWritable: reason === null,
          reason,
        };
      });
      res.json({ ...transactions, ...status });
    } catch (error: any) {
      res.status(error?.status || 500).json({ message: error?.message || "Failed to load record-only history" });
    }
  });

  app.post("/api/lrs/entries/:holdingId/history", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    if (!await deps.checkRole(req, res, tenantId, "analyst")) return;
    const { requestId, ...body } = req.body ?? {};
    if (requestId !== undefined && !z.string().uuid().safeParse(requestId).success) {
      return res.status(400).json({ message: "Invalid history request ID" });
    }
    const parsed = lrsHistoryInputSchema.safeParse(body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid record-only history transaction", issues: parsed.error.issues });
    try {
      const created = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const lineage = await loadLineage(tx, tenantId, routeParam(req, "holdingId"));
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lrs-record-history:${tenantId}:${lineage.ids.sort()[0]}`}))`);
        await assertWritableSetup(tx, lineage);
        const input = parsed.data;
        const values = {
          tenantId, holdingId: lineage.target.holding.id, source: "manual", version: 1,
          action: input.action, tradeDate: input.tradeDate,
          ...deriveHistoryStorageValues(input),
          currency: input.currency.toUpperCase(), notes: input.notes ?? null,
          createdByUserId: deps.userId(req),
        };
        // Repeated delivery of one save must not append another cash flow.
        // Existing per-holding lock serializes simultaneous requests.
        if (requestId) {
          const [existing] = await tx.select().from(lrsRecordHistoryEvents).where(and(
            eq(lrsRecordHistoryEvents.tenantId, tenantId),
            eq(lrsRecordHistoryEvents.recordId, requestId),
          )).orderBy(sql`${lrsRecordHistoryEvents.version} desc`).limit(1);
          if (existing) {
            const realFields = new Set(["quantity", "price", "fees", "amount"]);
            const same = ["holdingId", "action", "tradeDate", "quantity", "price", "fees", "amount",
              "grossAmount", "taxWithheld", "netAmount", "currency", "notes"].every(key => {
                const value = (values as any)[key];
                const stored = (existing as any)[key];
                // PostgreSQL may return a REAL as its shortest decimal text.
                return value != null && stored != null && realFields.has(key)
                  ? Math.fround(stored) === Math.fround(value)
                  : stored === value;
              });
            if (!same || existing.version !== 1 || existing.isDeleted || existing.source !== "manual") {
              throw Object.assign(new Error("This save was already used for a different or revised record"), { status: 409 });
            }
            return existing;
          }
        }
        const [row] = await tx.insert(lrsRecordHistoryEvents).values({
          ...values, recordId: requestId,
        }).returning();
        return row;
      });
      deps.invalidateDashboardCache(tenantId);
      res.status(201).json({ transaction: displayEvent(created), message: "Recorded for history only; holding units and values were not changed" });
    } catch (error: any) {
      res.status(error?.status || (error?.code === "23505" ? 409 : 500)).json({ message: error?.message || "Failed to add record-only history" });
    }
  });

  const revise = async (req: Request, res: Response, deleted: boolean) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    if (!await deps.checkRole(req, res, tenantId, "analyst")) return;
    const version = req.body?.version ?? req.body?.metadataVersion;
    const parsed = deleted
      ? z.object({ version: z.number().int().positive().optional(), metadataVersion: z.number().int().positive().optional() }).strict()
          .refine((v) => v.version !== undefined || v.metadataVersion !== undefined)
          .refine((v) => v.version === undefined || v.metadataVersion === undefined || v.version === v.metadataVersion)
          .safeParse(req.body)
      : lrsHistoryRevisionSchema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(version)) return res.status(400).json({ message: "Invalid history revision", issues: parsed.success ? [] : parsed.error.issues });
    try {
      const revised = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const holdingId = routeParam(req, "holdingId");
        const recordId = routeParam(req, "recordId");
        const lineage = await loadLineage(tx, tenantId, holdingId);
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lrs-record-history:${tenantId}:${recordId}`}))`);
        await assertWritableSetup(tx, lineage);
        const [latestEvent] = await tx.select().from(lrsRecordHistoryEvents).where(and(
          eq(lrsRecordHistoryEvents.tenantId, tenantId), eq(lrsRecordHistoryEvents.recordId, recordId),
        )).orderBy(sql`${lrsRecordHistoryEvents.version} desc`).limit(1);
        let source: "manual" | "imported";
        let sourceTradeTransactionId: string | null;
        let current: any;
        if (latestEvent) {
          if (!lineage.ids.includes(latestEvent.holdingId)) throw Object.assign(new Error("History record not found"), { status: 404 });
          source = latestEvent.source as "manual" | "imported";
          sourceTradeTransactionId = latestEvent.sourceTradeTransactionId;
          current = latestEvent;
        } else {
          const [trade] = await tx.select().from(tradeTransactions).where(and(
            eq(tradeTransactions.id, recordId), eq(tradeTransactions.tenantId, tenantId),
            inArray(tradeTransactions.appliedHoldingId, lineage.ids), inArray(tradeTransactions.action, ["BUY", "SELL", "DIVIDEND", "INTEREST"]),
          )).limit(1);
          if (!trade) throw Object.assign(new Error("History record not found"), { status: 404 });
          source = "imported"; sourceTradeTransactionId = trade.id; current = importedDisplay(trade);
        }
        if (current.version !== version || current.isDeleted) throw Object.assign(new Error("History version is stale"), { status: 409 });
        const input: any = deleted ? current : parsed.data;
        const [row] = await tx.insert(lrsRecordHistoryEvents).values({
          tenantId, recordId, holdingId: lineage.target.holding.id,
          sourceTradeTransactionId, source, version: version + 1,
          action: input.action, tradeDate: input.tradeDate,
          ...(deleted ? {
            quantity: current.quantity, price: current.price, fees: current.fees, amount: current.amount,
            grossAmount: current.grossAmount, taxWithheld: current.taxWithheld, netAmount: current.netAmount,
          } : deriveHistoryStorageValues(input)),
          currency: input.currency.toUpperCase(), notes: input.notes ?? null,
          isDeleted: deleted, createdByUserId: deps.userId(req),
        }).returning();
        return row;
      });
      deps.invalidateDashboardCache(tenantId);
      if (deleted) return res.status(204).end();
      res.json({ transaction: displayEvent(revised), message: "Corrected for history only; holding units and values were not changed" });
    } catch (error: any) {
      res.status(error?.status || (error?.code === "23505" ? 409 : 500)).json({ message: error?.message || "Failed to revise record-only history" });
    }
  };
  app.patch("/api/lrs/entries/:holdingId/history/:recordId", (req, res) => revise(req, res, false));
  app.delete("/api/lrs/entries/:holdingId/history/:recordId", (req, res) => revise(req, res, true));
}