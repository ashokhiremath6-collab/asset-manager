import { activeStockTransactionPredicate } from "./direct-stock-removal";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { assetDateToIso } from "@shared/asset-date";
import { reviewedClosedTransactionIds } from "./reviewed-closed-sg-history";
// Contract-note import + undo core, shared by the /api/contract-notes routes
// and the integration tests. Both operations run inside a caller-provided
// tenant transaction (withTenantDbContext) and serialize on a per-tenant+bucket
// Postgres advisory lock so a concurrent import can never interleave with an
// undo's ambiguity check.
import crypto from "node:crypto";
import { sql, and, eq, inArray, desc } from "drizzle-orm";
import {
  contractNoteImports, contractNoteHoldingReviews, tradeTransactions, equityLineHoldings, equityHoldings,
  holdingCorrections, portfolios, snapshots,
} from "@shared/schema";
import { storage } from "./storage";
import { permitLockedStockTrade, assertStockLedgerMutation } from "./stock-history-locks";
import { computeOpenPositionIrr } from "./xirr";
import { acquirePortfolioWriteLock, getLatestPortfolioSnapshot } from "./portfolio-write-lock";
import {
  classifyDirectEquityImportRows,
  type DirectEquityImportClassification,
} from "./direct-equity-complete-history";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";
import { applicationPortfolioRows, additionalApplicationSources, writeApplicationSnapshot, type ApplicationSource } from "./contract-note-application-sources";
import { holdingSourceSelectionsSchema, type HoldingSourceSelection, type HoldingSourceReview } from "@shared/contract-note-review-request";
import { findNewerAuthoritativeStatement } from "./contract-note-reconciliation-review";
import { importNamesEqual, importNameSimilarity } from "@shared/import-name-matching";
import { findUniqueContractNoteEntityName } from "@shared/contract-note-entity";
import { isEquityEtfHolding } from "@shared/equity-etf";

// ─── Extended trade type ────────────────────────────────────────────────────
// Carries everything the parser may extract from a broker document. The
// canonical `name` + `action` + `quantity` + `price` + `netAmount` remain
// required; every identifier and metadata field is optional.
export type ContractNoteTrade = {
  name: string;
  // Canonical display name as it appears on the broker note.
  originalName?: string | null;
  symbol?: string | null;
  isin?: string | null;
  exchange?: string | null;
  series?: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
  charges?: number | null;
  tradeId?: string | null;
  orderId?: string | null;
  // Legacy aliases accepted from older callers/tests.
  brokerTradeId?: string | null;
  brokerOrderId?: string | null;
  // Verbatim owner/account text from the document (never guessed).
  originalEntityName?: string | null;
  // Raw source line(s) and arbitrary broker-specific identifiers.
  rawSourceText?: string | null;
  rawIdentifiers?: Record<string, unknown> | null;
  confidence?: number | null;
  needsReview?: boolean;
  reviewReasons?: string[] | null;
  rowId?: string;
  sourceRowOrdinal?: number;
};

// ─── Source metadata carried in from the parser ─────────────────────────────
export type ImportSourceMeta = {
  sourceFileHash?: string | null;
  parserVersion?: string | null;
  sourceFormat?: string | null;
  documentType?: string | null;
  documentConfidence?: number | null;
  sourceMetadata?: Record<string, any> | null;
  // Stable source identity used for dedup when the document omitted a date.
  identityDate?: string | null;
};

export type ContractNoteEntryMode = "APPLIED" | "HISTORY_ONLY";

export async function previewHistoryOnlyContractNoteReconciliation(tx: any, args: {
  tenantId: string;
  trades: ContractNoteTrade[];
  tradeDate: string;
  currency: string;
  portfolioId: string | null;
  portfolioName: string;
  entityId: string | null;
}): Promise<Record<string, DirectEquityImportClassification>> {
  const existingLedgerRows = await storage.getTradeTransactions(args.tenantId, tx);
  const incomingRows = args.trades.map((trade) => {
    const rowId = trade.rowId || makeRowFingerprint(
      makeDestinationKey(args.tenantId, args.portfolioId ? `PF:${args.portfolioId}` : args.portfolioName),
      trade,
      args.tradeDate,
    );
    return {
      rowId,
      action: trade.action,
      name: trade.name,
      isin: trade.isin || null,
      exchange: trade.exchange || null,
      symbol: trade.symbol || null,
      series: trade.series || null,
      quantity: trade.quantity,
      netAmount: trade.netAmount,
      currency: args.currency,
      entityId: args.entityId,
      portfolioId: args.portfolioId,
      portfolioName: args.portfolioName,
      tradeDate: args.tradeDate,
    };
  });
  return classifyDirectEquityImportRows({ existingLedgerRows, incomingRows });
}

async function recordHistoryOnlyContractNoteTrades(tx: any, args: {
  tenantId: string;
  noteImportId: string;
  destinationKey: string;
  fingerprintDate: string;
  tradeDate: string;
  trades: ContractNoteTrade[];
  portfolioId: string | null;
  portfolioName: string;
  portfolioType: string;
  entityId: string | null;
  entityName: string | null;
  currency: string;
  sourceMeta: ImportSourceMeta;
}): Promise<any[]> {
  const classifications = await previewHistoryOnlyContractNoteReconciliation(tx, args);
  const ledgerRows = args.trades.map((trade) => {
    const rowId = trade.rowId || makeRowFingerprint(
      args.destinationKey,
      trade,
      args.fingerprintDate,
    );
    const reconciliation = classifications[rowId];
    return {
    tenantId: args.tenantId,
    portfolioId: args.portfolioId,
    portfolioName: args.portfolioName,
    portfolioType: args.portfolioType,
    entityId: args.entityId,
    entityName: args.entityName,
    originalEntityName: trade.originalEntityName ?? null,
    action: trade.action,
    name: trade.name,
    ticker: trade.symbol || null,
    isin: trade.isin || null,
    exchange: trade.exchange || null,
    series: trade.series || null,
    brokerTradeId: trade.tradeId || trade.brokerTradeId || null,
    brokerOrderId: trade.orderId || trade.brokerOrderId || null,
    assetType: args.portfolioType === "SHORT_TERM_FUNDS" ? "short_term_fund" : "equity",
    quantity: trade.quantity,
    price: trade.price,
    amount: trade.netAmount,
    ...(args.portfolioType === "SHORT_TERM_FUNDS" ? {
      signedCashAmount: (trade.action === "SELL" ? 1 : -1) * trade.netAmount,
    } : {}),
    charges: trade.charges ?? null,
    avgCostAtSale: null,
    realizedGain: null,
    currency: args.currency,
    tradeDate: args.tradeDate,
    rawSourceText: trade.rawSourceText ?? null,
    rawIdentifiers: trade.rawIdentifiers ?? null,
    confidence: trade.confidence ?? null,
    needsReview: trade.needsReview ?? false,
    reviewReasons: trade.reviewReasons ?? null,
    destinationKey: args.destinationKey,
    rowFingerprint: makeRowFingerprint(args.destinationKey, trade, args.fingerprintDate),
    sourceFileHash: args.sourceMeta.sourceFileHash ?? null,
    parserVersion: args.sourceMeta.parserVersion ?? null,
    contractNoteImportId: args.noteImportId,
    entryMode: "HISTORY_ONLY",
    reconciliationStatus: reconciliation?.status || "UNAVAILABLE",
    reconciliationJson: reconciliation ? {
      matchedTransactionIds: reconciliation.matchedTransactionIds,
      reason: reconciliation.reason,
      manualQuantity: reconciliation.manualQuantity,
      importedQuantity: reconciliation.importQuantity,
      manualAmount: reconciliation.manualAmount,
      importedAmount: reconciliation.importAmount,
    } : {
      reason: "Reconciliation classification was unavailable.",
    },
  };
  });
  if (ledgerRows.length > 0) {
    await tx.insert(tradeTransactions).values(ledgerRows);
  }
  const reconciliationItems = args.trades.map((trade) => {
    const rowId = trade.rowId || makeRowFingerprint(args.destinationKey, trade, args.fingerprintDate);
    const reconciliation = classifications[rowId];
    return {
      rowId,
      name: trade.name,
      action: trade.action,
      status: reconciliation?.status || "UNAVAILABLE",
      matchedTransactionIds: reconciliation?.matchedTransactionIds || [],
      reason: reconciliation?.reason || "Reconciliation classification was unavailable.",
    };
  });
  const reconciliationSummary = reconciliationItems.reduce<Record<string, number>>((summary, item) => {
    summary[item.status] = (summary[item.status] || 0) + 1;
    return summary;
  }, {});
  await tx.update(contractNoteImports).set({
    sourceMetadata: {
      ...(args.sourceMeta.sourceMetadata || {}),
      reconciliation: {
        summary: reconciliationSummary,
        items: reconciliationItems,
      },
    },
  }).where(eq(contractNoteImports.id, args.noteImportId));
  return reconciliationItems.map((item) => ({
    name: item.name,
    action: item.action,
    applied: "recorded",
    reconciliationStatus: item.status,
    reconciliationReason: item.reason,
    matchedTransactionIds: item.matchedTransactionIds,
  }));
}

const bucketLabels: Record<string, string> = {
  PROMOTER: "Promoter Stocks", IIFL: "IIFL Stocks", CASH: "Bank & Cash", STF: "Short Term Funds",
};

const norm = (s: string) =>
  s.toLowerCase().replace(/\b(ltd|limited|pvt|private)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
const entNorm = (s: string | null | undefined) => (s || "").trim().toLowerCase();

function currentValueAtExistingMarket(existing: any, newQuantity: number): number | null {
  if (existing.marketPrice != null && Number.isFinite(Number(existing.marketPrice))) {
    return newQuantity * Number(existing.marketPrice);
  }
  const oldQuantity = Number(existing.quantity);
  const oldCurrentValue = existing.currentValue == null ? null : Number(existing.currentValue);
  if (oldQuantity > 0 && oldCurrentValue != null && Number.isFinite(oldCurrentValue)) {
    return oldCurrentValue * (newQuantity / oldQuantity);
  }
  return oldCurrentValue != null && Number.isFinite(oldCurrentValue) ? oldCurrentValue : null;
}

function httpError(message: string, statusCode: number, details?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { statusCode, ...(details || {}) });
}

// ─── Crypto helpers ─────────────────────────────────────────────────────────
function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Destination key — encodes the tenant + the exact book (bucket or portfolio)
 * that this import targets. Two imports to different destinations are
 * independent even when the note number is the same.
 */
function makeDestinationKey(tenantId: string, bucketOrPortfolioId: string): string {
  return sha256Hex(`dest:${tenantId}:${bucketOrPortfolioId}`);
}

/**
 * Import-level fingerprint — encodes the note content so re-uploading the
 * exact same file is a no-op (409) while an amended re-submission of the
 * same note number is a new import.
 */
function makeImportFingerprint(args: {
  noteNumber: string;
  tradeDate: string;
  broker?: string | null;
  entityName?: string | null;
  trades: ContractNoteTrade[];
  sourceFileHash?: string | null;
}): string {
  const payload = JSON.stringify({
    n: args.noteNumber,
    d: args.tradeDate,
    b: args.broker ?? "",
    e: args.entityName ?? "",
    fh: args.sourceFileHash ?? null,
    t: args.trades.map((t) => ({
      a: t.action,
      nm: t.name,
      q: t.quantity,
      p: t.price,
      na: t.netAmount,
      i: t.isin ?? null,
      s: t.symbol ?? null,
      x: t.exchange ?? null,
      sr: t.series ?? null,
      tid: t.tradeId ?? t.brokerTradeId ?? null,
      oid: t.orderId ?? t.brokerOrderId ?? null,
      raw: (t.tradeId || t.brokerTradeId || t.orderId || t.brokerOrderId)
        ? null
        : t.rawSourceText ?? null,
      ord: (t.tradeId || t.brokerTradeId || t.orderId || t.brokerOrderId)
        ? null
        : t.sourceRowOrdinal ?? null,
    })),
  });
  return sha256Hex(payload);
}

/**
 * Per-row fingerprint — encodes enough to identify a unique trade row within
 * the destination book. Includes destination so two separate portfolios can
 * have identical trade rows without collision.
 */
function makeRowFingerprint(destinationKey: string, t: ContractNoteTrade, tradeDate: string): string {
  const payload = JSON.stringify({
    dk: destinationKey,
    d: tradeDate,
    a: t.action,
    nm: t.name,
    i: t.isin ?? null,
    s: t.symbol ?? null,
    x: t.exchange ?? null,
    sr: t.series ?? null,
    q: t.quantity,
    p: t.price,
    na: t.netAmount,
    tid: t.tradeId ?? t.brokerTradeId ?? null,
    oid: t.orderId ?? t.brokerOrderId ?? null,
    raw: (t.tradeId || t.brokerTradeId || t.orderId || t.brokerOrderId)
      ? null
      : t.rawSourceText ?? null,
    ord: (t.tradeId || t.brokerTradeId || t.orderId || t.brokerOrderId)
      ? null
      : t.sourceRowOrdinal ?? null,
  });
  return sha256Hex(payload);
}

