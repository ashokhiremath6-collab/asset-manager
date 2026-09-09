import type { XirrCashFlow } from "@shared/xirr";

type HoldingIdentity = {
  id: string;
  companyName?: string | null;
  ticker?: string | null;
  isin?: string | null;
  entityId?: string | null;
  quantity?: number | null;
  currency?: string | null;
};

type LedgerTrade = {
  id?: string;
  appliedHoldingId?: string | null;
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
  brokerTradeId?: string | null;
  brokerOrderId?: string | null;
  reversalOfTransactionId?: string | null;
  correctionOfTransactionId?: string | null;
};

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
  if (trade.portfolioId !== portfolioId) return false;
  if ((holding.entityId || null) !== (trade.entityId || null)) return false;
  if (trade.appliedHoldingId === holding.id) return true;
  if (!allowIdentityMatch) return false;
  if (holding.isin && trade.isin) return normalize(holding.isin) === normalize(trade.isin);
  if (holding.ticker && trade.ticker) return normalize(holding.ticker) === normalize(trade.ticker);
  return normalize(holding.companyName) === normalize(trade.name);
}

function strongSourceKey(trade: LedgerTrade): string | null {
  const source = normalize(trade.sourceFileHash);
  const fill = normalize(trade.brokerTradeId);
  if (source && fill) return `file-fill:${source}:${fill}`;
  const order = normalize(trade.brokerOrderId);
  if (source && order && trade.tradeDate && trade.action && trade.quantity != null && trade.price != null) {
    return `file-order:${source}:${order}:${trade.tradeDate}:${trade.action}:${trade.quantity}:${trade.price}`;
  }
  return null;
}

type HoldingLedgerOptions = {
  holding: HoldingIdentity;
  portfolioId: string;
  transactions: LedgerTrade[];
  allowIdentityMatch: boolean;
};

function selectHoldingLedgerRows(opts: HoldingLedgerOptions): {
  candidates: LedgerTrade[];
  rows: LedgerTrade[];
} {
  const supersededIds = new Set(
    opts.transactions.flatMap((trade) => [
      trade.reversalOfTransactionId,
      trade.correctionOfTransactionId,
    ]).filter((id): id is string => !!id),
  );
  const activeTransactions = opts.transactions.filter((trade) =>
    !trade.reversalOfTransactionId &&
    (!trade.id || !supersededIds.has(trade.id)));
  const candidates = activeTransactions
    .filter((trade) => [
      "BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT",
    ].includes(trade.action || ""))
    .filter((trade) => matchesHolding(trade, opts.holding, opts.portfolioId, opts.allowIdentityMatch))
    .sort((a, b) => {
      if (a.entryMode === b.entryMode) return 0;
      return a.entryMode === "APPLIED" ? -1 : 1;
    });

  const seenSources = new Set<string>();
  const rows = candidates.filter((trade) => {
    const preferredCurrency = String(opts.holding.currency || "").toUpperCase();
    const isUnitTrade = ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION"].includes(trade.action || "")
      && Number(trade.quantity) > 0;
    if (
      preferredCurrency
      && isUnitTrade
      && String(trade.currency || "").toUpperCase() !== preferredCurrency
      && !!trade.appliedHoldingId
      && candidates.some(candidate =>
        candidate !== trade
        && candidate.appliedHoldingId === trade.appliedHoldingId
        && candidate.action === trade.action
        && candidate.tradeDate === trade.tradeDate
        && Number(candidate.quantity) === Number(trade.quantity)
        && Math.abs(Number(candidate.price) - Number(trade.price)) <= 0.01
        && String(candidate.currency || "").toUpperCase() === preferredCurrency)
    ) {
      return false;
    }

    // Some DBS imports retain a separate zero-unit cash evidence row beside
    // the matching security trade without a linkedEventId. It contributes
    // cash evidence to that trade, but must never enter unit reconciliation.
    const isUnlinkedCashCompanion = Number(trade.quantity) === 0
      && trade.signedCashAmount != null
      && Number.isFinite(Number(trade.signedCashAmount))
      && Number(trade.signedCashAmount) !== 0
      && !!trade.appliedHoldingId
      && candidates.some(candidate =>
        candidate !== trade
        && candidate.appliedHoldingId === trade.appliedHoldingId
        && candidate.action === trade.action
        && candidate.tradeDate === trade.tradeDate
        && (candidate.currency || "") === (trade.currency || "")
        && Number(candidate.quantity) > 0);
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

export function buildHoldingLedgerCashFlows(opts: HoldingLedgerOptions): XirrCashFlow[] | null {
  const { candidates, rows } = selectHoldingLedgerRows(opts);

  let netQuantity = 0;
  const cashFlows: XirrCashFlow[] = [];
  for (const row of rows) {
    const quantity = Number(row.quantity);
    if (!validIsoDate(row.tradeDate)) return null;
    const tradeDate = new Date(`${row.tradeDate}T00:00:00.000Z`);
    if (row.action === "SPLIT") {
      if (!Number.isFinite(quantity) || quantity === 0) return null;
      netQuantity += quantity;
      continue;
    }
    const linkedCashLeg = row.linkedEventId
      && row.legKind === "SECURITY"
      && /^dbs-/i.test(row.parserVersion || "")
      ? candidates.find(candidate =>
        candidate.legKind === "CASH" &&
        candidate.linkedEventId === row.linkedEventId &&
        (candidate.currency || "") === (row.currency || ""))
      : null;
    const unlinkedCashLeg = !linkedCashLeg && row.appliedHoldingId && Number(row.quantity) > 0
      ? candidates.find(candidate =>
          candidate !== row
          && candidate.appliedHoldingId === row.appliedHoldingId
          && candidate.action === row.action
          && candidate.tradeDate === row.tradeDate
          && (candidate.currency || "") === (row.currency || "")
          && Number(candidate.quantity) === 0
          && candidate.signedCashAmount != null
          && Number.isFinite(Number(candidate.signedCashAmount))
          && Number(candidate.signedCashAmount) !== 0)
      : null;
    const cashEvidence = linkedCashLeg || unlinkedCashLeg || row;
    const rawAmount = cashEvidence.signedCashAmount != null
      ? Math.abs(Number(cashEvidence.signedCashAmount))
      : cashEvidence.amount != null
      ? Number(cashEvidence.amount)
      : quantity * Number(row.price);
    if (
      !Number.isFinite(rawAmount) ||
      rawAmount <= 0
    ) {
      return null;
    }
    const cashDate = cashEvidence.valueDate || cashEvidence.tradeDate || row.valueDate || row.tradeDate;
    if (!validIsoDate(cashDate)) return null;
    const date = new Date(`${cashDate}T00:00:00.000Z`);
    if (row.action === "DIVIDEND" || row.action === "INTEREST") {
      cashFlows.push({ date, amount: Math.abs(rawAmount) });
      continue;
    }
    if (row.action === "FEE") {
      cashFlows.push({ date, amount: -Math.abs(rawAmount) });
      continue;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) return null;
    const isBuy = row.action === "BUY" || row.action === "SUBSCRIPTION";
    netQuantity += isBuy ? quantity : -quantity;
    cashFlows.push({ date, amount: isBuy ? -Math.abs(rawAmount) : Math.abs(rawAmount) });
  }

  if (cashFlows.length === 0 || !cashFlows.some((flow) => flow.amount < 0)) return null;
  const currentQuantity = Number(opts.holding.quantity || 0);
  const tolerance = Math.max(1e-6, Math.abs(currentQuantity) * 1e-5);
  if (Math.abs(netQuantity - currentQuantity) > tolerance) return null;
  return cashFlows;
}