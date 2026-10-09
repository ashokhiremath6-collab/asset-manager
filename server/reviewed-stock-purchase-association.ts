import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";

// R009 only: approved association with an existing reconciled position.
// The original ledger, correction chain, quantity and balances remain immutable.
export const approvedStockPurchaseAssociation = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
  sourceId: "9348184e-28fe-431a-9732-8e15e5bb32e7",
  snapshotId: "faa5eb74-5e41-4610-a588-c2b29034d2da",
  targetRoot: "6c855b0b-dd72-4786-870e-8a98d11d4880",
  securityId: "ad8f2f07-e147-441e-bf8e-cadd7c797a25",
  purchaseId: "6b13c08b-6d60-4d9a-951e-09d333560ae4",
  chain: [
    { id: "6a046d1f-89d4-484f-ba01-182b68be7054", action: "BUY", date: "2026-08-28", amount: 347396768 },
    { id: "144a5815-8707-4cf2-b8b1-cee4afee0983", action: "SELL", date: "2026-08-28", amount: -347396768,
      reversal: "6a046d1f-89d4-484f-ba01-182b68be7054" },
    { id: "22791184-6b88-4af7-9e7a-f1e051125f89", action: "BUY", date: "2026-08-28", amount: 347396768,
      correction: "6a046d1f-89d4-484f-ba01-182b68be7054" },
    { id: "a2b59d89-1516-47ae-8b07-6a90506dff3a", action: "SELL", date: "2026-08-28", amount: -347396768,
      reversal: "22791184-6b88-4af7-9e7a-f1e051125f89" },
    { id: "6b13c08b-6d60-4d9a-951e-09d333560ae4", action: "BUY", date: "2022-04-01", amount: 347396768,
      correction: "22791184-6b88-4af7-9e7a-f1e051125f89" },
  ] as Array<{ id: string; action: string; date: string; amount: number; reversal?: string; correction?: string }>,
};

type Row = LinkedTrade & Record<string, any>;
type Position = InvestmentPosition & {
  quantity?: number | null; purchaseValue?: number | null; purchaseDate?: string | null;
  avgCost?: number | null;
};

/** Approved retirement of an obsolete opening, never a new purchase or financial rewrite. */
export function projectReviewedAgarwalOpeningRetirement<T extends LinkedTrade>(
  current: InvestmentPosition[], trades: T[],
): T[] {
  const r = approvedStockPurchaseAssociation;
  const scoped = (row: Row) => row.tenantId === r.tenantId && row.portfolioId === r.portfolioId
    && row.entityId === r.entityId && row.currency === "INR";
  const realEquals = (actual: unknown, expected: number) =>
    typeof actual === "number" && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
  const root = "ecff90e7-14f0-48d2-a77f-e44f5a5fea5b";
  const targets = current.filter(h => (h.positionId || h.id) === root
    && h.portfolioId === r.portfolioId && h.entityId === r.entityId && h.currency === "INR"
    && h.securityId === r.securityId && !h.accountId && !h.isin && !isRemovedStockHolding(h));
  if (targets.length !== 1) return trades;
  const rows = trades as Row[];
  const active = selectCurrentLedgerVersions(rows);
  const purchases = [
    { id: "a47af264-9744-4801-be95-132eeedfe11b", quantity: 36502, price: 800, amount: 29201600 },
    { id: "e91c59ef-af5a-413c-8d0d-cd40f59edc0e", quantity: 850, price: 779.63, amount: 662685.5 },
  ];
  if (purchases.some(facts => {
    const row = active.find(row => row.id === facts.id);
    return !row || !scoped(row) || row.appliedHoldingId !== targets[0].id
      || row.positionLinkBlocked || row.action !== "BUY" || row.entryMode !== "HISTORY_ONLY"
      || row.tradeDate !== "2022-10-19" || row.quantity !== facts.quantity
      || !realEquals(row.price, facts.price) || !realEquals(row.amount, facts.amount)
      || row.contractNoteImportId;
  })) return trades;
  const chain = [
    { id: "f190598a-9394-41d5-8ae1-93a246b8bff1", action: "BUY", date: "2026-08-25", amount: 135699810 },
    { id: "59077ddd-db61-4ea0-8f26-73d831e8f72c", action: "SELL", date: "2026-08-25", amount: -135699810,
      reversal: "f190598a-9394-41d5-8ae1-93a246b8bff1" },
    { id: "90faf17f-0091-4457-94c7-3906984b3125", action: "BUY", date: "2024-04-01", amount: 135699810,
      correction: "f190598a-9394-41d5-8ae1-93a246b8bff1" },
  ] as Array<{ id: string; action: string; date: string; amount: number; reversal?: string; correction?: string }>;
  const ids = new Set(chain.map(row => row.id));
  if (rows.some(row => !ids.has(row.id)
    && (ids.has(row.correctionOfTransactionId) || ids.has(row.reversalOfTransactionId)))) return trades;
  if (!active.some(row => row.id === chain[2].id)) return trades;
  if (chain.some(facts => {
    const matches = rows.filter(row => row.id === facts.id);
    const row = matches[0];
    return matches.length !== 1 || !scoped(row) || row.action !== facts.action
      || row.tradeDate !== facts.date || row.quantity !== 37352 || !realEquals(row.price, 3633)
      || !realEquals(row.amount, facts.amount) || row.entryMode !== "APPLIED" || row.contractNoteImportId
      || (row.reversalOfTransactionId || null) !== (facts.reversal || null)
      || (row.correctionOfTransactionId || null) !== (facts.correction || null);
  })) return trades;
  // Exclude the entire old correction chain: excluding only its final row
  // would incorrectly reactivate the original opening after version selection.
  return trades.map(trade => ids.has((trade as Row).id) ? {
    ...trade, appliedHoldingId: targets[0].id,
    positionLinkBlocked: false, positionLinkSourceMissing: false,
    reconciliationLockExcluded: true,
    positionLinkReason: "User-approved superseded opening. The confirmed 2022 purchases remain authoritative; original audit records are retained.",
  } : trade);
}