// ─── Advisory lock ──────────────────────────────────────────────────────────
// Serializes all contract-note writes for one tenant+bucket. Advisory (not
// row) locking is required: FOR UPDATE can't lock rows that don't exist yet
// (a note whose BUYs create new holdings), and the undo ambiguity check must
// not read ledger rows while a concurrent import is mid-flight.
async function acquireBucketLock(tx: any, tenantId: string, bucket: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('lock_timeout', '15s', true)`);
  try {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`contract-note:${tenantId}:${bucket}`}))`);
  } catch (error: any) {
    if (String(error?.code) === "55P03" || /lock timeout/i.test(String(error?.message))) {
      throw httpError("Another update to this investment book is still finishing. Please wait a few seconds and try again.", 409);
    }
    throw error;
  }
}

async function acquireContractNotePortfolioLock(
  tx: any,
  tenantId: string,
  portfolioId: string,
): Promise<void> {
  await tx.execute(sql`SELECT set_config('lock_timeout', '15s', true)`);
  try {
    await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
  } catch (error: any) {
    if (String(error?.code) === "55P03" || /lock timeout/i.test(String(error?.message))) {
      throw httpError("Another update to this portfolio is still finishing. Please wait a few seconds and try again.", 409);
    }
    throw error;
  }
}

// ─── Conservative identity matching ─────────────────────────────────────────
// Priority: (1) exact ISIN, (2) exact exchange + symbol + series.
// Names are never used to mutate an existing holding.

const upper = (value: unknown) => String(value ?? "").trim().toUpperCase();

function chooseSingleCandidate(candidates: any[], t: ContractNoteTrade, getOwner: (row: any) => string): any | undefined {
  if (candidates.length === 0) return undefined;
  if (candidates.length > 1) {
    const owners = Array.from(new Set(candidates.map(getOwner)));
    throw httpError(
      `"${t.name}" matches multiple holdings${owners.length ? ` (${owners.join(", ")})` : ""}. ` +
      "Review the duplicate holdings before importing; no holding was selected automatically.",
      409,
    );
  }
  return candidates[0];
}

function findImportedSecurityForReversal(rows: any[], orig: any): any | undefined {
  const scopedRows = rows.filter((row) =>
    !row.__deleted &&
    (orig.entityId ? row.entityId === orig.entityId : !row.entityId));
  let candidates: any[];
  if (orig.isin) {
    candidates = scopedRows.filter((row) => upper(row.isin) === upper(orig.isin));
  } else if (orig.ticker && orig.exchange && orig.series) {
    candidates = scopedRows.filter((row) =>
      upper(row.ticker) === upper(orig.ticker) &&
      upper(row.exchange) === upper(orig.exchange) &&
      upper(row.series) === upper(orig.series));
  } else if (orig.ticker) {
    candidates = scopedRows.filter((row) =>
      upper(row.ticker) === upper(orig.ticker) &&
      norm(row.companyName || "") === norm(orig.name));
  } else {
    candidates = scopedRows.filter((row) =>
      norm(row.companyName || "") === norm(orig.name));
  }
  const asTrade: ContractNoteTrade = {
    name: orig.name,
    symbol: orig.ticker,
    isin: orig.isin,
    exchange: orig.exchange,
    series: orig.series,
    action: orig.action,
    quantity: orig.quantity,
    price: orig.price,
    netAmount: orig.amount,
  };
  return chooseSingleCandidate(candidates, asTrade, (row) => row.entityId || "Unassigned");
}

function holdingStateSignature(row: any | undefined): string | null {
  if (!row) return null;
  const { id: _id, snapshotId: _snapshotId, ...state } = row;
  const ordered = Object.fromEntries(
    Object.entries(state).sort(([a], [b]) => a.localeCompare(b)),
  );
  return JSON.stringify(ordered);
}

function findByIdentifiers(
  held: any[],
  t: ContractNoteTrade,
  opts: {
    getName: (row: any) => string;
    getTicker: (row: any) => string | null | undefined;
    getOwner: (row: any) => string;
  },
): any | undefined {
  // Exact ISIN is authoritative.
  if (t.isin) {
    const exactIsin = held.filter((h) => h.isin && upper(h.isin) === upper(t.isin));
    const found = chooseSingleCandidate(exactIsin, t, opts.getOwner);
    if (found) return found;
  }

  // Next use exchange + symbol (+ series). A conflicting known ISIN blocks
  // rather than silently substituting a similarly named/tickered security.
  if (t.symbol && t.exchange && t.series) {
    const symbolMatches = held.filter((h) => {
      if (upper(opts.getTicker(h)) !== upper(t.symbol)) return false;
      if (upper(h.exchange) !== upper(t.exchange)) return false;
      if (upper(h.series) !== upper(t.series)) return false;
      return true;
    });
    const conflicting = symbolMatches.filter((h) =>
      t.isin && h.isin && upper(h.isin) !== upper(t.isin));
    if (conflicting.length > 0) {
      throw httpError(
        `"${t.name}" has ISIN ${t.isin}, but the matching symbol is stored with a different ISIN. ` +
        "Review the identifiers before importing.",
        409,
      );
    }
    const found = chooseSingleCandidate(symbolMatches, t, opts.getOwner);
    if (found) return found;
  }

  return undefined;
}

function strongSecurityKey(t: ContractNoteTrade): string | null {
  if (t.isin) return `isin:${upper(t.isin)}`;
  if (t.exchange && t.symbol && t.series) {
    return `symbol:${upper(t.exchange)}:${upper(t.symbol)}:${upper(t.series)}`;
  }
  return null;
}

function holdingHasIdentifierConflict(h: any, t: ContractNoteTrade): boolean {
  if (h.isin && t.isin && upper(h.isin) !== upper(t.isin)) return true;
  if (h.ticker && t.symbol && upper(h.ticker) !== upper(t.symbol)) return true;
  if (h.exchange && t.exchange && upper(h.exchange) !== upper(t.exchange)) return true;
  if (h.series && t.series && upper(h.series) !== upper(t.series)) return true;
  return false;
}

function isLikelyLegacyNameMatch(h: any, t: ContractNoteTrade): boolean {
  const holdingName = norm(h.companyName || h.name || "");
  const tradeName = norm(t.name || "");
  return !!holdingName && !!tradeName && (
    holdingName === tradeName ||
    holdingName.includes(tradeName) ||
    tradeName.includes(holdingName)
  );
}

function eligibleLegacyPortfolioHoldings(
  rows: any[],
  t: ContractNoteTrade,
  selectedEntity: any | undefined,
): any[] {
  if (!strongSecurityKey(t)) return [];
  return rows.filter((h: any) => {
    if (!(Number(h.quantity) > 0)) return false;
    if (selectedEntity ? h.entityId !== selectedEntity.id : !!h.entityId) return false;
    if (holdingHasIdentifierConflict(h, t)) return false;
    return isLikelyLegacyNameMatch(h, t);
  });
}

function matchHoldingByIdentifiers(
  held: any[],
  t: ContractNoteTrade,
  entityName: string | null | undefined,
): any | undefined {
  const active = held.filter((h: any) => !h.__deleted);
  // A selected entity is an exact boundary. Never fall back to an unassigned
  // or another family member's holding.
  const scoped = entityName
    ? active.filter((h: any) => entNorm(h.entityName) === entNorm(entityName))
    : active.filter((h: any) => !entNorm(h.entityName));
  return findByIdentifiers(scoped, t, {
    getName: (h) => h.name || "",
    getTicker: (h) => h.ticker,
    getOwner: (h) => h.entityName || "Unassigned",
  });
}

function makeLineHoldingFinder(held: any[], entityName: string | null | undefined) {
  return (t: ContractNoteTrade) => matchHoldingByIdentifiers(held, t, entityName);
}

// ─── Portfolio holding matcher ───────────────────────────────────────────────
function makePortfolioHoldingFinder(
  held: any[],
  selectedEntity: any | undefined,
  entityById: Map<string, string>,
) {
  return (t: ContractNoteTrade) => {
    const active = held.filter((h: any) => !h.__deleted);
    const scoped = selectedEntity
      ? active.filter((h: any) => h.entityId === selectedEntity.id)
      : active.filter((h: any) => !h.entityId);
    return findByIdentifiers(scoped, t, {
      getName: (h) => h.companyName || "",
      getTicker: (h) => h.ticker,
      getOwner: (h) => (h.entityId && entityById.get(h.entityId)) || "Unassigned",
    });
  };
}

// ─── Row-level duplicate detection ──────────────────────────────────────────
// Returns trades that are new for this destination; if ALL are duplicates → 409.
// If SOME are duplicates we still import the new ones (caller can handle).
async function filterDuplicateRows(
  tx: any,
  tenantId: string,
  destinationKey: string,
  trades: ContractNoteTrade[],
  tradeDate: string,
): Promise<{ newTrades: ContractNoteTrade[]; duplicateFingerprints: string[] }> {
  const fingerprints = trades.map((t) => makeRowFingerprint(destinationKey, t, tradeDate));
  const existing = await tx.select({ rowFingerprint: tradeTransactions.rowFingerprint })
    .from(tradeTransactions)
    .where(and(
      eq(tradeTransactions.tenantId, tenantId),
      eq(tradeTransactions.destinationKey, destinationKey),
      inArray(tradeTransactions.rowFingerprint, fingerprints),
      activeStockTransactionPredicate(),
    ));
  const existingSet = new Set(existing.map((r: any) => r.rowFingerprint));
  const seenIncoming = new Set<string>();
  const newTrades: ContractNoteTrade[] = [];
  const duplicateFingerprints: string[] = [];
  trades.forEach((trade, index) => {
    const fingerprint = fingerprints[index];
    if (existingSet.has(fingerprint) || seenIncoming.has(fingerprint)) {
      duplicateFingerprints.push(fingerprint);
      return;
    }
    seenIncoming.add(fingerprint);
    newTrades.push(trade);
  });
  return { newTrades, duplicateFingerprints };
}

// ─────────────────────────────────────────────────────────────────────────────
//  BUCKET IMPORT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Applies reviewed contract-note trades inside `tx`: inserts the dedup
 * fingerprint (with a pre-image of every touched holding for undo), mutates
 * the bucket's holdings (weighted-avg cost on buys, deletion at zero on
 * sells), and writes the ledger rows linked to the fingerprint.
 *
 * Identity matching priority: ISIN → exact exchange+symbol+series.
 * Ambiguous candidates throw 409. Scope is always restricted to the selected
 * entity; names are evidence only and never mutate an existing holding.
 */
