import type { XirrCashFlow } from "@shared/xirr";
import { brokerFillSourceKey } from "./broker-fill-source-key";
import { isImmaterialUnitDifference } from "@shared/financial-materiality";

type HoldingIdentity = {
  id: string;
  companyName?: string | null;
  ticker?: string | null;
  isin?: string | null;
  entityId?: string | null;
  quantity?: number | null;
  currency?: string | null;
  currentValue?: number | null;
  marketPrice?: number | null;
};

type LedgerTrade = {
  id?: string;
  tenantId?: string | null;
  appliedHoldingId?: string | null;
  positionLinkBlocked?: boolean;
  reconciliationLockExcluded?: boolean;
  positionLinkHistorical?: boolean;
  positionHistoryKey?: string;
  positionLinkReason?: string;
  portfolioId?: string | null;
  entityId?: string | null;
  name?: string | null;
  ticker?: string | null;
  isin?: string | null;
  action?: string | null;
  quantity?: number | null;
  price?: number | null;
  amount?: number | null;
  signedCashAmount?: number | null;
  currency?: string | null;
  linkedEventId?: string | null;
  legKind?: string | null;
  tradeDate?: string | null;
  valueDate?: string | null;
  entryMode?: string | null;
  sourceFileHash?: string | null;
  parserVersion?: string | null;
  evidenceJson?: { settlementStatus?: string } | null;
  sourceReference?: string | null;
  accountId?: string | null;
  nativeDebit?: number | null;
  nativeCredit?: number | null;
  brokerTradeId?: string | null;
  brokerOrderId?: string | null;
  reversalOfTransactionId?: string | null;
  correctionOfTransactionId?: string | null;
};

type CurrencyUnitRow = Pick<LedgerTrade,
  "action" | "quantity" | "price" | "currency" | "tradeDate" | "appliedHoldingId"
>;

