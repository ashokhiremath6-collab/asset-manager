import { calculateXIRR } from "@shared/xirr";
import { stockCurrentCycle } from "./stock-current-cycle";
import { brokerFillSourceKey } from "./broker-fill-source-key";
import { isImmaterialUnitDifference } from "@shared/financial-materiality";
import { reviewedSgOpeningForRows } from "./reviewed-closed-sg-history";
import { attributeDemergerReturns, type DemergerReturnEvidence } from "./stock-demerger-history";

/**
 * The report deliberately operates on small, schema-shaped objects.  Keeping it
 * here (rather than in routes) makes the reconciliation rules independently
 * auditable and, importantly, prevents an accidental name based join.
 */
export type DirectEquityLedgerRow = {
  id: string;
  tenantId?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  portfolioId?: string | null;
  portfolioName?: string | null;
  appliedHoldingId?: string | null;
  positionLinkBlocked?: boolean;
  positionLinkSourceMissing?: boolean;
  positionLinkSourceVerified?: boolean;
  positionLinkHistorical?: boolean;
  positionHistoryKey?: string;
  positionLinkReason?: string;
  action: string;
  name?: string | null;
  ticker?: string | null;
  symbol?: string | null;
  isin?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity?: number | null;
  price?: number | null;
  amount?: number | null;
  signedCashAmount?: number | null;
  currency?: string | null;
  tradeDate?: string | null;
  valueDate?: string | null;
  entryMode?: string | null;
  contractNoteImportId?: string | null;
  linkedEventId?: string | null;
  legKind?: string | null;
  sourceFileHash?: string | null;
  brokerTradeId?: string | null;
  brokerOrderId?: string | null;
  reversalOfTransactionId?: string | null;
  correctionOfTransactionId?: string | null;
  reconciliationLockExcluded?: boolean;
  reconciliationStatus?: string | null;
  reconciliationJson?: { matchedTransactionIds?: string[] } | null;
  evidenceJson?: any;
};

export type DirectEquityContractNoteImport = {
  id: string;
  tenantId?: string | null;
  noteNumber?: string | null;
  tradeDate?: string | null;
  destinationKey?: string | null;
  reversalOfImportId?: string | null;
  createdAt?: string | Date | null;
};

export type DirectEquityHoldingRow = {
  portfolioId?: string | null;
  id: string;
  workingHistoryKey?: string;
  workingHistoryIssue?: string;
  terminalDate?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  companyName?: string | null;
  name?: string | null;
  ticker?: string | null;
  symbol?: string | null;
  isin?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity?: number | null;
  currentValue?: number | null;
  purchaseValue?: number | null;
  currency?: string | null;
};

export type CompleteHistoryFlow = {
  date: string;
  amount: number;
  sourceTransactionIds: string[];
};

export type CompleteHistoryReconciliation = {
  manualRows: number;
  contractRows: number;
  matchedContractRows: number;
  excludedRows: number;
  status: "MANUAL_ONLY" | "CONTRACT_ONLY" | "MATCHED" | "DISCREPANCY";
  warnings: string[];
};

export type CompleteHistorySecurity = {
  corporateActionHoldingIds?: string[];
  demergerFlowsVerified?: boolean;
  /** Complete actual cash flows across both sides; individual cost allocation may still need review. */
  demergerPortfolioFlowsVerified?: boolean;
  positionCost?: number | null;
  /** Optional read-only input for dated position reconstruction, never new trades. */
  workingHistory?: {
    demerger?: DemergerReturnEvidence;
    portfolioId: string | null; isin: string | null; ticker: string | null;
    /** Effective current holdings only; null is not evidence of a zero/exit. */
    currentPositionQuantity?: number | null;
    issues: string[];
    /** Calculation blockers separate from current-anchor quantity coverage. */
    performanceIssues?: string[];
    performanceEvidenceIssues?: Array<{ date: string | null; reason: string }>;
    events: Array<{ id: string; action: string; date: string; quantity: number; amount: number }>;
  };
  entityId: string | null;
  entityName: string;
  securityKey: string;
  name: string;
  currency: string;
  historyBasis?: "SAVED_PURCHASE" | "TRANSACTIONS";
  historyEvidenceNote?: string;
  openingPositionEvidence?: { quantity: number; cost: number; purchaseDate: string | null; sourceHoldingIds: string[]; asOfDate?: string | null };
  historyEstimated?: boolean;
  xirrPct: number | null;
  currentHoldingsXirrPct?: number | null;
  currentCycleStartDate?: string | null;
  currentCycleFlows?: CompleteHistoryFlow[];
  currentHoldingsXirrReason?: string | null;
  realizedGain: number | null;
  unrealizedGain: number | null;
  terminalValue: number;
  flowCount: number;
  flows: CompleteHistoryFlow[];
  quantityReconciliation: { ledgerQuantity: number; currentQuantity: number; difference: number; status: "MATCHED" | "MISMATCH" | "UNAVAILABLE" };
  reconciliation: CompleteHistoryReconciliation;
};

export type CompleteHistoryEntity = Omit<CompleteHistorySecurity, "securityKey" | "name"> & {
  securities: CompleteHistorySecurity[];
  xirrCoverage: {
    includedPositionCount: number;
    excludedPositionCount: number;
    totalPositionCount: number;
  };
};

export type CompleteHistoryCurrency = {
  currency: string;
  securities: CompleteHistorySecurity[];
  entities: CompleteHistoryEntity[];
  consolidated: Omit<CompleteHistoryEntity, "securities" | "entityId" | "entityName">;
};

export type DirectEquityCompleteHistory = { currencies: CompleteHistoryCurrency[] };

function contractNoteVersionKey(row: DirectEquityContractNoteImport) {
  const tenantId = (row.tenantId || "").trim();
  const destinationKey = (row.destinationKey || "").trim();
  const noteNumber = (row.noteNumber || "").trim().toUpperCase();
  const tradeDate = dateOk(row.tradeDate) ? row.tradeDate : null;
  if (!tenantId || !destinationKey || !noteNumber || !tradeDate) return null;
  return `${tenantId}|${destinationKey}|${noteNumber}|${tradeDate}`;
}

function contractNoteCreatedAtMillis(value?: string | Date | null) {
  if (!value) return 0;
  const millis = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(millis) ? millis : 0;
}