export async function applyContractNoteImport(tx: any, args: {
  tenantId: string;
  userId: string;
  broker?: string | null;
  noteNumber: string;
  tradeDate: string;
  bucket: string;
  entityName?: string | null;
  trades: ContractNoteTrade[];
  sourceMeta?: ImportSourceMeta;
  entryMode?: ContractNoteEntryMode;
}): Promise<{ noteImportId: string; results: any[]; duplicatesSkipped: number }> {
  const { tenantId, userId, broker, noteNumber, tradeDate, bucket, entityName, trades } = args;
  const sourceMeta = args.sourceMeta ?? {};
  const entryMode = args.entryMode ?? "APPLIED";
  const fingerprintDate = sourceMeta.identityDate || tradeDate;
  if (bucket === "STF" && (entryMode !== "HISTORY_ONLY" || !entityName ||
    trades.some(t => !/^INF[A-Z0-9]{9}$/.test(t.isin || "") || !["NSE", "BSE"].includes(t.exchange || "")))) {
    throw httpError("Short Term Funds requires reviewed history-only fund trades and one exact owner.", 422);
  }

  await acquireBucketLock(tx, tenantId, bucket);

  const destinationKey = makeDestinationKey(tenantId, bucket);
  const importFingerprint = makeImportFingerprint({
    noteNumber, tradeDate, broker, entityName, trades, sourceFileHash: sourceMeta.sourceFileHash,
  });

  // Row-level duplicate check: if every row is already recorded for this
  // destination, the entire note is a duplicate → 409.
  const { newTrades, duplicateFingerprints } = await filterDuplicateRows(
    tx, tenantId, destinationKey, trades, fingerprintDate,
  );
  if (newTrades.length === 0) {
    throw httpError("This contract note has already been imported (all rows are duplicates).", 409);
  }

  // Import-level fingerprint: blocks exact re-upload of the same note.
  let noteImportId: string;
  try {
    const [fp] = await tx.insert(contractNoteImports).values({
      tenantId,
      broker: broker || null,
      noteNumber,
      tradeDate,
      bucket,
      entityName: entityName || null,
      entryMode,
      tradesCount: newTrades.length,
      destinationKey,
      importFingerprint,
      sourceFileHash: sourceMeta.sourceFileHash ?? null,
      parserVersion: sourceMeta.parserVersion ?? null,
      sourceFormat: sourceMeta.sourceFormat ?? null,
      documentType: sourceMeta.documentType ?? null,
      documentConfidence: sourceMeta.documentConfidence ?? null,
      sourceMetadata: { ...sourceMeta.sourceMetadata, importedByUserId: userId },
    }).returning();
    noteImportId = fp.id;
  } catch (e: any) {
    if (String(e?.code) === "23505" || /duplicate key/i.test(String(e?.message))) {
      throw httpError("This contract note has already been imported.", 409);
    }
    throw e;
  }

  if (entryMode === "HISTORY_ONLY") {
    const tenantEntities = await storage.getEntities(undefined, tenantId, tx);
    const selectedEntity = entityName
      ? tenantEntities.find((entity: any) => entity.name === entityName)
      : undefined;
    if (entityName && !selectedEntity) {
      throw httpError(`Unknown family member "${entityName}".`, 400);
    }
    const results = await recordHistoryOnlyContractNoteTrades(tx, {
      tenantId,
      noteImportId,
      destinationKey,
      fingerprintDate,
      tradeDate,
      trades: newTrades,
      portfolioId: null,
      portfolioName: bucketLabels[bucket] || bucket,
      portfolioType: bucket === "STF" ? "SHORT_TERM_FUNDS" : "DIRECT_EQUITY",
      entityId: selectedEntity?.id || null,
      entityName: selectedEntity?.name || null,
      currency: "INR",
      sourceMeta,
    });
    return { noteImportId, results, duplicatesSkipped: duplicateFingerprints.length };
  }

  const held = await tx.select().from(equityLineHoldings)
    .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, bucket)))
    .for("update");
  const findHolding = makeLineHoldingFinder(held, entityName);

  // Undo pre-images: full prior rows of every holding this note mutates or
  // deletes, and the ids of holdings it creates.
  const priorById = new Map<string, any>();
  const createdIds: string[] = [];
  const snapshotPrior = (h: any) => {
    if (!priorById.has(h.id)) {
      const { __deleted, ...row } = h;
      priorById.set(h.id, JSON.parse(JSON.stringify(row)));
    }
  };

  const results: any[] = [];
  const ledgerRows: any[] = [];
  for (const t of newTrades) {
    const rowFingerprint = makeRowFingerprint(destinationKey, t, fingerprintDate);
    const existing = findHolding(t);
    let avgCostAtSale: number | null = null;
    let realizedGain: number | null = null;
    if (t.action === "BUY") {
      if (existing) {
        snapshotPrior(existing);
        const oldQty = existing.quantity || 0;
        const oldCostTotal = existing.purchaseValue ?? ((existing.avgCost || 0) * oldQty);
        const newQty = oldQty + t.quantity;
        const newCostTotal = oldCostTotal + t.netAmount;
        const newAvg = newQty > 0 ? newCostTotal / newQty : null;
        const newCurrentValue = currentValueAtExistingMarket(existing, newQty);
        const [updated] = await tx.update(equityLineHoldings).set({
          ticker: existing.ticker || t.symbol || null,
          isin: existing.isin || t.isin || null,
          exchange: existing.exchange || t.exchange || null,
          series: existing.series || t.series || null,
          quantity: newQty,
          avgCost: newAvg,
          purchaseValue: newCostTotal,
          currentValue: newCurrentValue,
          updatedAt: new Date(),
        }).where(eq(equityLineHoldings.id, existing.id)).returning();
        Object.assign(existing, updated);
        results.push({ name: t.name, action: "BUY", applied: "updated" });
      } else {
        const [created] = await tx.insert(equityLineHoldings).values({
          bucket,
          name: t.name,
          entityName: entityName || null,
          ticker: t.symbol || null,
          isin: t.isin || null,
          exchange: t.exchange || null,
          series: t.series || null,
          quantity: t.quantity,
          avgCost: t.netAmount / t.quantity,
          purchaseValue: t.netAmount,
          purchaseDate: tradeDate,
          source: `Contract note${broker ? ` — ${broker}` : ""}`,
          needsReview: t.needsReview ?? false,
          rawHoldingText: t.originalName || t.rawSourceText || t.name,
          rawRowJson: {
            originalName: t.originalName ?? null,
            rawSourceText: t.rawSourceText ?? null,
            rawIdentifiers: t.rawIdentifiers ?? null,
            reviewReasons: t.reviewReasons ?? null,
          },
          userId,
          tenantId,
        }).returning();
        held.push(created);
        createdIds.push(created.id);
        results.push({ name: t.name, action: "BUY", applied: "created" });
      }
    } else {
      // SELL
      if (!existing || !(existing.quantity > 0)) {
        throw httpError(
          `Cannot sell "${t.name}" — no matching holding with quantity in this section. ` +
          `Deselect that row or add the holding first.`,
          400,
        );
      }
      if (t.quantity > existing.quantity * 1.000001) {
        throw httpError(`Cannot sell ${t.quantity} of "${t.name}" — only ${existing.quantity} held.`, 400);
      }
      snapshotPrior(existing);
      const sellQty = Math.min(t.quantity, existing.quantity);
      const avgCost = existing.avgCost ??
        (existing.purchaseValue && existing.quantity ? existing.purchaseValue / existing.quantity : 0);
      const newQty = existing.quantity - sellQty;
      const fullyExited = newQty <= existing.quantity * 0.000001;
      if (fullyExited) {
        await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.id, existing.id));
        existing.quantity = 0;
        existing.__deleted = true;
      } else {
        const newCostTotal = avgCost * newQty;
        const newCurrentValue = currentValueAtExistingMarket(existing, newQty);
        const [updated] = await tx.update(equityLineHoldings).set({
          quantity: newQty,
          purchaseValue: newCostTotal,
          currentValue: newCurrentValue,
          updatedAt: new Date(),
        }).where(eq(equityLineHoldings.id, existing.id)).returning();
        Object.assign(existing, updated);
      }
      avgCostAtSale = avgCost;
      realizedGain = t.netAmount - avgCost * sellQty;
      results.push({ name: t.name, action: "SELL", applied: fullyExited ? "removed" : "reduced", realizedGain });
    }

    ledgerRows.push({
      tenantId,
      portfolioId: null,
      portfolioName: bucketLabels[bucket] || bucket,
      portfolioType: "DIRECT_EQUITY",
      entityId: null,
      entityName: entityName || null,
      originalEntityName: t.originalEntityName ?? null,
      action: t.action,
      name: t.name,
      ticker: t.symbol || null,
      isin: t.isin || null,
      exchange: t.exchange || null,
      series: t.series || null,
      brokerTradeId: t.tradeId || t.brokerTradeId || null,
      brokerOrderId: t.orderId || t.brokerOrderId || null,
      assetType: "equity",
      quantity: t.quantity,
      price: t.price,
      amount: t.netAmount,
      charges: t.charges ?? null,
      avgCostAtSale,
      realizedGain,
      currency: "INR",
      tradeDate,
      rawSourceText: t.rawSourceText ?? null,
      rawIdentifiers: t.rawIdentifiers ?? null,
      confidence: t.confidence ?? null,
      needsReview: t.needsReview ?? false,
      reviewReasons: t.reviewReasons ?? null,
      destinationKey,
      rowFingerprint,
      sourceFileHash: sourceMeta.sourceFileHash ?? null,
      parserVersion: sourceMeta.parserVersion ?? null,
      contractNoteImportId: noteImportId,
    });
  }
  if (ledgerRows.length > 0) {
    await tx.insert(tradeTransactions).values(ledgerRows);
  }

  // Created rows may have been mutated again by later trades in the same note
  // (BUY new then SELL part) — a created id must never also appear in `prior`.
  const createdSet = new Set(createdIds);
  const prior = Array.from(priorById.values()).filter((r) => !createdSet.has(r.id));
  await tx.update(contractNoteImports)
    .set({ undoState: { prior, createdIds } })
    .where(eq(contractNoteImports.id, noteImportId));

  return { noteImportId, results, duplicatesSkipped: duplicateFingerprints.length };
}

// ─────────────────────────────────────────────────────────────────────────────
//  PORTFOLIO IMPORT (immutable-snapshot variant)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Applies reviewed contract-note trades to a snapshot-based DIRECT_EQUITY
 * portfolio inside `tx`.
 *
 * IMMUTABLE SNAPSHOT RULE: the latest snapshot is NEVER mutated. Instead,
 * a new derived snapshot is cloned from it (with all its holdings copied) and
 * trades are applied to the clone. This preserves the entire audit trail of
 * prior snapshots.
 *
 * If no snapshot exists at all, an empty derived snapshot is created.
 *
 * Undo: append-only — a reversal import record and inverse ledger rows are
 * inserted; the original import + ledger rows are preserved. A new derived
 * snapshot representing the exact pre-import state is also created.
 */
