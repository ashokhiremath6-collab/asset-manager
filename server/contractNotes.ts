import { activeStockTransactionPredicate } from "./direct-stock-removal";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
// Contract-note import + undo core, shared by the /api/contract-notes routes
// and the integration tests. Both operations run inside a caller-provided
// tenant transaction (withTenantDbContext) and serialize on a per-tenant+bucket
// Postgres advisory lock so a concurrent import can never interleave with an
// undo's ambiguity check.
import crypto from "node:crypto";
import { sql, and, eq, inArray } from "drizzle-orm";
import {
  contractNoteImports, tradeTransactions, equityLineHoldings, equityHoldings, snapshots,
} from "@shared/schema";
import { storage } from "./storage";
import { computeOpenPositionIrr } from "./xirr";
import { acquirePortfolioWriteLock, getLatestPortfolioSnapshot } from "./portfolio-write-lock";
import {
  classifyDirectEquityImportRows,
  type DirectEquityImportClassification,
} from "./direct-equity-complete-history";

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
    assetType: "equity",
    quantity: trade.quantity,
    price: trade.price,
    amount: trade.netAmount,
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
      sourceMetadata: sourceMeta.sourceMetadata ?? null,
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
      portfolioType: "DIRECT_EQUITY",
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
      sourceMetadata: sourceMeta.sourceMetadata ?? null,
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
    return { ...holdingFields, id: clonedId, snapshotId: snapshot.id };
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
          ticker: existing.ticker || t.symbol || null,
          isin: existing.isin || t.isin || null,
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
        await storage.deleteHolding(existing.id, tx);
        existing.quantity = 0;
        existing.__deleted = true;
        postHoldingId = null;
        results.push({ name: t.name, action: "SELL", applied: "removed", realizedGain });
      } else {
        const ratio = newQty / existing.quantity;
        const newPurchase = existing.purchaseValue != null
          ? existing.purchaseValue * ratio
          : avgCost * newQty;
        const newCurrent = currentValueAtExistingMarket(existing, newQty);
        const updated = await storage.updateHolding(existing.id, {
          ticker: existing.ticker || t.symbol || null,
          isin: existing.isin || t.isin || null,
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