/**
 * A broker contract-note number is a document identity within a tenant,
 * destination and trade date. Re-imports replace earlier parser versions; they
 * are not additive ledgers. Unknown imports and append-only reversals remain.
 */
export function selectEffectiveDirectEquityLedgerRows<T extends DirectEquityLedgerRow>(input: {
  ledgerRows: T[];
  contractNoteImports: DirectEquityContractNoteImport[];
}) {
  const importById = new Map(input.contractNoteImports.map((row) => [row.id, row]));
  const newestByVersionKey = new Map<string, DirectEquityContractNoteImport>();

  for (const row of input.contractNoteImports) {
    if (row.reversalOfImportId) continue;
    const key = contractNoteVersionKey(row);
    if (!key) continue;
    const current = newestByVersionKey.get(key);
    const rowCreatedAt = contractNoteCreatedAtMillis(row.createdAt);
    const currentCreatedAt = contractNoteCreatedAtMillis(current?.createdAt);
    if (!current || rowCreatedAt > currentCreatedAt || (rowCreatedAt === currentCreatedAt && row.id > current.id)) {
      newestByVersionKey.set(key, row);
    }
  }

  return input.ledgerRows.filter((row) => {
    if (row.reconciliationLockExcluded) return false;
    if (!row.contractNoteImportId) return true;
    const importRow = importById.get(row.contractNoteImportId);
    if (!importRow || importRow.reversalOfImportId) return true;
    const key = contractNoteVersionKey(importRow);
    if (!key) return true;
    return newestByVersionKey.get(key)?.id === importRow.id;
  });
}

export type DirectEquityIncomingImportRow = {
  rowId: string;
  action: string;
  name?: string | null;
  isin?: string | null;
  exchange?: string | null;
  symbol?: string | null;
  series?: string | null;
  quantity?: number | null;
  netAmount?: number | null;
  currency?: string | null;
  entityId?: string | null;
  portfolioId?: string | null;
  portfolioName?: string | null;
  tradeDate?: string | null;
};

export type DirectEquityImportClassification = {
  rowId: string;
  status: "MATCHED_EXISTING" | "RECORDED_NEW" | "CONFLICT" | "UNAVAILABLE";
  matchedTransactionIds: string[];
  reason: string;
  manualQuantity: number;
  importQuantity: number;
  manualAmount: number;
  importAmount: number;
};