export async function applyContractNoteImportToPortfolio(tx: any, args: {
  tenantId: string;
  userId: string;
  broker?: string | null;
  noteNumber: string;
  tradeDate: string;
  portfolio: { id: string; name: string; type: string; entityId?: string | null; currency?: string | null };
  entityName?: string | null;
  trades: ContractNoteTrade[];
  sourceMeta?: ImportSourceMeta;
  entryMode?: ContractNoteEntryMode;
  legacyHoldingLinks?: Record<string, string>;
}): Promise<{ noteImportId: string; results: any[]; duplicatesSkipped: number }> {
  const { tenantId, userId, broker, noteNumber, tradeDate, portfolio, entityName, trades } = args;
  const sourceMeta = args.sourceMeta ?? {};
  const entryMode = args.entryMode ?? "APPLIED";
  const fingerprintDate = sourceMeta.identityDate || tradeDate;

  await acquireContractNotePortfolioLock(tx, tenantId, portfolio.id);

  const destinationKey = makeDestinationKey(tenantId, `PF:${portfolio.id}`);
  const importFingerprint = makeImportFingerprint({
    noteNumber, tradeDate, broker, entityName, trades, sourceFileHash: sourceMeta.sourceFileHash,
  });

  // Row-level duplicate check.
  const { newTrades, duplicateFingerprints } = await filterDuplicateRows(
    tx, tenantId, destinationKey, trades, fingerprintDate,
  );
  if (newTrades.length === 0) {
    throw httpError("This contract note has already been imported (all rows are duplicates).", 409);
  }

  let noteImportId: string;
  try {
    const [fp] = await tx.insert(contractNoteImports).values({
      tenantId,
      broker: broker || null,
      noteNumber,
      tradeDate,
      bucket: "PORTFOLIO",
      portfolioId: portfolio.id,
      entityName: entityName || null,
      entryMode,
      tradesCount: newTrades.length,
      destinationKey,
      importFingerprint,
      sourceFileHash: sourceMeta.sourceFileHash ?? null,
      parserVersion: sourceMeta.parserVersion ?? null,
      sourceFormat: sourceMeta.sourceFormat ?? null,
      documentType: sourceMeta.documentType ?? null,
      documentConfidence: sourceMeta.documentConfidence ?? null,
      sourceMetadata: { ...sourceMeta.sourceMetadata, importedByUserId: userId },
    }).returning();
    noteImportId = fp.id;
  } catch (e: any) {
    if (String(e?.code) === "23505" || /duplicate key/i.test(String(e?.message))) {
      throw httpError("This contract note has already been imported.", 409);
    }
    throw e;
  }

  if (entryMode === "HISTORY_ONLY") {
    const tenantEntities = await storage.getEntities(undefined, tenantId, tx);
    const selectedEntity = entityName
      ? tenantEntities.find((entity: any) => entity.name === entityName)
      : portfolio.entityId
        ? tenantEntities.find((entity: any) => entity.id === portfolio.entityId)
        : undefined;
    if (entityName && !selectedEntity) {
      throw httpError(`Unknown family member "${entityName}".`, 400);
    }
    const results = await recordHistoryOnlyContractNoteTrades(tx, {
      tenantId,
      noteImportId,
      destinationKey,
      fingerprintDate,
      tradeDate,
      trades: newTrades,
      portfolioId: portfolio.id,
      portfolioName: portfolio.name,
      portfolioType: portfolio.type,
      entityId: selectedEntity?.id || portfolio.entityId || null,
      entityName: selectedEntity?.name || null,
      currency: portfolio.currency || "INR",
      sourceMeta,
    });
    return { noteImportId, results, duplicatesSkipped: duplicateFingerprints.length };
  }

  // ── Clone the latest snapshot (NEVER mutate it) ──────────────────────────
  const latestSnapshot = await getLatestPortfolioSnapshot(tx, portfolio.id);

  const asOf = tradeDate;

  // Create a new derived snapshot for this import.
  const snapshot = await storage.createSnapshot(
    {
      portfolioId: portfolio.id,
      asOfDate: asOf,
      sourceName: `Contract note import${broker ? ` — ${broker}` : ""}`,
      totalValue: latestSnapshot?.totalValue ?? 0,
    },
    tx,
  );
  const snapshotCreated = true; // always creating a new one

  // Clone holdings from the latest snapshot into the new one.
  const priorHeldRows: any[] = latestSnapshot
    ? await storage.getHoldingsBySnapshot(latestSnapshot.id, tx)
    : [];

  const clonedIdBySourceId = new Map<string, string>();
  const clonedHoldingValues = priorHeldRows.map((srcHolding) => {
    const { id: _srcId, snapshotId: _srcSnapshotId, ...holdingFields } = srcHolding;
    const clonedId = crypto.randomUUID();
    clonedIdBySourceId.set(srcHolding.id, clonedId);
    return { ...holdingFields, positionId: srcHolding.positionId || srcHolding.id, id: clonedId, snapshotId: snapshot.id };
  });
  const clonedHoldings: any[] = clonedHoldingValues.length > 0
    ? await tx.insert(equityHoldings).values(clonedHoldingValues).returning()
    : [];

  // Work on the cloned holdings array.
  const held: any[] = clonedHoldings.filter(holding => !isRemovedStockHolding(holding));
  const clonedBySourceId = new Map(
    priorHeldRows.map((sourceHolding) => {
      const clonedId = clonedIdBySourceId.get(sourceHolding.id);
      return [sourceHolding.id, clonedHoldings.find((holding) => holding.id === clonedId)];
    }),
  );

  // Resolve entity.
  const tenantEntities = await storage.getEntities(undefined, tenantId, tx);
  const entityById = new Map(tenantEntities.map((e: any) => [e.id, e.name]));
  const selectedEntity = entityName
    ? tenantEntities.find((e: any) => e.name === entityName)
    : portfolio.entityId
      ? tenantEntities.find((e: any) => e.id === portfolio.entityId)
      : undefined;
  if (entityName && !selectedEntity) {
    throw httpError(`Unknown family member "${entityName}".`, 400);
  }

  const findHolding = makePortfolioHoldingFinder(held, selectedEntity, entityById);

  const priorById = new Map<string, any>();
  const createdIds: string[] = [];
  const snapshotPrior = (h: any) => {
    if (!priorById.has(h.id)) {
      const { __deleted, ...row } = h;
      priorById.set(h.id, JSON.parse(JSON.stringify(row)));
    }
  };

  const ledgerEntityName = (h: any | undefined): string | null => {
    if (h?.entityId && entityById.get(h.entityId)) return entityById.get(h.entityId)!;
    if (selectedEntity) return selectedEntity.name;
    if (portfolio.entityId && entityById.get(portfolio.entityId)) return entityById.get(portfolio.entityId)!;
    return null;
  };
  const ledgerEntityId = (h: any | undefined): string | null =>
    h?.entityId || selectedEntity?.id || portfolio.entityId || null;

  const results: any[] = [];
  const ledgerRows: any[] = [];
  const postHoldingIdByFingerprint = new Map<string, string | null>();
  for (const t of newTrades) {
    const rowFingerprint = makeRowFingerprint(destinationKey, t, fingerprintDate);
    let existing = findHolding(t);
    let linkedSourceHoldingId: string | null = null;
    if (!existing && t.action === "SELL") {
      const requestedSourceHoldingId = t.rowId
        ? args.legacyHoldingLinks?.[t.rowId]
        : undefined;
      const eligibleLegacyHoldings = eligibleLegacyPortfolioHoldings(
        priorHeldRows,
        t,
        selectedEntity,
      );
      if (requestedSourceHoldingId) {
        const sourceHolding = eligibleLegacyHoldings.find((holding) =>
          holding.id === requestedSourceHoldingId);
        const clonedHolding = sourceHolding
          ? clonedBySourceId.get(sourceHolding.id)
          : undefined;
        if (!sourceHolding || !clonedHolding) {
          throw httpError(
            `The selected legacy holding for "${t.name}" is no longer an eligible match. Review the link again.`,
            409,
            { code: "HOLDING_LINK_STALE" },
          );
        }
        existing = clonedHolding;
        linkedSourceHoldingId = sourceHolding.id;
      } else if (t.rowId && eligibleLegacyHoldings.length > 0) {
        const securityKey = strongSecurityKey(t);
        const relatedTrades = securityKey
          ? newTrades.filter((trade) =>
            trade.action === "SELL" && strongSecurityKey(trade) === securityKey)
          : [t];
        throw httpError(
          `"${t.name}" has a strong identifier, but the existing legacy holding does not. ` +
          "Choose the existing holding once so it can be linked safely.",
          409,
          {
            code: "HOLDING_LINK_REQUIRED",
            linkRequest: {
              security: {
                name: t.name,
                isin: t.isin || null,
                exchange: t.exchange || null,
                symbol: t.symbol || null,
                series: t.series || null,
              },
              rowIds: relatedTrades.map((trade) => trade.rowId).filter(Boolean),
              sellQuantity: relatedTrades.reduce((sum, trade) => sum + Number(trade.quantity || 0), 0),
              candidates: eligibleLegacyHoldings
                .sort((a, b) => String(a.companyName || "").localeCompare(String(b.companyName || "")))
                .slice(0, 50)
                .map((holding) => ({
                  holdingId: holding.id,
                  name: holding.companyName,
                  quantity: holding.quantity,
                  entityName: (holding.entityId && entityById.get(holding.entityId)) || null,
                })),
            },
          },
        );
      }
    }
    let postHoldingId: string | null = existing?.id ?? null;
    const protectedExisting = existing && portfolio.type === "DIRECT_EQUITY"
      ? await permitLockedStockTrade(tx, tenantId, { ...existing, portfolioId: portfolio.id,
        entityId: ledgerEntityId(existing), currency: existing.currency || portfolio.currency || "INR",
      }, tradeDate) : false;
    let avgCostAtSale: number | null = null;
    let realizedGain: number | null = null;

    if (t.action === "BUY") {
      if (existing) {
        snapshotPrior(existing);
        const oldQty = existing.quantity || 0;
        const oldCostTotal = existing.purchaseValue ?? ((existing.avgCost || 0) * oldQty);
        const newQty = oldQty + t.quantity;
        const newCostTotal = oldCostTotal + t.netAmount;
        const newCurrent = currentValueAtExistingMarket(existing, newQty);
        const updated = await storage.updateHolding(existing.id, {
          ticker: protectedExisting ? existing.ticker : existing.ticker || t.symbol || null,
          isin: protectedExisting ? existing.isin : existing.isin || t.isin || null,
          exchange: existing.exchange || t.exchange || null,
          series: existing.series || t.series || null,
          quantity: newQty,
          purchaseValue: newCostTotal,
          avgCost: newQty > 0 ? newCostTotal / newQty : null,
          currentValue: newCurrent,
          gainValue: newCurrent != null ? newCurrent - newCostTotal : null,
          gainPct: newCostTotal && newCurrent != null
            ? ((newCurrent - newCostTotal) / newCostTotal) * 100
            : null,
          irr: computeOpenPositionIrr({
            oldPurchaseValue: existing.purchaseValue ?? null,
            purchaseDate: existing.purchaseDate ?? null,
            tradeAmount: t.netAmount,
            tradeDateIso: tradeDate,
            newCurrentValue: newCurrent,
          }),
        }, tx);
        Object.assign(existing, updated);
        postHoldingId = existing.id;
        results.push({ name: t.name, action: "BUY", applied: "updated" });
      } else {
        const created = await storage.createHolding({
          snapshotId: snapshot.id,
          entityId: selectedEntity?.id || portfolio.entityId || null,
          companyName: t.name,
          ticker: t.symbol || null,
          isin: t.isin || null,
          exchange: t.exchange || null,
          series: t.series || null,
          currency: portfolio.currency || "INR",
          quantity: t.quantity,
          avgCost: t.netAmount / t.quantity,
          purchaseValue: t.netAmount,
          marketPrice: null,
          currentValue: null,
          gainValue: null,
          gainPct: null,
          purchaseDate: tradeDate,
          needsReview: t.needsReview ?? false,
          rawHoldingText: t.originalName || t.rawSourceText || t.name,
          rawRowJson: {
            originalName: t.originalName ?? null,
            rawSourceText: t.rawSourceText ?? null,
            rawIdentifiers: t.rawIdentifiers ?? null,
            reviewReasons: t.reviewReasons ?? null,
          },
        }, tx);
        held.push(created);
        createdIds.push(created.id);
        postHoldingId = created.id;
        results.push({ name: t.name, action: "BUY", applied: "created" });
      }
    } else {
      // SELL
      if (!existing || !(existing.quantity > 0)) {
        throw httpError(
          `Cannot sell "${t.name}" — no matching holding with quantity in this portfolio. ` +
          `Deselect that row or add the holding first.`,
          400,
        );
      }
      if (t.quantity > existing.quantity * 1.000001) {
        throw httpError(`Cannot sell ${t.quantity} of "${t.name}" — only ${existing.quantity} held.`, 400);
      }
      snapshotPrior(existing);
      const sellQty = Math.min(t.quantity, existing.quantity);
      const avgCost = existing.avgCost ??
        (existing.purchaseValue && existing.quantity ? existing.purchaseValue / existing.quantity : 0);
      const newQty = existing.quantity - sellQty;
      const fullyExited = newQty <= existing.quantity * 0.000001;
      avgCostAtSale = avgCost;
      realizedGain = t.netAmount - avgCost * sellQty;
      if (fullyExited) {
        if (protectedExisting) {
          await storage.updateHolding(existing.id, { quantity: 0, purchaseValue: 0, currentValue: 0, gainValue: 0 }, tx);
        } else await storage.deleteHolding(existing.id, tx);
        existing.quantity = 0;
        existing.__deleted = true;
        postHoldingId = protectedExisting ? existing.id : null;
        results.push({ name: t.name, action: "SELL", applied: "removed", realizedGain });
      } else {
        const ratio = newQty / existing.quantity;
        const newPurchase = existing.purchaseValue != null
          ? existing.purchaseValue * ratio
          : avgCost * newQty;
        const newCurrent = currentValueAtExistingMarket(existing, newQty);
        const updated = await storage.updateHolding(existing.id, {
          ticker: protectedExisting ? existing.ticker : existing.ticker || t.symbol || null,
          isin: protectedExisting ? existing.isin : existing.isin || t.isin || null,
          exchange: existing.exchange || t.exchange || null,
          series: existing.series || t.series || null,
          quantity: newQty,
          purchaseValue: newPurchase,
          currentValue: newCurrent,
          gainValue: newCurrent != null && newPurchase != null ? newCurrent - newPurchase : null,
          gainPct: newPurchase && newCurrent != null
            ? ((newCurrent - newPurchase) / newPurchase) * 100
            : null,
          irr: computeOpenPositionIrr({
            oldPurchaseValue: newPurchase,
            purchaseDate: existing.purchaseDate ?? null,
            tradeAmount: null,
            tradeDateIso: tradeDate,
            newCurrentValue: newCurrent,
          }),
        }, tx);
        Object.assign(existing, updated);
        postHoldingId = existing.id;
        results.push({ name: t.name, action: "SELL", applied: "reduced", realizedGain });
      }
    }
    postHoldingIdByFingerprint.set(rowFingerprint, postHoldingId);

    ledgerRows.push({
      tenantId,
      portfolioId: portfolio.id,
      portfolioName: portfolio.name,
      portfolioType: portfolio.type,
      entityId: ledgerEntityId(existing),
      entityName: ledgerEntityName(existing),
      originalEntityName: t.originalEntityName ?? null,
      action: t.action,
      name: t.name,
      ticker: t.symbol || null,
      isin: t.isin || null,
      exchange: t.exchange || null,
      series: t.series || null,
      brokerTradeId: t.tradeId || t.brokerTradeId || null,
      brokerOrderId: t.orderId || t.brokerOrderId || null,
      assetType: "equity",
      quantity: t.quantity,
      price: t.price,
      amount: t.netAmount,
      charges: t.charges ?? null,
      avgCostAtSale,
      realizedGain,
      currency: portfolio.currency || "INR",
      tradeDate,
      rawSourceText: t.rawSourceText ?? null,
      rawIdentifiers: linkedSourceHoldingId
        ? {
          ...(t.rawIdentifiers || {}),
          legacyHoldingLink: {
            sourceHoldingId: linkedSourceHoldingId,
            importHoldingId: existing?.id || null,
            explicitlyConfirmed: true,
          },
        }
        : t.rawIdentifiers ?? null,
      confidence: t.confidence ?? null,
      needsReview: t.needsReview ?? false,
      reviewReasons: t.reviewReasons ?? null,
      destinationKey,
      rowFingerprint,
      sourceFileHash: sourceMeta.sourceFileHash ?? null,
      parserVersion: sourceMeta.parserVersion ?? null,
      contractNoteImportId: noteImportId,
    });
  }
  if (ledgerRows.length > 0) {
    for (const row of ledgerRows) await assertStockLedgerMutation(tx, row, "create");
    await tx.insert(tradeTransactions).values(ledgerRows);
  }

  // Sync the derived snapshot's total value.
  const afterHoldings = await storage.getHoldingsBySnapshot(snapshot.id, tx);
  const total = afterHoldings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0);
  await storage.updateSnapshotTotalValue(snapshot.id, total, tx);
  const afterById = new Map(afterHoldings.map((holding: any) => [holding.id, holding]));
  const postAffected = newTrades.map((trade) => {
    const rowFingerprint = makeRowFingerprint(destinationKey, trade, fingerprintDate);
    const holdingId = postHoldingIdByFingerprint.get(rowFingerprint) ?? null;
    return {
      rowFingerprint,
      holdingId,
      stateSignature: holdingStateSignature(holdingId ? afterById.get(holdingId) : undefined),
    };
  });

  const createdSet = new Set(createdIds);
  const prior = Array.from(priorById.values()).filter((r) => !createdSet.has(r.id));
  await tx.update(contractNoteImports)
    .set({
      undoState: {
        prior,
        createdIds,
        postAffected,
        snapshot: {
          id: snapshot.id,
          priorTotalValue: latestSnapshot?.totalValue ?? null,
          created: snapshotCreated,
          sourceSnapshotId: latestSnapshot?.id ?? null,
        },
      },
    })
    .where(eq(contractNoteImports.id, noteImportId));

  return { noteImportId, results, duplicatesSkipped: duplicateFingerprints.length };
}

// ─────────────────────────────────────────────────────────────────────────────
//  REVIEWED APPLICATION OF HISTORY-ONLY NOTES
// ─────────────────────────────────────────────────────────────────────────────

