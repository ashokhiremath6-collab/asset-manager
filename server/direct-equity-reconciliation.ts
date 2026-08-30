import { snapshotDateToIso } from "@shared/snapshot-date";

export type ReconciliationHolding = {
  id?: string;
  entityId?: string | null;
  entityName?: string | null;
  companyName: string;
  isin?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity: number;
  marketPrice?: number | null;
  currentValue?: number | null;
};

export type ReconciliationTrade = {
  id?: string;
  entityId?: string | null;
  entityName?: string | null;
  action: string;
  name: string;
  isin?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity: number;
  tradeDate: string;
  appliedSnapshotId?: string | null;
  needsReview?: boolean;
};

export type ProspectiveSnapshot = {
  id: string;
  asOfDate: string;
  sourceName?: string | null;
  evidenceKind?: string | null;
};

export const DIRECT_EQUITY_CHECKPOINT = "DIRECT_EQUITY_CHECKPOINT";
export const DIRECT_EQUITY_BASELINE = "DIRECT_EQUITY_BASELINE";

export function selectProspectiveDirectEquityEvidence<T extends ProspectiveSnapshot>(
  snapshots: T[],
  requestedCheckpointId?: string | null,
): { baseline: T; baselineDate: string; checkpoint: T; checkpointDate: string } | null {
  const dated = snapshots
    .map((row) => ({ row, date: snapshotDateToIso(row.asOfDate) }))
    .filter((item): item is { row: T; date: string } =>
      !!item.date && !/^manual entry$/i.test(item.row.sourceName || ""));
  const checkpoints = dated
    .filter(({ row }) => row.evidenceKind === DIRECT_EQUITY_CHECKPOINT)
    .sort((a, b) => b.date.localeCompare(a.date));
  const checkpoint = requestedCheckpointId
    ? checkpoints.find(({ row }) => row.id === requestedCheckpointId)
    : checkpoints[0];
  if (!checkpoint) return null;

  const baselineCandidates = dated
    .filter(({ row }) => row.evidenceKind === DIRECT_EQUITY_BASELINE)
    .sort((a, b) => b.date.localeCompare(a.date));
  const baseline = baselineCandidates[0];
  if (!baseline || baselineCandidates.length !== 1 || baseline.date >= checkpoint.date) return null;
  return {
    baseline: baseline.row,
    baselineDate: baseline.date,
    checkpoint: checkpoint.row,
    checkpointDate: checkpoint.date,
  };
}

const clean = (value: string | null | undefined) =>
  (value || "").trim().toUpperCase().replace(/\s+/g, " ");

function securityKey(row: ReconciliationHolding | ReconciliationTrade): string | null {
  if (clean(row.isin)) return `ISIN:${clean(row.isin)}`;
  if (clean(row.ticker)) {
    return `TICKER:${clean(row.ticker)}|${clean(row.exchange)}|${clean(row.series)}`;
  }
  // A company name is presentation data, not Direct Equity evidence identity.
  // Matching it would let two unrelated securities reconcile by spelling alone.
  return null;
}

function entityKey(row: ReconciliationHolding | ReconciliationTrade, fallbackEntityId?: string | null): string {
  if (row.entityId || fallbackEntityId) return `ID:${row.entityId || fallbackEntityId}`;
  return clean(row.entityName) ? `NAME:${clean(row.entityName)}` : "UNASSIGNED";
}

function signedQuantity(trade: ReconciliationTrade): number | null {
  if (!Number.isFinite(trade.quantity) || trade.quantity < 0) return null;
  if (trade.action === "BUY" || trade.action === "SWITCH_IN") return trade.quantity;
  if (trade.action === "SELL" || trade.action === "SWITCH_OUT") return -trade.quantity;
  return 0;
}