/** Fail closed if the approved correction chain, source or target facts change. */
export function projectReviewedStockPurchaseAssociation<T extends LinkedTrade>(
  current: InvestmentPosition[], trades: T[],
): T[] {
  const r = approvedStockPurchaseAssociation;
  // PostgreSQL REAL may be returned as its shortest float32 decimal. Compare
  // the stored precision, without rewriting the original amount or cash flow.
  const realEquals = (actual: unknown, expected: number) =>
    typeof actual === "number" && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
  const group = (trades as Row[]).filter(row => row.appliedHoldingId === r.sourceId);
  if (group.length !== r.chain.length) return trades;
  const ids = new Set(r.chain.map(row => row.id));
  if ((trades as Row[]).some(row => !ids.has(row.id)
    && (ids.has(row.correctionOfTransactionId) || ids.has(row.reversalOfTransactionId)))) return trades;
  for (const expected of r.chain) {
    const row = group.find(row => row.id === expected.id);
    if (!row || row.tenantId !== r.tenantId || row.portfolioId !== r.portfolioId
      || row.entityId !== r.entityId || row.currency !== "INR"
      || row.portfolioType !== "DIRECT_EQUITY" || row.assetType !== "equity"
      || row.entryMode !== "APPLIED" || row.appliedSnapshotId !== r.snapshotId
      || row.action !== expected.action || row.tradeDate !== expected.date
      || row.quantity !== 64650 || row.price !== 5373.5 || !realEquals(row.amount, expected.amount)
      || (row.correctionOfTransactionId || null) !== (expected.correction || null)
      || (row.reversalOfTransactionId || null) !== (expected.reversal || null)
      || row.ticker !== "DRAGARWQ" || row.isin || row.accountId || row.contractNoteImportId
      || row.charges != null || row.grossAmount != null || row.withholdingTax != null
      || row.avgCostAtSale != null || row.realizedGain != null || row.signedCashAmount != null
      || row.nativeDebit != null || row.nativeCredit != null
      || row.valueDate || row.linkedEventId || row.legKind || row.sourceFileHash
      || row.sourceReference || row.tableSource || row.evidenceJson || row.reconciliationJson
      || row.exchange || row.series || row.brokerTradeId || row.brokerOrderId || row.taxJurisdiction
      || row.needsReview || row.reconciliationStatus
      || row.positionLinkBlocked !== true || row.positionLinkSourceMissing !== true
      || row.positionLinkHistorical || row.positionLinkSourceVerified) return trades;
  }
  const active = selectCurrentLedgerVersions(group);
  if (active.length !== 1 || active[0].id !== r.purchaseId) return trades;
  const targets = (current as Position[]).filter(h =>
    (h.positionId || h.id) === r.targetRoot && h.portfolioId === r.portfolioId
    && h.entityId === r.entityId && h.currency === "INR" && h.securityId === r.securityId
    && h.ticker === "DRAGARWQ" && !h.isin && !h.accountId
    && h.quantity === 64650 && h.purchaseDate === "2022-04-01"
    && h.purchaseValue === 347396775 && h.avgCost === 5373.5
    && !isRemovedStockHolding(h));
  if (targets.length !== 1) return trades;
  return trades.map(trade => (trade as Row).id === r.purchaseId ? {
    ...trade, appliedHoldingId: targets[0].id,
    positionLinkBlocked: false, positionLinkSourceMissing: false,
    positionLinkReason: "User-approved R009 purchase association with the existing reconciled position. Original ledger and balances unchanged; ₹7 stored-cost rounding difference retained.",
  } : trade);
}