type HoldingApplicationChange = {
  key: string; name: string; entityName: string | null; isin: string | null;
  currency: string; action: "BUY" | "SELL" | "MIXED";
  beforeQuantity: number; quantityChange: number; afterQuantity: number;
  beforeCost: number | null; afterCost: number | null;
  location?: string;
  valuationNotice?: string;
  matchingNotice?: string;
  evidenceOnly?: boolean;
};

type HoldingApplicationGroup = {
  change: HoldingApplicationChange;
  sourceHoldingId: string | null;
  after: Record<string, any> | null;
  created: boolean;
  source?: ApplicationSource;
};

type HoldingApplicationPlan = {
  note: any; portfolio: any | null; bucket: string | null; owner: { id: string | null; name: string | null };
  rows: any[]; groups: HoldingApplicationGroup[]; changes: HoldingApplicationChange[];
  issues: string[]; holdingsSignature: string;
  sourceReviews: HoldingSourceReview[];
  selections: HoldingSourceSelection[];
  ownerReview: {
    required: boolean; sourceNames: string[]; selectedEntityId: string | null;
    candidates: Array<{ id: string; name: string; suggested: boolean }>;
  };
};

const REVIEW_TTL_MS = 10 * 60 * 1000;
const numberOrNull = (value: unknown): number | null =>
  value == null || !Number.isFinite(Number(value)) ? null : Number(value);

function applicationSecurityKey(row: any): string | null {
  if (row.isin) return `isin:${upper(row.isin)}`;
  if (row.exchange && row.ticker && row.series) {
    return `symbol:${upper(row.exchange)}:${upper(row.ticker)}:${upper(row.series)}`;
  }
  return null;
}

async function effectiveApplicationRows(
  tx: any, tenantId: string, family: "equity_line" | "equity_holding", rows: any[],
): Promise<{ rows: any[]; correctionVersions: Map<string, number> }> {
  if (!rows.length) return { rows, correctionVersions: new Map() };
  const corrections = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId),
    eq(holdingCorrections.holdingFamily, family),
    inArray(holdingCorrections.holdingId, rows.map((row) => row.id)),
  )).orderBy(holdingCorrections.version, holdingCorrections.createdAt);
  const byHolding = new Map<string, any[]>();
  for (const correction of corrections) {
    const list = byHolding.get(correction.holdingId) || [];
    list.push(correction);
    byHolding.set(correction.holdingId, list);
  }
  const versions = new Map<string, number>();
  const effective = rows.map((row) => {
    const history = byHolding.get(row.id) || [];
    versions.set(row.id, history.at(-1)?.version || 0);
    return history.length ? applyHoldingCorrectionOverlay(row, history, family) : row;
  });
  return { rows: effective, correctionVersions: versions };
}

function applicationIssue(message: string, issues: string[]) {
  if (!issues.includes(message)) issues.push(message);
}