export function compareDirectEquityCheckpoint(input: {
  baselineSnapshotId: string;
  baselineDate: string;
  checkpointDate: string;
  baselineHoldings: ReconciliationHolding[];
  checkpointHoldings: ReconciliationHolding[];
  trades: ReconciliationTrade[];
  fallbackEntityId?: string | null;
}) {
  const baselineDate = snapshotDateToIso(input.baselineDate);
  const checkpointDate = snapshotDateToIso(input.checkpointDate);
  if (!baselineDate || !checkpointDate || baselineDate >= checkpointDate) {
    throw new Error("A comparison requires explicit checkpoint and earlier baseline dates");
  }

  // Contract notes and statements do not always expose the same identifier.
  // Bridge a ticker to an ISIN only when the uploaded evidence makes that
  // ticker-to-ISIN relationship unique; names are never used to bridge them.
  const tickerToIsin = new Map<string, string | null>();
  for (const row of [...input.baselineHoldings, ...input.checkpointHoldings]) {
    const ticker = clean(row.ticker);
    const isin = clean(row.isin);
    if (!ticker || !isin) continue;
    const existing = tickerToIsin.get(ticker);
    tickerToIsin.set(ticker, existing === undefined || existing === isin ? isin : null);
  }
  const resolvedSecurityKey = (row: ReconciliationHolding | ReconciliationTrade): string | null => {
    const direct = securityKey(row);
    if (!direct || direct.startsWith("ISIN:")) return direct;
    const resolvedIsin = tickerToIsin.get(clean(row.ticker));
    return resolvedIsin ? `ISIN:${resolvedIsin}` : direct;
  };
  const resolvedRowKey = (row: ReconciliationHolding | ReconciliationTrade) => {
    const security = resolvedSecurityKey(row);
    return security ? `${entityKey(row, input.fallbackEntityId)}::${security}` : null;
  };

  const expected = new Map<string, {
    entityId: string | null; entityName: string | null; identifier: string;
    name: string; quantity: number;
  }>();
  const unresolvedEvidence: Array<{ id: string; name: string; kind: "HOLDING" | "TRADE" }> = [];
  const unresolvedOwnership: Array<{ id: string; name: string; kind: "HOLDING" | "TRADE" }> = [];
  const unresolvedOwnershipKeys = new Set<string>();
  const collectUnresolvedOwnership = (
    row: ReconciliationHolding | ReconciliationTrade,
    kind: "HOLDING" | "TRADE",
  ) => {
    if (row.entityId) return;
    const id = row.id || "unknown";
    const key = `${kind}:${id}`;
    if (unresolvedOwnershipKeys.has(key)) return;
    unresolvedOwnershipKeys.add(key);
    unresolvedOwnership.push({
      id,
      name: "companyName" in row ? row.companyName : row.name,
      kind,
    });
  };
  const add = (row: ReconciliationHolding | ReconciliationTrade, delta: number, kind: "HOLDING" | "TRADE") => {
    collectUnresolvedOwnership(row, kind);
    const key = resolvedRowKey(row);
    if (!key) {
      unresolvedEvidence.push({
        id: row.id || "unknown",
        name: "companyName" in row ? row.companyName : row.name,
        kind,
      });
      return;
    }
    const current = expected.get(key);
    expected.set(key, {
      entityId: row.entityId || input.fallbackEntityId || null,
      entityName: row.entityName || null,
      identifier: resolvedSecurityKey(row)!,
      name: "companyName" in row ? row.companyName : row.name,
      quantity: (current?.quantity || 0) + delta,
    });
  };
  input.baselineHoldings.forEach((holding) => add(holding, Number(holding.quantity) || 0, "HOLDING"));

  const invalidTradeIds: string[] = [];
  let acceptedTradeCount = 0;
  for (const trade of input.trades) {
    const tradeDate = snapshotDateToIso(trade.tradeDate);
    const delta = signedQuantity(trade);
    if (!tradeDate || delta == null) {
      invalidTradeIds.push(trade.id || "unknown");
      continue;
    }
    // Recover the source statement before applying the dated, accepted ledger.
    // This is necessary because legacy trade entry updated that snapshot in place.
    if (trade.appliedSnapshotId === input.baselineSnapshotId && tradeDate > baselineDate) {
      add(trade, -delta, "TRADE");
    }
    if (!trade.needsReview && tradeDate > baselineDate && tradeDate <= checkpointDate) {
      add(trade, delta, "TRADE");
      acceptedTradeCount++;
    }
  }

  const actual = new Map<string, ReconciliationHolding & { quantity: number }>();
  for (const holding of input.checkpointHoldings) {
    collectUnresolvedOwnership(holding, "HOLDING");
    const key = resolvedRowKey(holding);
    if (!key) {
      unresolvedEvidence.push({ id: holding.id || "unknown", name: holding.companyName, kind: "HOLDING" });
      continue;
    }
    const existing = actual.get(key);
    actual.set(key, {
      ...holding,
      quantity: (existing?.quantity || 0) + (Number(holding.quantity) || 0),
      currentValue: existing && Number.isFinite(existing.currentValue) && Number.isFinite(holding.currentValue)
        ? Number(existing.currentValue) + Number(holding.currentValue)
        : holding.currentValue,
    });
  }

  const keys = new Set([...Array.from(expected.keys()), ...Array.from(actual.keys())]);
  const discrepancies = Array.from(keys).map((key) => {
    const expectedRow = expected.get(key);
    const actualRow = actual.get(key);
    const expectedQuantity = expectedRow?.quantity || 0;
    const actualQuantity = actualRow?.quantity || 0;
    return {
      key,
      entityId: expectedRow?.entityId || actualRow?.entityId || input.fallbackEntityId || null,
      entityName: expectedRow?.entityName || actualRow?.entityName || null,
      identifier: expectedRow?.identifier || (actualRow ? resolvedSecurityKey(actualRow) || "" : ""),
      name: expectedRow?.name || actualRow?.companyName || "Unknown security",
      expectedQuantity,
      actualQuantity,
      quantityDifference: actualQuantity - expectedQuantity,
    };
  }).filter((row) => Math.abs(row.quantityDifference) > 1e-8)
    .sort((a, b) => a.key.localeCompare(b.key));

  const valuationDifferences = Array.from(actual.entries()).flatMap(([key, row]) => {
    const expectedRow = expected.get(key);
    if (!expectedRow || !Number.isFinite(row.marketPrice) || !Number.isFinite(row.currentValue)) return [];
    const expectedValueAtCheckpointPrice = expectedRow.quantity * Number(row.marketPrice);
    return [{
      key,
      entityId: expectedRow.entityId,
      identifier: expectedRow.identifier,
      name: expectedRow.name,
      marketPrice: Number(row.marketPrice),
      expectedValueAtCheckpointPrice,
      actualValue: Number(row.currentValue),
      valueDifference: Number(row.currentValue) - expectedValueAtCheckpointPrice,
    }];
  }).filter((row) => Math.abs(row.valueDifference) > 0.01);

  return {
    status: invalidTradeIds.length || unresolvedEvidence.length
      ? "EVIDENCE_NEEDED"
      : discrepancies.length || valuationDifferences.length
        ? "DISCREPANCIES"
        : "RECONCILED",
    acceptedTradeCount,
    invalidTradeIds,
    discrepancies,
    valuationDifferences,
    unresolvedEvidence,
    unresolvedOwnership,
  } as const;
}