const TRADE_ACTIONS = new Set(["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SPLIT", "DIVIDEND", "INTEREST", "FEE", "MERGER_IN", "MERGER_OUT", "MERGER_CASH"]);
const BUY_ACTIONS = new Set(["BUY", "SUBSCRIPTION"]);
const norm = (value?: string | null) => (value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
const currencyOf = (value?: string | null) => (value || "INR").trim().toUpperCase() || "INR";
const owner = (value?: string | null) => value || null;
const dateOk = (value?: string | null): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** ISIN is global; exchange, ticker and series together are the fallback. */
function strongIdentity(row: Pick<DirectEquityLedgerRow, "isin" | "exchange" | "ticker" | "symbol" | "series">): string | null {
  const isin = norm(row.isin);
  if (isin) return `isin:${isin}`;
  const exchange = norm(row.exchange);
  const symbol = norm(row.ticker || row.symbol);
  const series = norm(row.series);
  return exchange && symbol && series ? `listing:${exchange}:${symbol}:${series}` : null;
}
function listingIdentity(row: Pick<DirectEquityLedgerRow, "exchange" | "ticker" | "symbol" | "series">): string | null {
  const exchange = norm(row.exchange);
  const symbol = norm(row.ticker || row.symbol);
  const series = norm(row.series);
  return exchange && symbol && series ? `listing:${exchange}:${symbol}:${series}` : null;
}
function destinationBook(row: Pick<DirectEquityLedgerRow, "portfolioId" | "portfolioName">): string {
  return row.portfolioId != null ? `id:${row.portfolioId}` : `name:${row.portfolioName || ""}`;
}

function sourceKey(row: DirectEquityLedgerRow): string | null {
  if (row.linkedEventId) return `event:${norm(row.sourceFileHash)}:${row.linkedEventId}:${currencyOf(row.currency)}`;
  return brokerFillSourceKey(row);
}

function cashAmount(row: DirectEquityLedgerRow): number | null {
  const amount = row.signedCashAmount != null ? Math.abs(Number(row.signedCashAmount))
    : row.amount != null ? Math.abs(Number(row.amount))
    : Number(row.quantity) * Number(row.price);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/**
 * Preview/persistence gate for contract-note rows.  This is intentionally
 * stricter than display grouping: company names and bare tickers can never
 * turn an import into a match with a manually entered history row.
 */
export function classifyDirectEquityImportRows(input: {
  existingLedgerRows: DirectEquityLedgerRow[];
  incomingRows: DirectEquityIncomingImportRow[];
}): Record<string, DirectEquityImportClassification> {
  input = { ...input, existingLedgerRows: input.existingLedgerRows.filter(row => !row.reconciliationLockExcluded) };
  const superseded = new Set(input.existingLedgerRows.flatMap(row =>
    [row.reversalOfTransactionId, row.correctionOfTransactionId]).filter(Boolean) as string[]);
  const activeManual = input.existingLedgerRows.filter(row =>
    row.entryMode === "HISTORY_ONLY" && !row.contractNoteImportId &&
    row.action !== undefined && (row.action === "BUY" || row.action === "SELL") &&
    !row.reversalOfTransactionId && !superseded.has(row.id) && dateOk(row.tradeDate) &&
    strongIdentity(row) !== null && cashAmount(row) !== null);
  const result: Record<string, DirectEquityImportClassification> = {};
  type IncomingGroup = { rows: DirectEquityIncomingImportRow[]; identity: string; key: string };
  const groups = new Map<string, IncomingGroup>();
  for (const row of input.incomingRows) {
    const identity = strongIdentity(row);
    if (!identity || (row.action !== "BUY" && row.action !== "SELL") || !dateOk(row.tradeDate) ||
      !Number.isFinite(Number(row.quantity)) || !Number.isFinite(Number(row.netAmount))) {
      result[row.rowId] = {
        rowId: row.rowId, status: "UNAVAILABLE", matchedTransactionIds: [],
        reason: !identity ? "A strong ISIN or exchange+symbol+series identifier is required." : "A valid BUY/SELL date, quantity, and net amount is required.",
        manualQuantity: 0, importQuantity: 0, manualAmount: 0, importAmount: 0,
      };
      continue;
    }
    const portfolio = row.portfolioId != null ? `id:${row.portfolioId}` : `name:${row.portfolioName || ""}`;
    const key = `${owner(row.entityId) || "unassigned"}|${portfolio}|${currencyOf(row.currency)}|${identity}|${row.action}|${row.tradeDate}`;
    const group = groups.get(key) || { rows: [], identity, key };
    group.rows.push(row);
    groups.set(key, group);
  }
  for (const group of Array.from(groups.values())) {
    const sample = group.rows[0];
    const manual = activeManual.filter(row => {
      if (owner(row.entityId) !== owner(sample.entityId) || currencyOf(row.currency) !== currencyOf(sample.currency) ||
        strongIdentity(row) !== group.identity ||
        row.action !== sample.action || row.tradeDate !== sample.tradeDate) return false;
      return sample.portfolioId != null
        ? row.portfolioId === sample.portfolioId
        : (row.portfolioName || "") === (sample.portfolioName || "");
    });
    const importQuantity = group.rows.reduce((sum, row) => sum + Math.abs(Number(row.quantity)), 0);
    const importAmount = group.rows.reduce((sum, row) => sum + Math.abs(Number(row.netAmount)), 0);
    const manualQuantity = manual.reduce((sum, row) => sum + Math.abs(Number(row.quantity)), 0);
    const manualAmount = manual.reduce((sum, row) => sum + cashAmount(row)!, 0);
    const quantityMatches = Math.abs(manualQuantity - importQuantity) <= Math.max(1e-6, Math.max(manualQuantity, importQuantity) * 1e-5);
    const amountMatches = Math.abs(manualAmount - importAmount) <= Math.max(5, Math.max(manualAmount, importAmount) * 0.0025);
    const status: DirectEquityImportClassification["status"] = !manual.length ? "RECORDED_NEW"
      : quantityMatches && amountMatches ? "MATCHED_EXISTING" : "CONFLICT";
    const reason = status === "MATCHED_EXISTING" ? "Aggregate manual history matches the incoming contract-note evidence."
      : status === "CONFLICT" ? "Manual history exists but aggregate quantity or amount differs."
      : "No active manual HISTORY_ONLY evidence exists for this security, action, and date.";
    for (const row of group.rows) result[row.rowId] = {
      rowId: row.rowId, status, matchedTransactionIds: manual.map(row => row.id), reason,
      manualQuantity, importQuantity, manualAmount, importAmount,
    };
  }
  return result;
}

export type DirectEquityQuantitySnapshot = {
  id: string;
  portfolioId?: string | null;
  asOfDate: string;
  evidenceKind?: string | null;
  holdings: DirectEquityHoldingRow[];
};
export type DirectEquitySnapshotQuantityCheck = {
  portfolioId: string | null; entityId: string | null; entityName: string; securityKey: string; name: string;
  fromSnapshotId: string; fromDate: string; toSnapshotId: string; toDate: string;
  openingQuantity: number; buys: number; sells: number; expectedClosingQuantity: number; actualClosingQuantity: number | null;
  difference: number | null; status: "MATCHED" | "MISMATCH" | "UNAVAILABLE"; transactionIds: string[]; warnings: string[];
};

/** Build auditable position bridges between adjacent statement checkpoints. */
export function buildDirectEquitySnapshotQuantityChecks(input: {
  ledgerRows: DirectEquityLedgerRow[];
  snapshots: DirectEquityQuantitySnapshot[];
  entityNames?: Record<string, string>;
  requireAuthoritativeCurrentForPortfolioIds?: string[];
  terminalDate?: string;
}): DirectEquitySnapshotQuantityCheck[] {
  input = { ...input, ledgerRows: input.ledgerRows.filter(row => !row.reconciliationLockExcluded) };
  const superseded = new Set(input.ledgerRows.flatMap(r => [r.reversalOfTransactionId, r.correctionOfTransactionId]).filter(Boolean) as string[]);
  const allHoldings = input.snapshots.flatMap(s => s.holdings);
  const listingIsins = new Map<string, Set<string>>();
  for (const item of [...allHoldings, ...input.ledgerRows]) {
    const listing = listingIdentity(item); const isin = norm(item.isin);
    if (listing && isin) (listingIsins.get(listing) || (listingIsins.set(listing, new Set()), listingIsins.get(listing)!)).add(isin);
  }
  const identity = (item: DirectEquityLedgerRow | DirectEquityHoldingRow) => {
    const listing = listingIdentity(item), isins = listing ? listingIsins.get(listing) : undefined;
    return listing && isins?.size === 1 ? `isin:${Array.from(isins)[0]}` : strongIdentity(item);
  };
  const output: DirectEquitySnapshotQuantityCheck[] = [];
  const portfolios = Array.from(new Set(input.snapshots.filter(s => dateOk(s.asOfDate)).map(s => s.portfolioId || null)));
  for (const portfolioId of portfolios) {
    const snapshots = input.snapshots.filter(s => (s.portfolioId || null) === portfolioId && dateOk(s.asOfDate));
    const entities = Array.from(new Set(snapshots.flatMap(s => s.holdings.map(h => owner(h.entityId)))));
    for (const entityId of entities) {
      const checkpoints = snapshots.filter(s => s.holdings.some(h => owner(h.entityId) === entityId)).sort((a, b) => a.asOfDate.localeCompare(b.asOfDate));
      for (let index = 1; index < checkpoints.length; index++) {
        const opening = checkpoints[index - 1], closing = checkpoints[index];
        const positions = (snapshot: DirectEquityQuantitySnapshot) => {
          const map = new Map<string, { quantity: number; name: string; unavailable: boolean }>();
          for (const holding of snapshot.holdings.filter(h => owner(h.entityId) === entityId)) {
            const key = identity(holding) || `unavailable:holding:${holding.id}`;
            const prior = map.get(key) || { quantity: 0, name: holding.companyName || holding.name || holding.ticker || "Unknown security", unavailable: !identity(holding) };
            prior.quantity += Number.isFinite(Number(holding.quantity)) ? Number(holding.quantity) : 0;
            map.set(key, prior);
          }
          return map;
        };
        const start = positions(opening), end = positions(closing);
        const keys = new Set([...Array.from(start.keys()), ...Array.from(end.keys())]);
        for (const key of Array.from(keys)) {
          const open = start.get(key), close = end.get(key);
          const warnings: string[] = [];
          const candidates = input.ledgerRows.filter(r =>
            owner(r.entityId) === entityId && (r.portfolioId || null) === portfolioId &&
            (r.action === "BUY" || r.action === "SELL") && !r.reversalOfTransactionId && !superseded.has(r.id) &&
            dateOk(r.tradeDate) && r.tradeDate > opening.asOfDate && r.tradeDate <= closing.asOfDate &&
            identity(r) === key);
          const unknownTrades = input.ledgerRows.some(r => owner(r.entityId) === entityId && (r.portfolioId || null) === portfolioId &&
            (r.action === "BUY" || r.action === "SELL") && !r.reversalOfTransactionId && !superseded.has(r.id) &&
            dateOk(r.tradeDate) && r.tradeDate > opening.asOfDate && r.tradeDate <= closing.asOfDate && !identity(r));
          const selected = new Set(candidates.filter(r => !(r.contractNoteImportId && r.reconciliationStatus && r.reconciliationStatus !== "RECORDED_NEW")));
          const seen = new Set<string>();
          for (const row of candidates.filter(r => !!r.contractNoteImportId)) {
            const source = sourceKey(row);
            if (source && seen.has(source)) selected.delete(row); else if (source) seen.add(source);
          }
          const active = Array.from(selected);
          const unavailable = !!open?.unavailable || !!close?.unavailable || unknownTrades || active.some(r => !Number.isFinite(Number(r.quantity)) || Number(r.quantity) <= 0);
          if (unknownTrades) warnings.push("A trade in this interval has no strong security identifier.");
          const buys = active.filter(r => r.action === "BUY").reduce((n, r) => n + Math.abs(Number(r.quantity)), 0);
          const sells = active.filter(r => r.action === "SELL").reduce((n, r) => n + Math.abs(Number(r.quantity)), 0);
          const openingQuantity = open?.quantity || 0, actualClosingQuantity = close?.quantity || 0, expectedClosingQuantity = openingQuantity + buys - sells;
          const difference = expectedClosingQuantity - actualClosingQuantity;
          output.push({ portfolioId, entityId, entityName: input.entityNames?.[entityId || ""] || entityId || "Unassigned", securityKey: key, name: open?.name || close?.name || "Unknown security",
            fromSnapshotId: opening.id, fromDate: opening.asOfDate, toSnapshotId: closing.id, toDate: closing.asOfDate, openingQuantity, buys, sells, expectedClosingQuantity, actualClosingQuantity, difference,
            status: unavailable ? "UNAVAILABLE" : Math.abs(difference) <= Math.max(1e-6, Math.abs(actualClosingQuantity) * 1e-5) ? "MATCHED" : "MISMATCH",
            transactionIds: active.map(r => r.id), warnings });
        }
      }
    }
  }
  for (const portfolioId of input.requireAuthoritativeCurrentForPortfolioIds || []) {
    const portfolioSnapshots = input.snapshots.filter((snapshot) => snapshot.portfolioId === portfolioId && dateOk(snapshot.asOfDate));
    if (portfolioSnapshots.some((snapshot) => snapshot.evidenceKind === "CURRENT")) continue;
    const latestBySecurity = new Map<string, {
      entityId: string | null; securityKey: string; name: string;
      snapshotId: string; date: string; quantity: number;
    }>();
    for (const snapshot of [...portfolioSnapshots].sort((a, b) => b.asOfDate.localeCompare(a.asOfDate))) {
      for (const holding of snapshot.holdings) {
        const securityKey = identity(holding) || `unavailable:holding:${holding.id}`;
        const entityId = owner(holding.entityId);
        const key = `${entityId || "unassigned"}|${securityKey}`;
        if (latestBySecurity.has(key)) continue;
        latestBySecurity.set(key, {
          entityId,
          securityKey,
          name: holding.companyName || holding.name || holding.ticker || "Unknown security",
          snapshotId: snapshot.id,
          date: snapshot.asOfDate,
          quantity: Number.isFinite(Number(holding.quantity)) ? Number(holding.quantity) : 0,
        });
      }
    }
    for (const row of input.ledgerRows.filter((candidate) =>
      candidate.portfolioId === portfolioId && !candidate.reversalOfTransactionId && !superseded.has(candidate.id))) {
      const securityKey = identity(row) || `unavailable:transaction:${row.id}`;
      const entityId = owner(row.entityId);
      const key = `${entityId || "unassigned"}|${securityKey}`;
      if (latestBySecurity.has(key)) continue;
      latestBySecurity.set(key, {
        entityId,
        securityKey,
        name: row.name || row.ticker || "Unknown security",
        snapshotId: "none",
        date: dateOk(row.tradeDate) ? row.tradeDate! : input.terminalDate || "current",
        quantity: 0,
      });
    }
    for (const item of Array.from(latestBySecurity.values())) {
      output.push({
        portfolioId,
        entityId: item.entityId,
        entityName: input.entityNames?.[item.entityId || ""] || item.entityId || "Unassigned",
        securityKey: item.securityKey,
        name: item.name,
        fromSnapshotId: item.snapshotId,
        fromDate: item.date,
        toSnapshotId: `current-unavailable:${portfolioId}`,
        toDate: input.terminalDate || "current",
        openingQuantity: item.quantity,
        buys: 0,
        sells: 0,
        expectedClosingQuantity: item.quantity,
        actualClosingQuantity: null,
        difference: null,
        status: "UNAVAILABLE",
        transactionIds: [],
        warnings: ["No authoritative current snapshot exists; the present quantity is unknown and performance is unavailable."],
      });
    }
  }
  return output;
}

function aggregateFlows(events: Array<{ date: string; amount: number; id: string }>): CompleteHistoryFlow[] {
  const byDate = new Map<string, CompleteHistoryFlow>();
  for (const event of events) {
    const prior = byDate.get(event.date) || { date: event.date, amount: 0, sourceTransactionIds: [] };
    prior.amount += event.amount;
    prior.sourceTransactionIds.push(event.id);
    byDate.set(event.date, prior);
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Reconcile direct-equity ledger history.  An imported row is never joined to a
 * manual row by company name: groups exist only when an ISIN/listing matches,
 * or when the manual rows are explicitly attached to one holding id.
 */
export function buildDirectEquityCompleteHistory(input: {
  includeWorkingHistory?: boolean;
  ledgerRows: DirectEquityLedgerRow[];
  holdings: DirectEquityHoldingRow[];
  entityNames?: Record<string, string>;
  terminalDate: string;
  snapshotQuantityChecks?: DirectEquitySnapshotQuantityCheck[];
}): DirectEquityCompleteHistory {
  input = { ...input, ledgerRows: input.ledgerRows.filter(row => !row.reconciliationLockExcluded) };
  if (!dateOk(input.terminalDate)) throw new Error(`Invalid terminalDate "${input.terminalDate}"`);
  const superseded = new Set(input.ledgerRows.flatMap(r => [r.reversalOfTransactionId, r.correctionOfTransactionId]).filter(Boolean) as string[]);
  const excluded = new Map<string, number>();
  const addExcluded = (key: string) => excluded.set(key, (excluded.get(key) || 0) + 1);
  const holdingById = new Map(input.holdings.map(h => [h.id, h]));
  // A listing can be an alias for one ISIN only when the combined evidence
  // agrees.  This canonicalizes snapshot-only listings without ever bridging
  // a contradictory listing to an arbitrary ISIN.
  const listingIsins = new Map<string, Set<string>>();
  for (const item of [...input.holdings, ...input.ledgerRows]) {
    const listing = listingIdentity(item);
    const isin = norm(item.isin);
    if (listing && isin) (listingIsins.get(listing) || (listingIsins.set(listing, new Set()), listingIsins.get(listing)!)).add(isin);
  }
  const canonicalIdentity = (item: DirectEquityLedgerRow | DirectEquityHoldingRow) => {
    const listing = listingIdentity(item);
    const isins = listing ? listingIsins.get(listing) : undefined;
    if (listing && isins?.size === 1) return `isin:${Array.from(isins)[0]}`;
    return strongIdentity(item);
  };
  type Bucket = { key: string; entityId: string | null; currency: string; name: string; rows: DirectEquityLedgerRow[]; holdings: DirectEquityHoldingRow[]; warnings: string[] };
  const buckets = new Map<string, Bucket>();
  const bucketFor = (entityId: string | null, currency: string, identity: string, name: string) => {
    const key = `${entityId || "unassigned"}|${currency}|${identity}`;
    if (!buckets.has(key)) buckets.set(key, { key, entityId, currency, name, rows: [], holdings: [], warnings: [] });
    return buckets.get(key)!;
  };

  // Seed holdings, so an open position with no ledger history remains visible.
  for (const holding of input.holdings) {
    const identity = holding.workingHistoryKey ? `holding:${holding.workingHistoryKey}` : canonicalIdentity(holding) || `holding:${holding.id}`;
    const bucket = bucketFor(owner(holding.entityId), currencyOf(holding.currency), identity, holding.companyName || holding.name || holding.ticker || "Unknown security");
    bucket.holdings.push(holding);
    if (holding.workingHistoryIssue) bucket.warnings.push(holding.workingHistoryIssue);
  }
  const seenImportedSources = new Set<string>();
  const manualById = new Map(input.ledgerRows.filter(row => !row.contractNoteImportId && !row.reversalOfTransactionId && !superseded.has(row.id)).map(row => [row.id, row]));
  for (const row of input.ledgerRows) {
    if (row.reversalOfTransactionId || superseded.has(row.id) || !TRADE_ACTIONS.has(row.action)) { addExcluded("global"); continue; }
    if (!dateOk(row.tradeDate) || (row.action !== "SPLIT" && !row.action.startsWith("MERGER_") && !cashAmount(row))) { addExcluded("global"); continue; }
    if (row.legKind === "CASH" || row.legKind === "FX") { addExcluded("global"); continue; }
    const imported = !!row.contractNoteImportId;
    const source = imported ? sourceKey(row) : null;
    if (source && seenImportedSources.has(source)) { addExcluded("global"); continue; }
    if (source) seenImportedSources.add(source);
    const rowOwner = owner(row.entityId);
    let identity = canonicalIdentity(row);
    if (row.positionLinkHistorical && row.positionHistoryKey) identity = `historical:${row.positionHistoryKey}`;
    const linkedHolding = row.appliedHoldingId && !row.positionLinkBlocked ? holdingById.get(row.appliedHoldingId) : undefined;
    if (row.positionLinkBlocked && !row.positionLinkHistorical) {
      // Keep rejected associations visible, but never let canonical ISIN
      // bucketing silently accept what the position resolver rejected.
      identity = `unlinked:${row.portfolioId || ""}:${row.appliedHoldingId || row.id}`;
    }
    // Explicit appliedHoldingId is allowed, but only within its owner boundary.
    if (linkedHolding && owner(linkedHolding.entityId) === rowOwner) identity = linkedHolding.workingHistoryKey
      ? `holding:${linkedHolding.workingHistoryKey}` : canonicalIdentity(linkedHolding) || `holding:${linkedHolding.id}`;
    if (row.reconciliationStatus === "MATCHED_EXISTING" && !row.positionLinkBlocked) {
      const targets = (row.reconciliationJson?.matchedTransactionIds || []).map(id => manualById.get(id)).filter((manual): manual is DirectEquityLedgerRow =>
        !!manual && owner(manual.entityId) === rowOwner && manual.portfolioId === row.portfolioId && currencyOf(manual.currency) === currencyOf(row.currency));
      const identities = new Set(targets.map(manual => {
        if (manual.positionLinkHistorical && manual.positionHistoryKey) return `historical:${manual.positionHistoryKey}`;
        if (manual.positionLinkBlocked) return null;
        const holding = manual.appliedHoldingId ? holdingById.get(manual.appliedHoldingId) : undefined;
        return holding ? (holding.workingHistoryKey ? `holding:${holding.workingHistoryKey}` : canonicalIdentity(holding) || `holding:${holding.id}`)
          : canonicalIdentity(manual) || (manual.appliedHoldingId ? `holding:${manual.appliedHoldingId}` : null);
      }).filter(Boolean));
      if (identities.size === 1) identity = Array.from(identities)[0]!;
    }
    if (!identity) {
      // Names can only collect manual history that has already been explicitly
      // linked to precisely one applied holding; imports without a strong id are
      // intentionally not allowed into a security report.
      if (imported || !row.appliedHoldingId) { addExcluded("global"); continue; }
      identity = `holding:${row.appliedHoldingId}`;
    }
    const bucket = bucketFor(rowOwner, currencyOf(row.currency), identity, row.name || row.ticker || "Unknown security");
    bucket.rows.push(row);
    if (row.positionLinkBlocked && !row.positionLinkHistorical) {
      bucket.warnings.push(row.positionLinkReason || "The saved history association could not be verified.");
    }
    if (linkedHolding && !bucket.holdings.some(holding => holding.id === linkedHolding.id)) bucket.holdings.push(linkedHolding);
  }

  const securities: CompleteHistorySecurity[] = [];
  const invalidPerformanceRows = input.ledgerRows.filter(row =>
    !row.reversalOfTransactionId && !superseded.has(row.id) &&
    TRADE_ACTIONS.has(row.action) && !row.action.startsWith("MERGER_") && row.action !== "SPLIT" &&
    row.legKind !== "CASH" && row.legKind !== "FX" && row.reconciliationStatus !== "MATCHED_EXISTING" &&
    (!dateOk(row.tradeDate) || !cashAmount(row)));
  for (const bucket of Array.from(buckets.values())) {
    const manual = bucket.rows.filter(r => !r.contractNoteImportId);
    const contract = bucket.rows.filter(r => !!r.contractNoteImportId);
    const selected = contract.filter(row =>
      row.reconciliationStatus !== "MATCHED_EXISTING" && row.reconciliationStatus !== "CONFLICT" && row.reconciliationStatus !== "UNAVAILABLE");
    let status: CompleteHistoryReconciliation["status"] = manual.length && selected.length
      ? "MATCHED"
      : manual.length
        ? "MANUAL_ONLY"
        : "CONTRACT_ONLY";
    let matched = contract.filter(row => row.reconciliationStatus === "MATCHED_EXISTING").length;
    if (matched) status = "MATCHED";
    if (contract.some(row => row.reconciliationStatus === "CONFLICT")) {
      status = "DISCREPANCY";
      bucket.warnings.push("Persisted import reconciliation conflict; imported evidence was not counted.");
    }
    const events = [...manual, ...selected].sort((a, b) => a.tradeDate!.localeCompare(b.tradeDate!) || a.id.localeCompare(b.id));
    const reviewedOpening = reviewedSgOpeningForRows(events);
    let quantity = reviewedOpening?.quantity || 0, cost = reviewedOpening?.cost || 0, realized = 0, oversold = false;
    if (reviewedOpening && !reviewedOpening.purchaseDate) bucket.warnings.push("Purchase date is missing from the saved opening position. Opening units and cost are position evidence, not a dated purchase cash flow.");
    const flows: Array<{ date: string; amount: number; id: string }> = [];
    if (reviewedOpening?.purchaseDate) flows.push({
      date: reviewedOpening.purchaseDate, amount: -reviewedOpening.cost,
      id: `reviewed-opening:${reviewedOpening.sourceHoldingIds[0]}`,
    });
    const hasSplit = events.some(row => row.action === "SPLIT");
    const hasMerger = events.some(row => row.action.startsWith("MERGER_"));
    if (hasMerger) bucket.warnings.push("Merger shares are a non-cash transfer. Per-security XIRR and realized gains require the predecessor's complete cash-flow history and are unavailable here.");
    for (const row of events) {
      if (row.action.startsWith("MERGER_")) {
        if (row.action === "MERGER_IN") { quantity += Number(row.quantity); cost += Number(row.evidenceJson?.carriedCost || 0); }
        if (row.action === "MERGER_OUT") { quantity -= Number(row.quantity); cost = Math.max(0, cost - Number(row.evidenceJson?.merger?.originalCost || 0)); }
        if (row.action === "MERGER_CASH" && cashAmount(row)) flows.push({ date: row.tradeDate!, amount: cashAmount(row)!, id: row.id });
        continue;
      }
      if (row.action === "SPLIT") continue;
      if (["DIVIDEND", "INTEREST", "FEE"].includes(row.action)) {
        flows.push({ date: row.tradeDate!, amount: cashAmount(row)! * (row.action === "FEE" ? -1 : 1), id: row.id });
        continue;
      }
      const q = Math.abs(Number(row.quantity));
      const amount = cashAmount(row)!;
      if (!Number.isFinite(q) || q <= 0) { bucket.warnings.push(`Invalid quantity on ${row.id}; excluded.`); continue; }
      if (BUY_ACTIONS.has(row.action)) { quantity += q; cost += amount; flows.push({ date: row.tradeDate!, amount: -amount, id: row.id }); }
      else {
        if (q > quantity + Math.max(1e-6, Math.abs(quantity) * 1e-5)) {
          oversold = true;
          bucket.warnings.push(`SELL ${row.id} exceeds acquired ledger quantity; gains and XIRR are unavailable.`);
        }
        const average = quantity > 0 ? cost / quantity : 0;
        const basis = Math.min(q, quantity) * average;
        realized += amount - basis;
        // Keep the actual net quantity, even when chronology is invalid.
        // Clamping hid an earlier shortfall and misreported the ending balance.
        quantity -= q; cost = Math.max(0, cost - basis);
        flows.push({ date: row.tradeDate!, amount, id: row.id });
      }
    }
    const currentQuantity = bucket.holdings.reduce((sum, holding) => sum + (Number.isFinite(Number(holding.quantity)) ? Number(holding.quantity) : 0), 0);
    const currentPositionQuantity = bucket.holdings.length > 0 && bucket.holdings.every(h =>
      h.quantity != null && String(h.quantity).trim() !== "" &&
      Number.isFinite(Number(h.quantity)) && Number(h.quantity) >= 0) ? currentQuantity : null;
    const terminalValue = bucket.holdings.reduce((sum, holding) => sum + (Number(holding.quantity || 0) > 0 && Number.isFinite(Number(holding.currentValue)) ? Number(holding.currentValue) : 0), 0);
    let invalidValuation = false;
    let afterValuation = false;
    for (const holding of bucket.holdings) {
      if (!(Number(holding.quantity) > 0)) continue;
      const date = holding.terminalDate === undefined ? input.terminalDate : holding.terminalDate;
      if (!dateOk(date) || !(Number(holding.currentValue) > 0)) {
        invalidValuation = true;
        continue;
      }
      if (events.some(event => TRADE_ACTIONS.has(event.action) &&
        !["DIVIDEND", "INTEREST", "FEE"].includes(event.action) && event.tradeDate! > date)) afterValuation = true;
      flows.push({ date, amount: Number(holding.currentValue), id: `terminal:${bucket.key}:${holding.id}` });
    }
    if (afterValuation) bucket.warnings.push("A saved transaction date is after the dated ending valuation. Check the purchase/sale date; do not replace it with the entry date.");
    const reportFlows = aggregateFlows(flows);
    const quantityReconciliation = hasSplit
      ? (bucket.warnings.push("SPLIT history is unsupported; quantity reconciliation is unavailable."), { ledgerQuantity: quantity, currentQuantity, difference: currentQuantity - quantity, status: "UNAVAILABLE" as const })
      : { ledgerQuantity: quantity, currentQuantity, difference: quantity - currentQuantity, status:
        Math.abs(quantity - currentQuantity) <= Math.max(1e-6, Math.abs(currentQuantity) * 1e-5)
        || isImmaterialUnitDifference(quantity, currentQuantity, currentQuantity > 0
          ? bucket.holdings.reduce((sum, h) => sum + Number(h.currentValue || 0), 0) / currentQuantity : NaN, bucket.currency)
        ? "MATCHED" as const : "MISMATCH" as const };
    const purchaseValuesAvailable = bucket.holdings.length > 0 && bucket.holdings.every(holding => Number.isFinite(Number(holding.purchaseValue)));
    const purchaseValue = purchaseValuesAvailable ? bucket.holdings.reduce((sum, holding) => sum + Number(holding.purchaseValue), 0) : null;
    const securityKey = bucket.key.split("|").slice(2).join("|");
    const incompleteCheckpoint = input.snapshotQuantityChecks?.find((check) =>
      owner(check.entityId) === bucket.entityId &&
      check.securityKey === securityKey &&
      check.status !== "MATCHED");
    if (incompleteCheckpoint) {
      bucket.warnings.push(
        `Statement quantity bridge ${incompleteCheckpoint.fromDate} to ${incompleteCheckpoint.toDate} is ${incompleteCheckpoint.status.toLowerCase()}; gains and XIRR are unavailable.`,
      );
    }
    const performanceUnavailable = hasMerger || oversold || quantityReconciliation.status !== "MATCHED" || !!incompleteCheckpoint || invalidValuation || afterValuation || status === "DISCREPANCY" || bucket.holdings.some(h => !!h.workingHistoryIssue)
      || bucket.rows.some(row => row.positionLinkBlocked && !row.positionLinkHistorical);
    const xirr = performanceUnavailable || (reviewedOpening && !reviewedOpening.purchaseDate) ? null
      : calculateXIRR(reportFlows.map(f => ({ date: new Date(`${f.date}T00:00:00Z`), amount: f.amount })));
    securities.push({
      corporateActionHoldingIds: [...new Set([...bucket.holdings.map(h => h.id), ...bucket.rows.map(r => r.appliedHoldingId).filter((id): id is string => !!id)])],
      positionCost: purchaseValue,
      ...(input.includeWorkingHistory ? { workingHistory: {
        portfolioId: bucket.holdings[0]?.portfolioId || bucket.rows[0]?.portfolioId || null,
        isin: bucket.holdings[0]?.isin || bucket.rows.find(r => r.isin)?.isin || null,
        ticker: bucket.holdings[0]?.ticker || bucket.rows.find(r => r.ticker)?.ticker || null,
        currentPositionQuantity,
        performanceIssues: [
          ...(incompleteCheckpoint ? ["Statement quantity bridge is not reconciled."] : []),
        ],
        performanceEvidenceIssues: invalidPerformanceRows.filter(row =>
            owner(row.entityId) === bucket.entityId && currencyOf(row.currency) === bucket.currency &&
            ((!!row.appliedHoldingId && bucket.holdings.some(h => h.id === row.appliedHoldingId)) ||
              (canonicalIdentity(row) === securityKey && row.portfolioId === (bucket.holdings[0]?.portfolioId || bucket.rows[0]?.portfolioId))))
          .map(row => ({ date: dateOk(row.tradeDate) ? row.tradeDate! : null,
            reason: "An associated transaction has a missing or invalid cash amount/date; excluded evidence cannot establish complete performance." })),
        issues: [
          ...(bucket.holdings.length > 0 && currentPositionQuantity === null
            ? ["The effective current share quantity is invalid or missing."] : []),
          ...bucket.holdings.flatMap(h => h.workingHistoryIssue ? [h.workingHistoryIssue] : []),
          ...bucket.rows.filter(r => r.positionLinkBlocked && !r.positionLinkHistorical)
            .map(r => r.positionLinkReason || "Unresolved historical position association."),
          ...(status === "DISCREPANCY" ? ["Conflicting broker evidence has not been resolved."] : []),
        ],
        events: events.map(r => ({ id: r.id, action: r.action, date: r.tradeDate!,
          quantity: Number(r.quantity || 0), amount: cashAmount(r) || 0 })),
      } } : {}),
      entityId: bucket.entityId, entityName: input.entityNames?.[bucket.entityId || ""] || bucket.holdings[0]?.entityName || bucket.rows[0]?.entityName || bucket.entityId || "Unassigned",
      securityKey, name: bucket.name, currency: bucket.currency,
      historyBasis: events.length && events.every(row => row.id.startsWith("saved-purchase:")) ? "SAVED_PURCHASE" : "TRANSACTIONS",
      ...(events.find(row => ["USER_CONFIRMED_CLOSED_PURCHASE", "USER_APPROVED_ESTIMATED_CLOSED_PURCHASE"].includes(row.evidenceJson?.kind)) ? {
        historyEvidenceNote: events.find(row => ["USER_CONFIRMED_CLOSED_PURCHASE", "USER_APPROVED_ESTIMATED_CLOSED_PURCHASE"].includes(row.evidenceJson?.kind))!.evidenceJson.note,
      } : {}),
      ...(events.some(row => row.evidenceJson?.kind === "USER_APPROVED_ESTIMATED_CLOSED_PURCHASE") ? { historyEstimated: true } : {}),
      ...stockCurrentCycle(events, reportFlows, currentQuantity, performanceUnavailable),
      ...(reviewedOpening ? {
        openingPositionEvidence: reviewedOpening,
        historyEvidenceNote: `User-approved opening: ${reviewedOpening.quantity.toLocaleString("en-IN")} shares costing ${reviewedOpening.cost.toLocaleString("en-IN", { style: "currency", currency: "INR" })}, fully sold. ${reviewedOpening.purchaseDate
          ? `XIRR uses the user-confirmed purchase date ${reviewedOpening.purchaseDate} and ${reviewedOpening.purchaseCashBasis === "REPORTED_UNIT_PRICE"
            ? "shares × reported purchase price; separate purchase charges were not supplied"
            : "saved opening cost"}; original statement records are unchanged.`
          : "XIRR unavailable: purchase date is missing; no purchase cash flow was invented."}`,
      } : {}),
      xirrPct: xirr == null ? null : xirr * 100, realizedGain: performanceUnavailable ? null : realized,
      unrealizedGain: performanceUnavailable ? null : purchaseValue != null ? terminalValue - purchaseValue : terminalValue - cost, terminalValue,
      flowCount: reportFlows.length, flows: reportFlows,
      quantityReconciliation,
      reconciliation: { manualRows: manual.length, contractRows: contract.length, matchedContractRows: matched, excludedRows: excluded.get("global") || 0, status, warnings: bucket.warnings },
    });
  }
  attributeDemergerReturns(securities, input.ledgerRows.filter(r => !r.reversalOfTransactionId && !superseded.has(r.id)));
  const currencyNames = Array.from(new Set(securities.map(s => s.currency))).sort();
  return { currencies: currencyNames.map(currency => {
    const rows = securities.filter(s => s.currency === currency);
    const entities = Array.from(new Set(rows.map(r => r.entityId))).map(entityId => summarizeDirectEquityHistory(rows.filter(r => r.entityId === entityId), entityId, input.entityNames?.[entityId || ""] || rows.find(r => r.entityId === entityId)!.entityName));
    const all = summarizeDirectEquityHistory(rows, null, "Consolidated");
    return { currency, securities: rows, entities, consolidated: { ...all, entityId: undefined, entityName: undefined } };
  }) };
}

export function summarizeDirectEquityHistory(rows: CompleteHistorySecurity[], entityId: string | null, entityName: string): CompleteHistoryEntity {
  // Coverage changes only the combined return, never a position's history or
  // financial totals. Exclude the whole unavailable group, including its mark.
  const included = rows.filter(r => (r.xirrPct != null && Number.isFinite(r.xirrPct))
    || r.demergerFlowsVerified || r.demergerPortfolioFlowsVerified);
  const events = included.flatMap(r => r.flows.flatMap(f => f.sourceTransactionIds.map(id => ({ date: f.date, amount: f.amount / f.sourceTransactionIds.length, id }))));
  const flows = aggregateFlows(events);
  const rate = calculateXIRR(flows.map(f => ({ date: new Date(`${f.date}T00:00:00Z`), amount: f.amount })));
  const ledgerQuantity = rows.reduce((n, r) => n + r.quantityReconciliation.ledgerQuantity, 0);
  const currentQuantity = rows.reduce((n, r) => n + r.quantityReconciliation.currentQuantity, 0);
  const quantityStatus = rows.some(r => r.quantityReconciliation.status === "UNAVAILABLE") ? "UNAVAILABLE" as const
    : rows.some(r => r.quantityReconciliation.status === "MISMATCH") ? "MISMATCH" as const : "MATCHED" as const;
  return {
    entityId, entityName, currency: rows[0]?.currency || "INR", xirrPct: rate == null ? null : rate * 100,
    xirrCoverage: {
      includedPositionCount: included.length,
      excludedPositionCount: rows.length - included.length,
      totalPositionCount: rows.length,
    },
    ...(rows.some(r => r.historyEstimated) ? { historyEstimated: true } : {}),
    realizedGain: rows.some(r => r.realizedGain == null) ? null : rows.reduce((n, r) => n + r.realizedGain!, 0),
    unrealizedGain: rows.some(r => r.unrealizedGain == null) ? null : rows.reduce((n, r) => n + r.unrealizedGain!, 0),
    terminalValue: rows.reduce((n, r) => n + r.terminalValue, 0), flowCount: flows.length, flows,
    quantityReconciliation: { ledgerQuantity, currentQuantity, difference: ledgerQuantity - currentQuantity, status: quantityStatus },
    reconciliation: {
      manualRows: rows.reduce((n, r) => n + r.reconciliation.manualRows, 0),
      contractRows: rows.reduce((n, r) => n + r.reconciliation.contractRows, 0),
      matchedContractRows: rows.reduce((n, r) => n + r.reconciliation.matchedContractRows, 0),
      excludedRows: rows.reduce((n, r) => n + r.reconciliation.excludedRows, 0),
      status: rows.some(r => r.reconciliation.status === "DISCREPANCY") ? "DISCREPANCY"
        : rows.some(r => r.reconciliation.status === "MATCHED") ? "MATCHED"
        : rows.every(r => r.reconciliation.status === "MANUAL_ONLY") ? "MANUAL_ONLY" : "CONTRACT_ONLY",
      warnings: [
        ...rows.flatMap(r => r.reconciliation.warnings),
        ...(rows.some(r => r.historyEstimated) ? ["Includes user-approved assumed acquisition history. Gain and XIRR are estimates, not verified returns; original purchase and complete dividend/fee history are unavailable."] : []),
      ],
    },
    securities: rows,
  };
}