async function buildHoldingApplicationPlan(tx: any, args: {
  tenantId: string; noteId: string; lock?: boolean; selections?: HoldingSourceSelection[]; ownerEntityId?: string;
}): Promise<HoldingApplicationPlan> {
  const selections = holdingSourceSelectionsSchema.parse(args.selections);
  if (new Set(selections.map(s => s.key)).size !== selections.length ||
      new Set(selections.map(s => `${s.family}:${s.holdingId}`)).size !== selections.length) {
    throw httpError("Each security and source holding can be selected only once.", 400);
  }
  const [note] = await tx.select().from(contractNoteImports).where(and(
    eq(contractNoteImports.id, args.noteId), eq(contractNoteImports.tenantId, args.tenantId),
  )).limit(1);
  if (!note) throw httpError("Contract note import not found.", 404);
  if (note.reversalOfImportId) throw httpError("A reversal note cannot be applied to current holdings.", 409);
  if (note.holdingApplicationStatus === "APPLIED" || note.holdingsAppliedAt) {
    throw httpError("This contract note has already been applied to current holdings.", 409);
  }
  if (note.entryMode !== "HISTORY_ONLY") {
    throw httpError("Only imported history-only contract notes can be reviewed for a one-time holding application.", 409);
  }
  const [existingReversal] = await tx.select({ id: contractNoteImports.id }).from(contractNoteImports).where(and(
    eq(contractNoteImports.tenantId, args.tenantId), eq(contractNoteImports.reversalOfImportId, note.id),
  )).limit(1);
  if (existingReversal) throw httpError("This note has already been reversed and cannot be applied to current holdings.", 409);

  const isPortfolio = note.bucket === "PORTFOLIO";
  let portfolio: any | null = null;
  if (isPortfolio) {
    if (!note.portfolioId) throw httpError("This note has no destination portfolio.", 409);
    const [found] = await tx.select().from(portfolios).where(and(
      eq(portfolios.id, note.portfolioId), eq(portfolios.tenantId, args.tenantId),
    )).limit(1);
    if (!found || found.type !== "DIRECT_EQUITY") throw httpError("The note's direct-equity portfolio is unavailable.", 409);
    portfolio = found;
    if (args.lock) await acquireContractNotePortfolioLock(tx, args.tenantId, portfolio.id);
  } else {
    if (!["PROMOTER", "IIFL", "STF"].includes(note.bucket)) {
      throw httpError("This note does not target a supported direct-stock book.", 409);
    }
    if (args.lock) await acquireBucketLock(tx, args.tenantId, note.bucket);
  }

  const entitiesForTenant = await storage.getEntities(undefined, args.tenantId, tx);
  const canonicalNoteOwner = note.entityName && findUniqueContractNoteEntityName(note.entityName, entitiesForTenant);
  const namedOwners = note.entityName
    ? entitiesForTenant.filter((entity: any) => entity.name === canonicalNoteOwner)
    : [];
  if (note.entityName && namedOwners.length !== 1) {
    throw httpError("The reviewed owner is no longer one exact entity in this workspace.", 409);
  }
  const assignedOwner = namedOwners[0] || (portfolio?.entityId
    ? entitiesForTenant.find((entity: any) => entity.id === portfolio.entityId)
    : undefined);
  const selectedOwner = args.ownerEntityId
    ? entitiesForTenant.find((entity: any) => entity.id === args.ownerEntityId)
    : undefined;
  if (args.ownerEntityId && !selectedOwner) throw httpError("Choose an existing investor in this workspace.", 400);
  if (assignedOwner && selectedOwner && assignedOwner.id !== selectedOwner.id) {
    throw httpError("This note already has an assigned investor; a different investor cannot be substituted.", 409);
  }
  const ownerEntity = assignedOwner || selectedOwner;
  if (portfolio?.entityId && !ownerEntity) throw httpError("The portfolio owner is no longer available in this workspace.", 409);
  const owner = { id: ownerEntity?.id || null, name: ownerEntity?.name || null };

  const tenantLedger = await storage.getTradeTransactions(args.tenantId, tx);
  const approvedClosedIds = reviewedClosedTransactionIds(tenantLedger);
  const ledger = tenantLedger
    .filter(row => row.contractNoteImportId === note.id)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const issues: string[] = [];
  const sourceNames = [...new Set(ledger.map(row => row.originalEntityName).filter((name): name is string => !!name))];
  const parsedClientName = note.sourceMetadata?.parsedHeader?.clientName;
  if (typeof parsedClientName === "string" && parsedClientName && !sourceNames.includes(parsedClientName)) sourceNames.push(parsedClientName);
  const ownerReviewRequired = !assignedOwner && (!!args.ownerEntityId || sourceNames.length > 0 ||
    ledger.some(row => !!row.entityId || !!row.entityName) || note.bucket === "STF");
  const ownerReview = {
    required: ownerReviewRequired, sourceNames, selectedEntityId: owner.id,
    candidates: entitiesForTenant.map(entity => ({
      id: entity.id, name: entity.name,
      suggested: sourceNames.some(name => importNameSimilarity(name, entity.name) >= 0.5),
    })).sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name)),
  };
  if (!owner.id && ownerReviewRequired) {
    applicationIssue("Select the investor for this saved note. Its broker name was retained, but no investor was assigned. No re-upload is needed.", issues);
  }
  if (isPortfolio) {
    const portfolioSnapshots = await storage.getSnapshotsByPortfolio(portfolio!.id, tx);
    const newerStatement = findNewerAuthoritativeStatement(note.tradeDate, portfolioSnapshots);
    if (newerStatement && !ledger.every(row => approvedClosedIds.has(row.id))) {
      applicationIssue(
        `This note is dated ${note.tradeDate}, but the portfolio already has a newer authoritative statement dated ${newerStatement.asOfDate}. Applying this backdated note to current holdings is blocked.`,
        issues,
      );
    }
  }
  if (!ledger.length) applicationIssue("This note has no retained trade evidence to apply.", issues);
  const forwardRows = ledger.filter((row: any) => !row.reversalOfTransactionId);
  if (forwardRows.length !== ledger.length) applicationIssue("This note includes reversal evidence and cannot be safely applied.", issues);
  for (const row of forwardRows) {
    if (!["BUY", "SELL"].includes(row.action)) applicationIssue(`"${row.name}" is not a cash-equity BUY or SELL.`, issues);
    if (row.entryMode !== "HISTORY_ONLY") applicationIssue(`"${row.name}" is not retained history-only evidence.`, issues);
    // A matched/conflicting/unclassified historical row could already be in a
    // reconstructed ledger.  Applying it would be a silent double count.
    if (row.reconciliationStatus !== "RECORDED_NEW") {
      applicationIssue(`"${row.name}" cannot be applied because its historical reconciliation is ${row.reconciliationStatus || "unavailable"}.`, issues);
    }
    const unassignedReviewed = ownerReviewRequired && !!selectedOwner && !row.entityId && !row.entityName;
    const sameOwner = (row.entityId || null) === owner.id &&
      (!row.entityName || importNamesEqual(row.entityName, owner.name));
    if (!sameOwner && !unassignedReviewed) {
      applicationIssue(`"${row.name}" does not have the exact reviewed owner for this note.`, issues);
    }
    if (isPortfolio ? row.portfolioId !== portfolio!.id : row.portfolioId != null) {
      applicationIssue(`"${row.name}" belongs to a different destination book.`, issues);
    }
    if (!applicationSecurityKey(row)) applicationIssue(`"${row.name}" has no exact ISIN or exchange/symbol/series identity.`, issues);
    if ((row.currency || "INR") !== (portfolio?.currency || "INR")) {
      applicationIssue(`"${row.name}" has a different currency from the destination book.`, issues);
    }
    if (!(Number(row.quantity) > 0) || !Number.isFinite(Number(row.amount))) {
      applicationIssue(`"${row.name}" has invalid quantity or native amount evidence.`, issues);
    }
  }

  let sourceRows: any[] = [];
  let correctionVersions = new Map<string, number>();
  if (isPortfolio) {
    const raw = await applicationPortfolioRows(tx, portfolio!.id);
    // A REMOVAL is itself an effective correction.  Overlay before filtering so
    // a later derived snapshot cannot accidentally resurrect an archived row.
    const effective = await effectiveApplicationRows(tx, args.tenantId, "equity_holding", raw);
    sourceRows = effective.rows;
    correctionVersions = effective.correctionVersions;
  } else {
    const query = tx.select().from(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, args.tenantId), eq(equityLineHoldings.bucket, note.bucket),
    ));
    const raw = args.lock ? await query.for("update") : await query;
    const effective = await effectiveApplicationRows(tx, args.tenantId, "equity_line", raw);
    sourceRows = effective.rows;
    correctionVersions = effective.correctionVersions;
  }

  const additionalSources = note.bucket === "STF" ? [] : await additionalApplicationSources(tx, {
    tenantId: args.tenantId, ownerId: owner.id, ownerName: owner.name, lock: args.lock,
  });
  // Apply corrections before suggesting links, arithmetic or signing review.
  for (const family of ["equity_holding", "equity_line"] as const) {
    const sources = additionalSources.filter(source => source.family === family);
    const overlaid = await effectiveApplicationRows(tx, args.tenantId, family, sources.map(source => source.holding));
    sources.forEach((source, i) => { source.holding = overlaid.rows[i]; });
  }
  const baselineSignature = sha256Hex(JSON.stringify({ ledger, selections, owner,
    approvedClosedTransactionIds: [...approvedClosedIds].sort(),
    additionalSources, holdings: sourceRows
    .map((row) => ({ ...row, __correctionVersion: correctionVersions.get(row.id) || 0 }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id))) }));
  const stateById = new Map(sourceRows.map((row) => [row.id, { ...row }]));
  const grouped = new Map<string, any[]>();
  const currenciesBySecurity = new Map<string, Set<string>>();
  for (const row of forwardRows) {
    const key = applicationSecurityKey(row) || `invalid:${row.id}`;
    const currencies = currenciesBySecurity.get(key) || new Set<string>();
    currencies.add(row.currency || portfolio?.currency || "INR");
    currenciesBySecurity.set(key, currencies);
    const groupKey = `${key}|${row.currency || portfolio?.currency || "INR"}`;
    const list = grouped.get(groupKey) || [];
    list.push(row);
    grouped.set(groupKey, list);
  }
  for (const [key, currencies] of currenciesBySecurity) {
    if (currencies.size > 1) {
      applicationIssue(`"${key}" has trade evidence in multiple native currencies and cannot be applied automatically.`, issues);
    }
  }
  const groups: HoldingApplicationGroup[] = [];
  const sourceReviews: HoldingSourceReview[] = [];
  const usedSelections = new Set<string>();
  const usedSources = new Set<string>();
  for (const [groupKey, rows] of grouped) {
    const first = rows[0];
    const securityKey = applicationSecurityKey(first);
    // An accepted full history is evidence, not a new incremental purchase.
    // Let the user confirm the receipt without resurrecting an exited holding.
    // Eligibility comes from the complete, exact approved ledger, not its name.
    if (rows.every(row => approvedClosedIds.has(row.id))) {
      groups.push({
        change: { key: securityKey || groupKey, name: first.name, entityName: owner.name,
          isin: first.isin || null, currency: first.currency || "INR", action: first.action,
          beforeQuantity: 0, quantityChange: 0, afterQuantity: 0,
          beforeCost: 0, afterCost: 0, evidenceOnly: true,
          location: "Approved exited history — no current position",
          valuationNotice: "Already included in the approved fully exited history. Confirming retains this note as supporting evidence only; units, cost, value and cash flows will not be added again." },
        sourceHoldingId: null, after: null, created: false,
      });
      continue;
    }
    const candidates = securityKey ? Array.from(stateById.values()).filter((holding: any) => {
      if (isRemovedStockHolding(holding)) return false;
      if (isPortfolio ? (holding.entityId || null) !== owner.id : (holding.entityName || null) !== owner.name) return false;
      return applicationSecurityKey({ isin: holding.isin, ticker: holding.ticker, exchange: holding.exchange, series: holding.series }) === securityKey;
    }) : [];
    const selection = selections.find(s => s.key === (securityKey || groupKey));
    const additionalPurchase = candidates.length > 1 && rows.every(row => row.action === "BUY");
    // A purchase increases one existing lot, not every matching lot. Keep a
    // stable, visible default and allow an optional reviewed destination choice.
    const purchaseCandidates = additionalPurchase ? [...candidates].sort((a, b) =>
      Number(b.quantity || 0) - Number(a.quantity || 0) || String(a.id).localeCompare(String(b.id))) : [];
    const family = isPortfolio ? "equity_holding" : "equity_line";
    const purchaseDestination = additionalPurchase
      ? (selection ? purchaseCandidates.find(candidate => candidate.id === selection.holdingId && selection.family === family)
        : purchaseCandidates[0]) : undefined;
    if (candidates.length > 1 && !additionalPurchase) applicationIssue(`"${first.name}" matches multiple current holdings for the reviewed owner.`, issues);
    if (additionalPurchase) {
      sourceReviews.push({
        key: securityKey || groupKey, name: first.name, soldQuantity: 0,
        purchaseQuantity: rows.reduce((sum, row) => sum + Number(row.quantity), 0),
        selectedHoldingId: purchaseDestination?.id,
        candidates: purchaseCandidates.map(holding => ({
          holdingId: holding.id, family, name: holding.companyName || holding.name,
          location: isPortfolio ? "Direct Stocks" : note.bucket, quantity: Number(holding.quantity || 0), valueOnly: false,
        })),
      });
      if (selection) {
        usedSelections.add(selection.key);
        if (!purchaseDestination || selection.remainingQuantity != null) {
          applicationIssue(`The selected purchase holding for "${first.name}" is no longer eligible. Refresh the review.`, issues);
        }
      }
    }
    let state = additionalPurchase ? (purchaseDestination ? { ...purchaseDestination } : null)
      : candidates[0] ? { ...candidates[0] } : null;
    let selectedSource: ApplicationSource | undefined;
    const allSells = rows.every(row => row.action === "SELL");
    const soldQuantity = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
    if (selection && state && !additionalPurchase) applicationIssue(`"${first.name}" already has an exact holding; do not link a second source.`, issues);
    if (!state && allSells && securityKey) {
      const localSources: ApplicationSource[] = sourceRows.filter(holding =>
        isPortfolio ? (holding.entityId || null) === owner.id : (holding.entityName || null) === owner.name
      ).map(holding => ({
        family: isPortfolio ? "equity_holding" : "equity_line", holding,
        portfolioId: isPortfolio ? portfolio!.id : undefined,
        location: isPortfolio ? "Direct Stocks" : note.bucket, valueOnly: false,
      }));
      const proposed = [...localSources, ...additionalSources].filter(source => {
        const holding = source.holding;
        // Fund-backed sources are limited to the same equity-ETF view used by
        // the register, after correction overlays. Never offer ordinary funds.
        if (source.equityEtf && !isEquityEtfHolding(holding)) return false;
        if (isRemovedStockHolding(holding) || !(Number(holding.quantity) > 0)) return false;
        if ((holding.currency || "INR") !== (first.currency || "INR")) return false;
        const asTrade = { ...first, symbol: first.ticker };
        if (holdingHasIdentifierConflict(holding, asTrade)) return false;
        return applicationSecurityKey(holding) === securityKey || isLikelyLegacyNameMatch(holding, asTrade) ||
          // Missing legacy identifiers need an explicit, signed source choice;
          // a broker abbreviation alone must not hide the reviewable ETF.
          (source.equityEtf && !holding.isin && isEquityEtfHolding(first));
      });
      sourceReviews.push({
        key: securityKey, name: first.name, soldQuantity,
        candidates: proposed.map(source => ({
          holdingId: source.holding.id, family: source.family, name: source.holding.companyName || source.holding.name,
          location: source.location, quantity: Number(source.holding.quantity), valueOnly: source.valueOnly,
        })),
      });
      if (selection) {
        usedSelections.add(selection.key);
        selectedSource = proposed.find(source => source.holding.id === selection.holdingId && source.family === selection.family);
        if (!selectedSource) {
          applicationIssue(`The selected source for "${first.name}" is no longer eligible. Review its owner and identifiers.`, issues);
        } else {
          state = { ...selectedSource.holding };
          if (selectedSource.valueOnly) {
            if (selection.remainingQuantity == null) {
              applicationIssue(`Enter the remaining units of "${first.name}" after this sale; its existing entry is value-only.`, issues);
            } else {
              const beforeUnits = soldQuantity + selection.remainingQuantity;
              state.quantity = beforeUnits;
              state.avgCost = state.purchaseValue == null ? null : Number(state.purchaseValue) / beforeUnits;
              state.marketPrice = state.currentValue == null ? null : Number(state.currentValue) / beforeUnits;
            }
          } else if (selection.remainingQuantity != null) {
            applicationIssue(`"${first.name}" already has a unit balance; it cannot be overridden in this review.`, issues);
          }
          // Explicitly reviewed link enriches this derived holding, not the
          // original source, and cannot overwrite conflicting identifiers.
          state.isin ||= first.isin;
          state.ticker ||= first.ticker;
          state.exchange ||= first.exchange;
          state.series ||= first.series;
        }
      }
    }
    if (state) {
      const sourceKey = `${selectedSource?.family || (isPortfolio ? "equity_holding" : "equity_line")}:${state.id}`;
      if (usedSources.has(sourceKey)) applicationIssue(`"${first.name}" would apply more than one security group to the same holding.`, issues);
      usedSources.add(sourceKey);
    }
    if (state?.currency && state.currency !== (first.currency || portfolio?.currency || "INR")) {
      applicationIssue(`"${first.name}" has a different currency from the current holding.`, issues);
    }
    const sourceHoldingId = state?.id || null;
    if (note.bucket === "STF" && state) {
      const statementText = state.asOfDate || state.rawRowJson?.asOfDate || state.rawRowJson?.statementDate;
      const statementDate = assetDateToIso(statementText);
      const appliedDate = state.rawRowJson?.lastContractNoteTradeDate;
      if (statementText && !statementDate) applicationIssue(`"${first.name}" has an invalid statement date. Review the holding before applying this note.`, issues);
      if ((statementDate && statementDate >= note.tradeDate) || (appliedDate && appliedDate > note.tradeDate)) {
        applicationIssue(`"${first.name}" already has a statement or applied activity on or after this note. Save the note as history only; do not apply it to current units again.`, issues);
      }
    }
    const beforeQuantity = Number(state?.quantity || 0);
    const beforeCost = state ? numberOrNull(state.purchaseValue ?? (Number(state.avgCost || 0) * beforeQuantity)) : null;
    for (const row of rows) {
      const quantity = Number(row.quantity);
      if (!state && row.action === "SELL") {
        applicationIssue(`Cannot sell "${row.name}" because no exact current holding exists for the reviewed owner.`, issues);
        continue;
      }
      if (!state) {
        state = isPortfolio ? {
          entityId: owner.id, companyName: row.name, ticker: row.ticker, isin: row.isin, exchange: row.exchange, series: row.series,
          currency: row.currency || portfolio?.currency || "INR", quantity: 0, purchaseValue: 0, avgCost: null,
          marketPrice: null, currentValue: null, purchaseDate: row.tradeDate,
        } : {
          tenantId: args.tenantId, bucket: note.bucket, entityName: owner.name, name: row.name,
          ticker: row.ticker, isin: row.isin, exchange: row.exchange, series: row.series,
          quantity: 0, purchaseValue: 0, avgCost: null, marketPrice: null, currentValue: null,
          purchaseDate: row.tradeDate, source: "contract_note_reviewed",
        };
      }
      const oldQty = Number(state.quantity || 0);
      const oldCost = Number(state.purchaseValue ?? ((state.avgCost || 0) * oldQty));
      if (row.action === "BUY") {
        const nextQty = oldQty + quantity;
        const nextCost = oldCost + Number(row.amount);
        const nextCurrent = currentValueAtExistingMarket(state, nextQty);
        state.quantity = nextQty;
        state.purchaseValue = nextCost;
        state.avgCost = nextQty ? nextCost / nextQty : null;
        state.currentValue = nextCurrent;
      } else {
        if (quantity > oldQty * 1.000001) {
          applicationIssue(`Cannot sell ${quantity} of "${row.name}" — only ${oldQty} is currently held.`, issues);
          continue;
        }
        const nextQty = oldQty - quantity;
        if (nextQty <= oldQty * 0.000001) {
          state.quantity = 0;
          state.purchaseValue = 0;
          state.currentValue = 0;
        } else {
          const nextCurrent = currentValueAtExistingMarket(state, nextQty);
          state.quantity = nextQty;
          state.purchaseValue = oldCost * (nextQty / oldQty);
          state.currentValue = nextCurrent;
        }
      }
    }
    const actions = new Set(rows.map((row) => row.action));
    const afterQuantity = Number(state?.quantity || 0);
    const afterCost = state && afterQuantity > 0 ? numberOrNull(state.purchaseValue) : 0;
    if (note.bucket === "STF" && state) {
      state.irrPct = null;
      state.rawRowJson = { ...state.rawRowJson, lastContractNoteTradeDate: note.tradeDate };
    }
    if (state && (selectedSource?.family === "equity_holding" || (!selectedSource && isPortfolio))) {
      state.gainValue = state.currentValue == null || afterCost == null ? null : Number(state.currentValue) - afterCost;
      state.gainPct = afterCost && state.gainValue != null ? (state.gainValue / afterCost) * 100 : null;
      state.irr = null; // Do not carry a pre-sale statement return onto a derived position.
    }
    const change: HoldingApplicationChange = {
      key: securityKey || groupKey, name: first.name, entityName: owner.name, isin: first.isin || null,
      currency: first.currency || portfolio?.currency || "INR",
      action: actions.size === 2 ? "MIXED" : first.action,
      beforeQuantity, quantityChange: afterQuantity - beforeQuantity, afterQuantity, beforeCost, afterCost,
      location: selectedSource?.location || (isPortfolio ? "Direct Stocks" : note.bucket),
      ...(additionalPurchase ? {
        matchingNotice: `More than one holding matches this security and owner. This is an additional purchase: only the selected entry receives the new shares and purchase cost; all other entries remain unchanged. Confirm that this purchase has not already been included.`,
      } : {}),
      ...(selectedSource?.valueOnly ? {
        valuationNotice: "Remaining value and cost are prorated from the existing statement, not a new market valuation.",
      } : {}),
    };
    groups.push({ change, sourceHoldingId, after: state, created: !sourceHoldingId && afterQuantity > 0, source: selectedSource });
  }
  if (selections.some(selection => !usedSelections.has(selection.key))) applicationIssue("A holding selection does not belong to a reviewed purchase or unresolved sale in this note.", issues);
  return { note, portfolio, bucket: isPortfolio ? null : note.bucket, owner, rows: sourceRows, groups,
    changes: groups.map((group) => group.change), issues, holdingsSignature: baselineSignature, sourceReviews, selections, ownerReview };
}