const normalize = (value?: string | null) =>
  (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function holdingCashFlowIdentityKey(holding: HoldingIdentity): string {
  const owner = holding.entityId || "unassigned";
  if (holding.isin) return `${owner}:isin:${normalize(holding.isin)}`;
  if (holding.ticker) return `${owner}:ticker:${normalize(holding.ticker)}`;
  return `${owner}:name:${normalize(holding.companyName)}`;
}

export function tradeCashFlowIdentityKey(trade: LedgerTrade): string {
  const owner = trade.entityId || "unassigned";
  if (trade.isin) return `${owner}:isin:${normalize(trade.isin)}`;
  if (trade.ticker) return `${owner}:ticker:${normalize(trade.ticker)}`;
  return `${owner}:name:${normalize(trade.name)}`;
}

function matchesHolding(
  trade: LedgerTrade,
  holding: HoldingIdentity,
  portfolioId: string,
  allowIdentityMatch: boolean,
): boolean {
  if (trade.positionLinkBlocked) return false;
  if (trade.portfolioId !== portfolioId) return false;
  if ((holding.entityId || null) !== (trade.entityId || null)) return false;
  if (trade.appliedHoldingId === holding.id) return true;
  if (!allowIdentityMatch) return false;
  if (holding.isin && trade.isin) return normalize(holding.isin) === normalize(trade.isin);
  if (holding.ticker && trade.ticker) return normalize(holding.ticker) === normalize(trade.ticker);
  return normalize(holding.companyName) === normalize(trade.name);
}

function strongSourceKey(trade: LedgerTrade): string | null {
  return brokerFillSourceKey(trade);
}

export function preferNativeCurrencyUnitRows<T extends CurrencyUnitRow>(
  rows: T[],
  preferredCurrency?: string | null,
): T[] {
  const preferred = String(preferredCurrency || "").toUpperCase();
  if (!preferred) return rows;
  return rows.filter((trade) => {
    const isUnitTrade = ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION"].includes(trade.action || "")
      && Number(trade.quantity) > 0;
    if (!isUnitTrade || String(trade.currency || "").toUpperCase() === preferred) return true;
    return !rows.some(candidate =>
      candidate !== trade
      && candidate.appliedHoldingId === trade.appliedHoldingId
      && candidate.action === trade.action
      && candidate.tradeDate === trade.tradeDate
      && Number(candidate.quantity) === Number(trade.quantity)
      && Math.abs(Number(candidate.price) - Number(trade.price)) <= 0.01
      && String(candidate.currency || "").toUpperCase() === preferred);
  });
}

function dayDistance(left?: string | null, right?: string | null): number {
  if (!validIsoDate(left) || !validIsoDate(right)) return Number.POSITIVE_INFINITY;
  return Math.abs(
    new Date(`${left}T00:00:00.000Z`).getTime()
      - new Date(`${right}T00:00:00.000Z`).getTime(),
  ) / 86_400_000;
}

function matchesUnlinkedCashCompanion(security: LedgerTrade, cash: LedgerTrade): boolean {
  if (
    cash === security
    || !security.appliedHoldingId
    || cash.appliedHoldingId !== security.appliedHoldingId
    || cash.action !== security.action
    || (cash.currency || "") !== (security.currency || "")
    || Number(security.quantity) <= 0
    || Number(cash.quantity) !== 0
    || cash.signedCashAmount == null
    || !Number.isFinite(Number(cash.signedCashAmount))
    || Number(cash.signedCashAmount) === 0
    || dayDistance(security.tradeDate, cash.tradeDate) > 1
  ) {
    return false;
  }
  const gross = security.amount != null
    ? Math.abs(Number(security.amount))
    : Math.abs(Number(security.quantity) * Number(security.price));
  const net = Math.abs(Number(cash.signedCashAmount));
  return Number.isFinite(gross)
    && gross > 0
    && Math.abs(gross - net) <= Math.max(1, gross * 0.02);
}

type HoldingLedgerOptions = {
  holding: HoldingIdentity;
  portfolioId: string;
  transactions: LedgerTrade[];
  allowIdentityMatch: boolean;
  /** Only for a separately verified saved opening balance; never relax ordinary ledger reconciliation. */
  quantityTolerance?: number;
  /** Authoritative dated terminal value per unit, never purchase cost or an inferred trade. */
  terminalUnitValue?: number | null;
  // Coupon instruments often store face/notional quantity rather than
  // equity-like units. Their linked settlement leg is the authoritative cash
  // movement even when the security row's display quantity/price is corrected.
  preferLinkedSettlementCash?: boolean;
};

export type HoldingLedgerDiagnostic = {
  status: "ok" | "unavailable";
  reasonCode: string | null;
  storedRowCount?: number;
  currentRowCount?: number;
  candidateCount: number;
  selectedRowCount: number;
  selectedRowTotal?: number;
  selectedRowsTruncated?: boolean;
  projectedQuantity: number;
  purchasedQuantity: number;
  soldQuantity: number;
  terminalQuantity?: number;
  failingRow?: {
    id?: string;
    action?: string | null;
    quantity?: number | null;
    price?: number | null;
    amount?: number | null;
    signedCashAmount?: number | null;
    currency?: string | null;
    tradeDate?: string | null;
    valueDate?: string | null;
    legKind?: string | null;
  };
  selectedRows: Array<{
    id?: string;
    action?: string | null;
    quantity?: number | null;
    price?: number | null;
    amount?: number | null;
    signedCashAmount?: number | null;
    currency?: string | null;
    tradeDate?: string | null;
    valueDate?: string | null;
    legKind?: string | null;
  }>;
};

type HoldingLedgerDiagnosticSink = (diagnostic: HoldingLedgerDiagnostic) => void;

export function selectCurrentLedgerVersions<T extends Pick<
  LedgerTrade,
  "id" | "reversalOfTransactionId" | "correctionOfTransactionId"
  | "tenantId" | "portfolioId" | "appliedHoldingId" | "entityId" | "currency"
  | "sourceFileHash" | "linkedEventId" | "legKind" | "quantity" | "action"
  | "reconciliationLockExcluded"
>>(transactions: T[]): T[] {
  transactions = transactions.filter(trade => !trade.reconciliationLockExcluded);
  const byId = new Map(transactions
    .filter((trade) => !!trade.id)
    .map((trade) => [trade.id!, trade]));
  const supersededIds = new Set(
    transactions.flatMap((trade) => [
      trade.reversalOfTransactionId,
      trade.correctionOfTransactionId,
    ]).filter((id): id is string => !!id),
  );
  const active = transactions.filter((trade) =>
    !trade.reversalOfTransactionId
    && (!trade.id || !supersededIds.has(trade.id)));

  // An explicitly reversed security event also retires its settlement
  // evidence when there is no surviving security leg for that exact event.
  // Do this before callers discard reversal rows, not by guessing from a
  // replacement trade's amount/date (which the user may have corrected).
  const reversedIds = new Set(transactions
    .map(trade => trade.reversalOfTransactionId).filter(Boolean));
  // Manual corrections retain the imported linked event but may not copy its
  // file hash. Follow only the exact correction chain so its cash companion
  // remains attached; another statement with the same event ID stays distinct.
  const sourceHash = (trade: T): string | null => {
    if (trade.sourceFileHash) return trade.sourceFileHash;
    const visited = new Set<string>();
    let cursor = trade;
    while (cursor.correctionOfTransactionId && !visited.has(cursor.correctionOfTransactionId)) {
      visited.add(cursor.correctionOfTransactionId);
      const predecessor = byId.get(cursor.correctionOfTransactionId);
      if (!predecessor || predecessor.tenantId !== trade.tenantId
        || predecessor.portfolioId !== trade.portfolioId
        || predecessor.appliedHoldingId !== trade.appliedHoldingId
        || predecessor.entityId !== trade.entityId
        || predecessor.currency !== trade.currency
        || predecessor.linkedEventId !== trade.linkedEventId
        || predecessor.legKind !== trade.legKind) break;
      if (predecessor.sourceFileHash) return predecessor.sourceFileHash;
      cursor = predecessor;
    }
    return null;
  };
  const eventKey = (trade: T): string | null =>
    trade.linkedEventId && trade.appliedHoldingId && trade.portfolioId
      ? JSON.stringify([
          trade.tenantId || null, trade.portfolioId, trade.appliedHoldingId,
          trade.entityId || null, trade.linkedEventId,
          (trade.currency || "").toUpperCase(), sourceHash(trade),
        ])
      : null;
  const retiredEvents = new Set(transactions
    .filter(trade => trade.id && reversedIds.has(trade.id) && trade.legKind === "SECURITY")
    .map(eventKey).filter((key): key is string => key != null));
  const survivingEvents = new Set(active
    .filter(trade => trade.legKind === "SECURITY")
    .map(eventKey).filter((key): key is string => key != null));
  return active.filter(trade => {
    const key = eventKey(trade);
    const settlement = trade.legKind === "CASH"
      && Number(trade.quantity) === 0
      && ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION"].includes(trade.action || "");
    return !settlement || !key || !retiredEvents.has(key) || survivingEvents.has(key);
  });
}

export function selectHoldingLedgerRows(opts: HoldingLedgerOptions): {
  candidates: LedgerTrade[];
  rows: LedgerTrade[];
} {
  const versioned = selectCurrentLedgerVersions(opts.transactions);
  // The later, explicitly settled copy of the same printed cash reference
  // supersedes pending evidence for returns. Never match by date or amount
  // alone, and never treat the earlier pending row as an additional receipt.
  const activeTransactions = versioned.filter(row =>
    row.evidenceJson?.settlementStatus !== "PENDING" || !versioned.some(later =>
      later !== row &&
      later.evidenceJson?.settlementStatus === "SETTLED" &&
      !!row.sourceReference && later.sourceReference === row.sourceReference &&
      row.accountId === later.accountId &&
      row.currency === later.currency &&
      row.legKind === "CASH" && later.legKind === "CASH" &&
      (row.nativeCredit != null ? Math.abs(row.nativeCredit) :
        row.nativeDebit != null ? -Math.abs(row.nativeDebit) : row.signedCashAmount) != null &&
      later.signedCashAmount === (row.nativeCredit != null ? Math.abs(row.nativeCredit) :
        row.nativeDebit != null ? -Math.abs(row.nativeDebit) : row.signedCashAmount) &&
      !!row.tradeDate && !!later.tradeDate && later.tradeDate >= row.tradeDate));
  // Merger legs are non-cash security transfers. Do not fall back to treating
  // the received shares' carried cost as a new dated purchase.
  const candidates = activeTransactions
    .filter((trade) => [
      "BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT",
      "DIVIDEND", "INTEREST", "FEE", "SPLIT", "DELIVERY_IN", "MERGER_IN", "MERGER_OUT", "MERGER_CASH",
    ].includes(trade.action || ""))
    .filter((trade) => matchesHolding(trade, opts.holding, opts.portfolioId, opts.allowIdentityMatch))
    .sort((a, b) => {
      if (a.entryMode === b.entryMode) return 0;
      return a.entryMode === "APPLIED" ? -1 : 1;
    });

  const currencyNormalizedCandidates = preferNativeCurrencyUnitRows(
    candidates,
    opts.holding.currency,
  );
  const seenSources = new Set<string>();
  const rows = currencyNormalizedCandidates.filter((trade) => {
    // Some DBS imports retain a separate zero-unit cash evidence row beside
    // the matching security trade without a linkedEventId. It contributes
    // cash evidence to that trade, but must never enter unit reconciliation.
    const isUnlinkedCashCompanion = Number(trade.quantity) === 0
      && trade.signedCashAmount != null
      && Number.isFinite(Number(trade.signedCashAmount))
      && Number(trade.signedCashAmount) !== 0
      && !!trade.appliedHoldingId
      && currencyNormalizedCandidates.some(candidate =>
        matchesUnlinkedCashCompanion(candidate, trade));
    if (isUnlinkedCashCompanion) return false;

    // DBS can print one economic event in both security and cash tables. The
    // linked event is authoritative; currency remains in the key so FX legs
    // in different currencies are never collapsed together.
    if (trade.legKind === "CASH" && trade.linkedEventId &&
      candidates.some(candidate => candidate.legKind === "SECURITY" &&
        candidate.linkedEventId === trade.linkedEventId &&
        (
          (candidate.currency || "") === (trade.currency || "") ||
          !/^dbs-/i.test(candidate.parserVersion || "")
        ))) {
      return false;
    }
    const sourceKey = trade.linkedEventId
      ? `linked:${normalize(trade.sourceFileHash)}:${trade.linkedEventId}:${trade.currency || ""}`
      : strongSourceKey(trade);
    const correctedDistributionKey = !sourceKey
      && !!trade.appliedHoldingId
      && !!trade.correctionOfTransactionId
      && ["DIVIDEND", "INTEREST", "FEE"].includes(trade.action || "")
      ? [
          "corrected-distribution", trade.appliedHoldingId, trade.action,
          trade.tradeDate, trade.currency, Number(trade.amount),
          Number(trade.signedCashAmount),
        ].join(":")
      : null;
    const deduplicationKey = sourceKey || correctedDistributionKey;
    if (!deduplicationKey) return true;
    if (seenSources.has(deduplicationKey)) return false;
    seenSources.add(deduplicationKey);
    return true;
  });
  return { candidates, rows };
}

function validIsoDate(value?: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  const [year, month, day] = value.split("-").map(Number);
  return Number.isFinite(date.getTime())
    && date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function deriveHoldingLedgerPurchaseDate(opts: HoldingLedgerOptions): string | null {
  const dates = selectHoldingLedgerRows(opts).rows
    .filter((row) => row.action === "BUY" || row.action === "SUBSCRIPTION")
    .map((row) => row.tradeDate)
    .filter(validIsoDate)
    .sort();
  return dates[0] || null;
}

export type HoldingLedgerProjection = {
  netQuantity: number;
  purchasedQuantity: number;
  soldQuantity: number;
  cashFlows: XirrCashFlow[];
};

export function projectHoldingLedger(
  opts: HoldingLedgerOptions,
  onDiagnostic?: HoldingLedgerDiagnosticSink,
): HoldingLedgerProjection | null {
  const { candidates, rows } = selectHoldingLedgerRows(opts);

  let netQuantity = 0;
  let purchasedQuantity = 0;
  let soldQuantity = 0;
  const cashFlows: XirrCashFlow[] = [];
  // API diagnostics are inspectable evidence, not bounded log payloads.
  // Logging callers may bound their own serialization separately.
  const selectedRows = rows.map((row) => ({
    id: row.id,
    action: row.action,
    quantity: row.quantity,
    price: row.price,
    amount: row.amount,
    signedCashAmount: row.signedCashAmount,
    currency: row.currency,
    tradeDate: row.tradeDate,
    valueDate: row.valueDate,
    legKind: row.legKind,
  }));
  const fail = (reasonCode: string, row?: LedgerTrade): null => {
    onDiagnostic?.({
      status: "unavailable",
      reasonCode,
      candidateCount: candidates.length,
      selectedRowCount: rows.length,
      selectedRowTotal: rows.length,
      selectedRowsTruncated: false,
      projectedQuantity: netQuantity,
      purchasedQuantity,
      soldQuantity,
      failingRow: row ? {
        id: row.id,
        action: row.action,
        quantity: row.quantity,
        price: row.price,
        amount: row.amount,
        signedCashAmount: row.signedCashAmount,
        currency: row.currency,
        tradeDate: row.tradeDate,
        valueDate: row.valueDate,
        legKind: row.legKind,
      } : undefined,
      selectedRows,
    });
    return null;
  };
  for (const row of rows) {
    if (row.action === "DELIVERY_IN") return fail("cashless_delivery_history_required", row);
    if (row.action?.startsWith("MERGER_")) return fail("merger_predecessor_history_required", row);
    const quantity = Number(row.quantity);
    if (!validIsoDate(row.tradeDate)) return fail("invalid_trade_date", row);
    const tradeDate = new Date(`${row.tradeDate}T00:00:00.000Z`);
    if (row.action === "SPLIT") {
      if (!Number.isFinite(quantity) || quantity === 0) return fail("invalid_split_quantity", row);
      netQuantity += quantity;
      purchasedQuantity += quantity;
      continue;
    }
    const linkedCashLeg = row.linkedEventId
      && row.legKind === "SECURITY"
      && (opts.preferLinkedSettlementCash || /^dbs-/i.test(row.parserVersion || ""))
      ? candidates.find(candidate =>
        candidate.legKind === "CASH" &&
        candidate.linkedEventId === row.linkedEventId &&
        (candidate.currency || "") === (row.currency || ""))
      : null;
    const unlinkedCashLeg = !linkedCashLeg && row.appliedHoldingId && Number(row.quantity) > 0
      ? candidates.find(candidate =>
          matchesUnlinkedCashCompanion(row, candidate))
      : null;
    const cashEvidence = linkedCashLeg || unlinkedCashLeg || row;
    // Neither an unpriced security leg nor a post-closing pending cash leg
    // establishes a monetary return, even if a unit price is printed.
    if (cashEvidence.evidenceJson?.settlementStatus === "PENDING" ||
        (row.evidenceJson?.settlementStatus === "UNPRICED" && cashEvidence === row)) {
      return fail("settlement_amount_unavailable", row);
    }
    const signedAmount = cashEvidence.signedCashAmount == null
      ? null
      : Math.abs(Number(cashEvidence.signedCashAmount));
    const recordedAmount = cashEvidence.amount == null
      ? null
      : Math.abs(Number(cashEvidence.amount));
    const derivedAmount = quantity * Number(row.price);
    const rawAmount = signedAmount != null && signedAmount > 0
      ? signedAmount
      : recordedAmount != null && recordedAmount > 0
        ? recordedAmount
        : derivedAmount;
    if (
      !Number.isFinite(rawAmount) ||
      rawAmount <= 0
    ) {
      return fail("invalid_cash_amount", row);
    }
    // A correction can change an imported security event into a different
    // economic action while retaining the old row's settlement metadata.
    // The corrected security trade date is authoritative. Only a separate
    // cash companion contributes its settlement/value date.
    const cashDate = cashEvidence === row
      ? row.tradeDate || row.valueDate
      : cashEvidence.valueDate || cashEvidence.tradeDate || row.tradeDate || row.valueDate;
    if (!validIsoDate(cashDate)) return fail("invalid_cash_date", row);
    const date = new Date(`${cashDate}T00:00:00.000Z`);
    if (row.action === "DIVIDEND" || row.action === "INTEREST") {
      cashFlows.push({ date, amount: Math.abs(rawAmount), currency: String(cashEvidence.currency || row.currency || "").toUpperCase() });
      continue;
    }
    if (row.action === "FEE") {
      cashFlows.push({ date, amount: -Math.abs(rawAmount), currency: String(cashEvidence.currency || row.currency || "").toUpperCase() });
      continue;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) return fail("invalid_unit_quantity", row);
    const isBuy = row.action === "BUY" || row.action === "SUBSCRIPTION" || row.action === "SWITCH_IN";
    netQuantity += isBuy ? quantity : -quantity;
    if (isBuy) purchasedQuantity += quantity;
    else soldQuantity += quantity;
    cashFlows.push({
      date, amount: isBuy ? -Math.abs(rawAmount) : Math.abs(rawAmount),
      currency: String(cashEvidence.currency || row.currency || "").toUpperCase(),
    });
  }

  if (cashFlows.length === 0 || !cashFlows.some((flow) => flow.amount < 0)) {
    return fail(cashFlows.length === 0 ? "no_cash_flows" : "purchase_cash_flow_missing");
  }
  onDiagnostic?.({
    status: "ok",
    reasonCode: null,
    candidateCount: candidates.length,
    selectedRowCount: rows.length,
    selectedRowTotal: rows.length,
    selectedRowsTruncated: false,
    projectedQuantity: netQuantity,
    purchasedQuantity,
    soldQuantity,
    selectedRows,
  });
  return { netQuantity, purchasedQuantity, soldQuantity, cashFlows };
}

export function buildHoldingLedgerCashFlows(
  opts: HoldingLedgerOptions,
  onDiagnostic?: HoldingLedgerDiagnosticSink,
): XirrCashFlow[] | null {
  let projectionDiagnostic: HoldingLedgerDiagnostic | null = null;
  const projection = projectHoldingLedger(opts, (diagnostic) => {
    projectionDiagnostic = diagnostic;
    if (diagnostic.status === "unavailable") onDiagnostic?.(diagnostic);
  });
  if (!projection) return null;
  const currentQuantity = Number(opts.holding.quantity || 0);
  const tolerance = Math.max(1e-6, Math.abs(currentQuantity) * 1e-5, opts.quantityTolerance || 0);
  const unitValue = opts.terminalUnitValue ??
    (currentQuantity > 0 && typeof opts.holding.currentValue === "number" && Number.isFinite(opts.holding.currentValue)
      ? opts.holding.currentValue / currentQuantity : opts.holding.marketPrice);
  if (Math.abs(projection.netQuantity - currentQuantity) > tolerance &&
    !isImmaterialUnitDifference(projection.netQuantity, currentQuantity, unitValue, opts.holding.currency)) {
    onDiagnostic?.({
      ...(projectionDiagnostic || {
        candidateCount: 0,
        selectedRowCount: 0,
        projectedQuantity: projection.netQuantity,
        purchasedQuantity: projection.purchasedQuantity,
        soldQuantity: projection.soldQuantity,
        selectedRows: [],
      }),
      status: "unavailable",
      reasonCode: "terminal_quantity_mismatch",
      projectedQuantity: projection.netQuantity,
      purchasedQuantity: projection.purchasedQuantity,
      soldQuantity: projection.soldQuantity,
      terminalQuantity: currentQuantity,
    });
    return null;
  }
  onDiagnostic?.({
    ...(projectionDiagnostic || {
      candidateCount: 0,
      selectedRowCount: 0,
      projectedQuantity: projection.netQuantity,
      purchasedQuantity: projection.purchasedQuantity,
      soldQuantity: projection.soldQuantity,
      selectedRows: [],
    }),
    status: "ok",
    reasonCode: null,
    terminalQuantity: currentQuantity,
  });
  return projection.cashFlows;
}