export async function previewReviewedContractNoteHoldingApplication(tx: any, args: {
  tenantId: string; userId: string; noteId: string; selections?: HoldingSourceSelection[]; ownerEntityId?: string;
}) {
  const [alreadyApplied] = await tx.select({
    status: contractNoteImports.holdingApplicationStatus,
    appliedAt: contractNoteImports.holdingsAppliedAt,
    audit: contractNoteImports.holdingApplicationJson,
  }).from(contractNoteImports).where(and(
    eq(contractNoteImports.id, args.noteId), eq(contractNoteImports.tenantId, args.tenantId),
  )).limit(1);
  if (alreadyApplied?.status === "APPLIED" || alreadyApplied?.appliedAt) {
    return {
      noteId: args.noteId, status: "applied" as const,
      changes: Array.isArray((alreadyApplied.audit as any)?.changes) ? (alreadyApplied.audit as any).changes : [],
      issues: [] as string[], appliedAt: alreadyApplied.appliedAt!.toISOString(),
    };
  }
  const plan = await buildHoldingApplicationPlan(tx, args);
  if (plan.issues.length) return { noteId: args.noteId, status: "blocked" as const, changes: plan.changes, issues: plan.issues, sourceReviews: plan.sourceReviews, ownerReview: plan.ownerReview };
  const reviewToken = crypto.randomBytes(32).toString("base64url");
  await tx.insert(contractNoteHoldingReviews).values({
    tenantId: args.tenantId, noteImportId: args.noteId, tokenHash: sha256Hex(reviewToken),
    holdingsSignature: plan.holdingsSignature, expiresAt: new Date(Date.now() + REVIEW_TTL_MS),
    createdBy: args.userId,
  }).onConflictDoUpdate({
    target: [contractNoteHoldingReviews.tenantId, contractNoteHoldingReviews.noteImportId],
    set: { tokenHash: sha256Hex(reviewToken), holdingsSignature: plan.holdingsSignature,
      expiresAt: new Date(Date.now() + REVIEW_TTL_MS), usedAt: null, createdBy: args.userId, createdAt: new Date() },
  });
  return { noteId: args.noteId, status: "ready" as const, reviewToken, changes: plan.changes, issues: [] as string[], sourceReviews: plan.sourceReviews, ownerReview: plan.ownerReview };
}

export async function applyReviewedContractNoteHoldingApplication(tx: any, args: {
  tenantId: string; userId: string; noteId: string; reviewToken: string; selections?: HoldingSourceSelection[]; ownerEntityId?: string;
}) {
  // Lock the durable token first; the following book lock and signature
  // re-check make concurrent POSTs and stale reviews fail closed.
  const [review] = await tx.select().from(contractNoteHoldingReviews).where(and(
    eq(contractNoteHoldingReviews.tenantId, args.tenantId),
    eq(contractNoteHoldingReviews.noteImportId, args.noteId),
  )).for("update");
  if (!review || review.createdBy !== args.userId || review.tokenHash !== sha256Hex(args.reviewToken) || review.usedAt ||
      review.expiresAt.getTime() <= Date.now()) {
    throw httpError("This holding review expired, was already used, or is not valid for this note. Preview the note again.", 409);
  }
  const plan = await buildHoldingApplicationPlan(tx, { ...args, lock: true });
  if (plan.holdingsSignature !== review.holdingsSignature) {
    throw httpError("Current holdings changed since review. Preview the note again before applying it.", 409);
  }
  if (plan.issues.length) throw httpError(`This note cannot be applied: ${plan.issues.join(" ")}`, 409);

  const sourceAudit: any[] = [];
  const snapshotGroups = new Map<string, HoldingApplicationGroup[]>();
  const lineGroups: HoldingApplicationGroup[] = [];
  for (const group of plan.groups) {
    if (group.change.evidenceOnly) continue;
    const destinationPortfolioId = group.source?.family === "equity_line" ? null
      : group.source?.portfolioId || plan.portfolio?.id;
    if (destinationPortfolioId) {
      const groups = snapshotGroups.get(destinationPortfolioId) || [];
      groups.push(group);
      snapshotGroups.set(destinationPortfolioId, groups);
    } else lineGroups.push(group);
  }
  for (const [portfolioId, groups] of snapshotGroups) {
    const rows = portfolioId === plan.portfolio?.id ? plan.rows
      : (await effectiveApplicationRows(tx, args.tenantId, "equity_holding",
        await applicationPortfolioRows(tx, portfolioId))).rows;
    const afterById = new Map(rows.map(row => [row.id, { ...row }]));
    const newRows: any[] = [];
    for (const group of groups) {
      if (group.sourceHoldingId) {
        if (!group.after || group.change.afterQuantity <= 0) afterById.delete(group.sourceHoldingId);
        else afterById.set(group.sourceHoldingId, group.after);
      } else if (group.after && group.change.afterQuantity > 0) newRows.push(group.after);
    }
    const after = [...afterById.values(), ...newRows];
    // Keep a zero owner marker only when their final position is gone. Otherwise
    // entity-scoped views pick the older owner snapshot and resurrect the sale.
    for (const group of groups.filter(group => group.sourceHoldingId && group.change.afterQuantity === 0)) {
      const original = rows.find(row => row.id === group.sourceHoldingId);
      if (original && !after.some(row => (row.entityId || null) === (original.entityId || null))) {
        after.push({ ...original, quantity: 0, avgCost: 0, marketPrice: 0, purchaseValue: 0,
          currentValue: 0, gainValue: 0, gainPct: 0, irr: null,
          rawRowJson: { __removedDirectStock: true, contractNoteExit: plan.note.id } });
      }
    }
    const snapshotId = await writeApplicationSnapshot(tx, {
      portfolioId, date: plan.note.tradeDate,
      sourceName: `Reviewed contract note application — ${plan.note.noteNumber}`, rows: after,
    });
    sourceAudit.push({ portfolioId, snapshotId, sourceHoldingIds: groups.map(group => group.sourceHoldingId) });
  }
  if (lineGroups.length) {
    const ids = lineGroups.map(group => group.sourceHoldingId).filter((id): id is string => !!id);
    const raw = ids.length ? await tx.select().from(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, args.tenantId), inArray(equityLineHoldings.id, ids),
    )).for("update") : [];
    const corrections = await effectiveApplicationRows(tx, args.tenantId, "equity_line", raw);
    for (const group of lineGroups) {
      if (plan.bucket === "STF") {
        let holdingId = group.sourceHoldingId;
        if (holdingId && group.after) {
          const before = corrections.rows.find(row => row.id === holdingId);
          const next = { quantity: group.after.quantity, purchaseValue: group.after.purchaseValue,
            avgCost: group.after.avgCost, currentValue: group.after.currentValue,
            isin: group.after.isin, ticker: group.after.ticker, exchange: group.after.exchange, series: group.after.series,
            irrPct: null, rawRowJson: group.after.rawRowJson };
          // Keep zero-unit positions and before-images: they are historical evidence.
          await tx.insert(holdingCorrections).values({
            tenantId: args.tenantId, holdingFamily: "equity_line", holdingId,
            correctionMode: "DIRECT", version: (corrections.correctionVersions.get(holdingId) || 0) + 1,
            beforeValues: before, afterValues: next,
            reason: `Reviewed Short Term Funds contract note ${plan.note.noteNumber}`,
            actorUserId: args.userId,
          });
          await tx.update(equityLineHoldings).set({ ...next, updatedAt: new Date() }).where(and(
            eq(equityLineHoldings.id, holdingId), eq(equityLineHoldings.tenantId, args.tenantId),
          ));
        } else if (group.after && group.change.afterQuantity > 0) {
          const { id: _id, ...values } = group.after;
          const [created] = await tx.insert(equityLineHoldings).values({ ...values, userId: args.userId }).returning();
          holdingId = created.id;
        }
        if (holdingId) await tx.update(tradeTransactions).set({ appliedHoldingId: holdingId }).where(and(
          eq(tradeTransactions.tenantId, args.tenantId),
          eq(tradeTransactions.contractNoteImportId, plan.note.id),
          eq(tradeTransactions.isin, group.change.isin!),
        ));
        continue;
      }
      if (group.sourceHoldingId && group.change.afterQuantity <= 0) {
        await tx.delete(equityLineHoldings).where(and(eq(equityLineHoldings.id, group.sourceHoldingId),
          eq(equityLineHoldings.tenantId, args.tenantId)));
      } else if (group.sourceHoldingId && group.after) {
        const version = corrections.correctionVersions.get(group.sourceHoldingId) || 0;
        if (version > 0) {
          await tx.insert(holdingCorrections).values({
            tenantId: args.tenantId, holdingFamily: "equity_line", holdingId: group.sourceHoldingId,
            correctionMode: "OVERLAY", version: version + 1, beforeValues: {},
            afterValues: group.after, reason: `Reviewed contract note ${plan.note.noteNumber} applied to current holdings`,
            actorUserId: args.userId,
          });
        } else {
          const { id: _id, tenantId: _tenantId, bucket: _bucket, createdAt: _createdAt, updatedAt: _updatedAt, ...values } = group.after;
          await tx.update(equityLineHoldings).set({ ...values, updatedAt: new Date() }).where(and(
            eq(equityLineHoldings.id, group.sourceHoldingId), eq(equityLineHoldings.tenantId, args.tenantId),
          ));
        }
      } else if (group.after && group.change.afterQuantity > 0) {
        const { id: _id, ...values } = group.after;
        await tx.insert(equityLineHoldings).values(values);
      }
    }
  }
  const appliedAt = new Date();
  await tx.update(contractNoteHoldingReviews).set({ usedAt: appliedAt }).where(eq(contractNoteHoldingReviews.id, review.id));
  if (plan.ownerReview.required && plan.owner.id) {
    // Only the explicit, token-bound confirmation may associate previously
    // unassigned evidence. Retain broker names, IDs, amounts and source rows.
    await tx.update(tradeTransactions).set({ entityId: plan.owner.id, entityName: plan.owner.name }).where(and(
      eq(tradeTransactions.tenantId, args.tenantId),
      eq(tradeTransactions.contractNoteImportId, args.noteId),
      sql`${tradeTransactions.entityId} is null`, sql`${tradeTransactions.entityName} is null`,
    ));
  }
  await tx.update(contractNoteImports).set({
    ...(plan.ownerReview.required ? { entityName: plan.owner.name } : {}),
    holdingApplicationStatus: "APPLIED", holdingsAppliedAt: appliedAt, holdingsAppliedBy: args.userId,
    holdingApplicationJson: { changes: plan.changes, reviewId: review.id, holdingsSignature: plan.holdingsSignature,
      ...(plan.ownerReview.required ? { ownerReview: { previousEntityName: plan.note.entityName,
        entityId: plan.owner.id, entityName: plan.owner.name, originalNames: plan.ownerReview.sourceNames,
        actorUserId: args.userId, reviewedAt: appliedAt.toISOString() } } : {}),
      sourceSelections: plan.selections, sourceSnapshots: sourceAudit,
      linkedSources: plan.groups.filter(group => group.source).map(group => ({
        key: group.change.key, family: group.source!.family, portfolioId: group.source!.portfolioId,
        holdingId: group.sourceHoldingId, before: group.source!.holding,
        beforeQuantity: group.change.beforeQuantity, afterQuantity: group.change.afterQuantity,
      })),
    },
  }).where(and(eq(contractNoteImports.id, args.noteId), eq(contractNoteImports.tenantId, args.tenantId)));
  return { status: "applied" as const, changes: plan.changes, affectedPortfolioIds: [...snapshotGroups.keys()],
    message: plan.groups.every(group => group.change.evidenceOnly)
      ? "Supporting history confirmed. No current holdings or cash flows were changed."
      : "Reviewed contract note applied to current holdings exactly once." };
}

// ─────────────────────────────────────────────────────────────────────────────
//  APPEND-ONLY UNDO
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Undoes a contract-note import inside `tx` using an APPEND-ONLY strategy:
 *
 * - The original import record and its ledger rows are preserved.
 * - A new reversal import record (reversalOfImportId set) is inserted.
 * - Inverse ledger rows (reversalOfTransactionId set, opposite BUY/SELL) are
 *   inserted and linked to the reversal import.
 * - For bucket imports: pre-image holdings are restored from `undoState`.
 * - For portfolio imports: a new reversal snapshot is derived from the latest
 *   state. The import snapshot and every earlier snapshot remain immutable.
 *
 * Blocked (409) when:
 * - The import has already been reversed.
 * - Later same-book trades on the same securities exist and their direction
 *   is ambiguous (cannot determine clean pre-image).
 */
export async function undoContractNoteImport(tx: any, args: {
  tenantId: string;
  noteId: string;
}): Promise<{ reversed: number; entryMode: ContractNoteEntryMode }> {
  const { tenantId, noteId } = args;

  const [note] = await tx.select().from(contractNoteImports).where(and(
    eq(contractNoteImports.id, noteId),
    eq(contractNoteImports.tenantId, tenantId),
  ));
  if (!note) throw httpError("Contract note import not found.", 404);
  if (note.holdingApplicationStatus === "APPLIED" || note.holdingsAppliedAt) {
    throw httpError(
      "This history-only note has already changed current holdings. Its source evidence is retained, but undo is blocked because no audited inverse was requested.",
      409,
    );
  }
  const historyOnly = note.entryMode === "HISTORY_ONLY";

  // Serialize with imports BEFORE reading ledger rows.
  const isPortfolioNote = note.bucket === "PORTFOLIO" && note.portfolioId;
  if (isPortfolioNote) {
    await acquirePortfolioWriteLock(tx, tenantId, note.portfolioId);
  } else {
    await acquireBucketLock(tx, tenantId, note.bucket);
  }

  // This check must happen after the book lock. Otherwise two simultaneous
  // undo requests can both pass the check and append duplicate reversals.
  const [existingReversal] = await tx.select({ id: contractNoteImports.id })
    .from(contractNoteImports)
    .where(and(
      eq(contractNoteImports.tenantId, tenantId),
      eq(contractNoteImports.reversalOfImportId, noteId),
    ));
  if (existingReversal) {
    throw httpError("This import has already been reversed.", 409);
  }

  const ledgerRows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
    eq(tradeTransactions.contractNoteImportId, noteId),
    // Only the original rows (not any prior reversals of this same import).
  ));
  if (ledgerRows.some((row: { appliedHoldingId?: string | null }) => row.appliedHoldingId) && (await tx.select({ id: tradeTransactions.id })
    .from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
      eq(tradeTransactions.contractNoteImportId, noteId), activeStockTransactionPredicate()))).length !== ledgerRows.length) {
    throw httpError("This import contains a removed stock entry. Its original evidence is archived and cannot be restored by undoing the import.", 409);
  }

  // Filter to only forward rows (not already-inserted reversal rows that
  // happen to reference this import — defensive).
  const forwardRows = ledgerRows.filter((r: any) => !r.reversalOfTransactionId);

  const undoState = note.undoState as {
    prior: any[];
    createdIds: string[];
    postAffected?: Array<{
      rowFingerprint: string;
      holdingId: string | null;
      stateSignature: string | null;
    }>;
    snapshot?: {
      id: string;
      priorTotalValue: number | null;
      created?: boolean;
      sourceSnapshotId?: string | null;
    };
  } | null;

  // Legacy path: notes imported before this system existed lack undoState /
  // destinationKey. Provide a clear error rather than silent data corruption.
  if (!historyOnly && forwardRows.length === 0 && !undoState) {
    throw httpError(
      "This note was imported before undo was supported — its holding changes weren't recorded. " +
      "Please adjust the holdings and delete the ledger entries manually.",
      400,
    );
  }

  // Ambiguity guard: any later trade on the same stock in the same book
  // means the current holding state may no longer derive from this note alone.
  if (!historyOnly) {
    const noteNames = new Set(forwardRows.map((r: any) => norm(r.name)));
    const allTrades = await tx.select().from(tradeTransactions)
      .where(eq(tradeTransactions.tenantId, tenantId));
    const noteCreatedMs = new Date(note.createdAt).getTime();
    const bucketLabel = bucketLabels[note.bucket];
    const blockers = allTrades.filter((r: any) => {
      if (r.reversalOfTransactionId != null) return false;
      if (r.contractNoteImportId === noteId) return false;
      if (isPortfolioNote) {
        if (r.portfolioId !== note.portfolioId) return false;
      } else {
        if (r.portfolioId != null) return false;
        if (bucketLabel && r.portfolioName && r.portfolioName !== bucketLabel && r.portfolioName !== note.bucket) return false;
      }
      if (!noteNames.has(norm(r.name))) return false;
      if (r.tradeDate > note.tradeDate) return true;
      return new Date(r.createdAt).getTime() > noteCreatedMs;
    });
    if (blockers.length > 0) {
      const names = Array.from(new Set(blockers.map((r: any) => r.name))).slice(0, 5);
      throw httpError(
        `Cannot undo: later trades exist on ${names.join(", ")} — reversing this note would corrupt ` +
        `those positions. Delete or undo the newer trades first.`,
        409,
      );
    }
  }

  if (!historyOnly && isPortfolioNote && undoState?.snapshot?.id) {
    const latestSnapshot = await getLatestPortfolioSnapshot(tx, note.portfolioId);
    if (!latestSnapshot) {
      throw httpError("Cannot reverse this import because the portfolio no longer has a current snapshot.", 409);
    }
    const latestState = await storage.getHoldingsBySnapshot(latestSnapshot.id, tx);
    const expectedByFingerprint = new Map(
      (undoState.postAffected || []).map((entry) => [entry.rowFingerprint, entry]),
    );
    const importedState = latestSnapshot.id === undoState.snapshot.id
      ? latestState
      : await storage.getHoldingsBySnapshot(undoState.snapshot.id, tx);
    const changedRows = forwardRows.filter((orig: any) => {
      const expected = expectedByFingerprint.get(orig.rowFingerprint || "");
      if (expected) {
        const current = latestSnapshot.id === undoState.snapshot!.id
          ? latestState.find((row: any) => row.id === expected.holdingId)
          : findImportedSecurityForReversal(latestState, orig);
        return holdingStateSignature(current) !== expected.stateSignature;
      }
      if (latestSnapshot.id === undoState.snapshot!.id) return false;
      return holdingStateSignature(findImportedSecurityForReversal(importedState, orig)) !==
        holdingStateSignature(findImportedSecurityForReversal(latestState, orig));
    });
    if (changedRows.length > 0) {
      const names = Array.from(new Set(changedRows.map((row: any) => row.name))).slice(0, 5);
      throw httpError(
        `Cannot undo: a later snapshot changed ${names.join(", ")}. ` +
        "Reconcile or remove the newer snapshot before reversing this import.",
        409,
      );
    }
  }

  // ── Insert the reversal import record ────────────────────────────────────
  const reversalDestKey = note.destinationKey ??
    makeDestinationKey(tenantId, isPortfolioNote ? `PF:${note.portfolioId}` : note.bucket);
  const reversalImportFingerprint = sha256Hex(
    `reversal:${noteId}:${new Date().toISOString()}`,
  );

  const [reversalImport] = await tx.insert(contractNoteImports).values({
    tenantId,
    broker: note.broker,
    noteNumber: `REVERSAL:${note.noteNumber}`,
    tradeDate: note.tradeDate,
    bucket: note.bucket,
    portfolioId: note.portfolioId ?? null,
    entityName: note.entityName,
    entryMode: note.entryMode,
    tradesCount: forwardRows.length,
    destinationKey: reversalDestKey,
    importFingerprint: reversalImportFingerprint,
    sourceFileHash: note.sourceFileHash,
    parserVersion: note.parserVersion,
    sourceFormat: note.sourceFormat,
    documentType: note.documentType,
    documentConfidence: note.documentConfidence,
    sourceMetadata: note.sourceMetadata,
    reversalOfImportId: noteId,
    undoState: null,
  }).returning();

  // ── Insert inverse ledger rows ────────────────────────────────────────────
  for (const orig of forwardRows) {
    const inverseAction = orig.action === "BUY" ? "SELL" : "BUY";
    const inverseRowFp = sha256Hex(`reversal-row:${orig.id}:${reversalImport.id}`);
    await storage.createTradeTransaction({
      tenantId,
      portfolioId: orig.portfolioId ?? null,
      portfolioName: orig.portfolioName,
      portfolioType: orig.portfolioType,
      entityId: orig.entityId ?? null,
      entityName: orig.entityName ?? null,
      originalEntityName: orig.originalEntityName ?? null,
      action: inverseAction,
      name: orig.name,
      ticker: orig.ticker ?? null,
      isin: orig.isin ?? null,
      exchange: orig.exchange ?? null,
      series: orig.series ?? null,
      brokerTradeId: orig.brokerTradeId ?? null,
      brokerOrderId: orig.brokerOrderId ?? null,
      assetType: orig.assetType ?? "equity",
      quantity: orig.quantity,
      price: orig.price ?? null,
      amount: orig.amount != null ? -orig.amount : null,
      charges: orig.charges ?? null,
      avgCostAtSale: orig.avgCostAtSale ?? null,
      realizedGain: orig.realizedGain != null ? -orig.realizedGain : null,
      currency: orig.currency ?? "INR",
      tradeDate: orig.tradeDate,
      rawSourceText: orig.rawSourceText ?? null,
      rawIdentifiers: orig.rawIdentifiers ?? null,
      confidence: orig.confidence ?? null,
      needsReview: false,
      reviewReasons: null,
      destinationKey: reversalDestKey,
      rowFingerprint: inverseRowFp,
      sourceFileHash: orig.sourceFileHash ?? null,
      parserVersion: orig.parserVersion ?? null,
      reversalOfTransactionId: orig.id,
      reversalReason: `Undo of import ${noteId}`,
      contractNoteImportId: reversalImport.id,
      entryMode: orig.entryMode ?? note.entryMode ?? "APPLIED",
    }, tx);
  }

  // ── Restore holdings / snapshots ─────────────────────────────────────────
  if (historyOnly) {
    // Historical records are ledger-only; reversing them must remain ledger-only.
  } else if (isPortfolioNote) {
    if (!undoState) {
      throw httpError(
        "This note was imported before immutable reversal snapshots were supported. " +
        "No historical snapshot was changed.",
        400,
      );
    }

    // Clone the latest state so unrelated later activity remains present. The
    // ambiguity guard above ensures none of the affected securities changed
    // after this import.
    const latestSnapshot = await getLatestPortfolioSnapshot(tx, note.portfolioId);
    const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const reversalSnapshot = await storage.createSnapshot({
      portfolioId: note.portfolioId,
      asOfDate: todayIst,
      sourceName: `Contract note reversal — ${note.noteNumber}`,
      totalValue: latestSnapshot?.totalValue ?? 0,
    }, tx);

    const latestHoldings = latestSnapshot
      ? await storage.getHoldingsBySnapshot(latestSnapshot.id, tx)
      : [];
    const reversedHoldings: any[] = [];
    for (const current of latestHoldings) {
      const { id: _id, snapshotId: _snapshotId, ...fields } = current;
      reversedHoldings.push(await storage.createHolding({
        ...fields,
        snapshotId: reversalSnapshot.id,
      } as any, tx));
    }

    const priorRows = undoState.prior || [];
    const processed = new Set<string>();
    const reversalSecurityKey = (orig: any) => orig.isin
      ? `isin:${upper(orig.isin)}:${orig.entityId || ""}`
      : orig.ticker
        ? `symbol:${upper(orig.exchange)}:${upper(orig.ticker)}:${upper(orig.series)}:${orig.entityId || ""}`
        : `name:${norm(orig.name)}:${orig.entityId || ""}`;
    const legacyLinkBySecurityKey = new Map<string, { importHoldingId: string; sourceHoldingId: string | null }>();
    for (const orig of forwardRows) {
      const legacyLink = (orig.rawIdentifiers as any)?.legacyHoldingLink;
      if (
        legacyLink?.explicitlyConfirmed === true &&
        typeof legacyLink.importHoldingId === "string" &&
        legacyLink.importHoldingId
      ) {
        legacyLinkBySecurityKey.set(reversalSecurityKey(orig), {
          importHoldingId: legacyLink.importHoldingId,
          sourceHoldingId: typeof legacyLink.sourceHoldingId === "string"
            ? legacyLink.sourceHoldingId
            : null,
        });
      }
    }
    for (const orig of forwardRows) {
      const securityKey = reversalSecurityKey(orig);
      if (processed.has(securityKey)) continue;
      processed.add(securityKey);

      // Reversal may need to locate a row created from explicitly reviewed,
      // incomplete source identifiers. Keep this relaxed lookup private to the
      // already-audited import being reversed; normal imports remain strict.
      const currentMatch = findImportedSecurityForReversal(reversedHoldings, orig);
      const legacyLink = legacyLinkBySecurityKey.get(securityKey);
      const priorMatch = legacyLink
        ? priorRows.find((row) => row.id === legacyLink.importHoldingId)
        : findImportedSecurityForReversal(priorRows, orig);
      if (legacyLink && !priorMatch) {
        throw httpError(
          `Cannot undo: the recorded pre-import holding for "${orig.name}" is unavailable. ` +
          "No reversal was applied.",
          409,
        );
      }

      if (currentMatch) {
        await storage.deleteHolding(currentMatch.id, tx);
        currentMatch.__deleted = true;
      }
      if (priorMatch) {
        const { id: _id, snapshotId: _snapshotId, __deleted: _deleted, ...priorFields } = priorMatch;
        reversedHoldings.push(await storage.createHolding({
          ...priorFields,
          snapshotId: reversalSnapshot.id,
        }, tx));
      }
      // No prior row means this security was created by the imported BUY; the
      // cloned post-import row was removed above.
    }

    const restored = await storage.getHoldingsBySnapshot(reversalSnapshot.id, tx);
    const restoredTotal = restored.reduce((sum: number, holding: any) =>
      sum + (holding.currentValue || 0), 0);
    await storage.updateSnapshotTotalValue(reversalSnapshot.id, restoredTotal, tx);
  } else {
    // Bucket variant: restore from pre-images captured at import time.
    if (!undoState) {
      throw httpError(
        "This note was imported before undo was supported — its holding changes weren't recorded. " +
        "Please adjust the holdings and delete the ledger entries manually.",
        400,
      );
    }

    // Delete holdings the import created.
    if (undoState.createdIds.length > 0) {
      await tx.delete(equityLineHoldings).where(and(
        eq(equityLineHoldings.tenantId, tenantId),
        inArray(equityLineHoldings.id, undoState.createdIds),
      ));
    }

    // Restore each touched holding to its exact pre-import row.
    for (const prior of undoState.prior) {
      if (prior.tenantId !== tenantId) continue; // defense in depth
      const row = {
        ...prior,
        createdAt: prior.createdAt ? new Date(prior.createdAt) : undefined,
        updatedAt: prior.updatedAt ? new Date(prior.updatedAt) : new Date(),
      };
      const [existing] = await tx.select().from(equityLineHoldings)
        .where(eq(equityLineHoldings.id, prior.id)).for("update");
      if (existing) {
        const { id, ...rest } = row;
        await tx.update(equityLineHoldings).set(rest).where(eq(equityLineHoldings.id, id));
      } else {
        await tx.insert(equityLineHoldings).values(row);
      }
    }
  }

  return {
    reversed: forwardRows.length,
    entryMode: historyOnly ? "HISTORY_ONLY" : "APPLIED",
  };
}
