import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";

export type DemergerCostBasis = "AVERAGE" | "FIFO";

// Explicitly reviewed calculation-only approval. This is not a tenant-wide
// accounting-policy change, and must not be inferred from company/owner names.
export const reviewedFifoDemerger = Object.freeze({
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "428bb4b2-6b7a-452f-96a8-8c97e8408888",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  linkedEventId: "8dab4d70-db5e-4a1c-8b55-994ad1f6fb52",
  sourceHoldingId: "fb7d8f2e-eaa2-4cbb-b2b5-d21c74c813f5",
  receivingHoldingId: "ffc12711-43ce-430a-8c64-cb83511d014c",
  sourceTransactionId: "87649534-9ac7-417c-b7cf-9d7d7aa75ecc",
  retainedTransactionId: "7fe39ca1-779b-4583-9dd1-9470136750e7",
  receivingTransactionId: "cbc9402b-2a60-49bb-ac21-0ea4c5537ee7",
});

/**
 * These three existing, non-cash action legs predate the reviewed stock-history
 * lock. That lock protects purchases and sales, not a later-approved demerger.
 * Permit only this intact event, with both exact positions still in the book.
 */
export function isReviewedDemergerLeg(
  row: Partial<DirectEquityLedgerRow>, rows: Partial<DirectEquityLedgerRow>[],
  holdings: Array<{ id?: string; positionId?: string | null; entityId?: string | null; portfolioId?: string | null;
    currency?: string | null; isin?: string | null }>,
): boolean {
  const a = reviewedFifoDemerger;
  if (![a.sourceTransactionId, a.retainedTransactionId, a.receivingTransactionId].some(id => id === row.id)
    || row.tenantId !== a.tenantId || row.entityId !== a.entityId ||
    row.portfolioId !== a.portfolioId || row.currency !== "INR" ||
    row.linkedEventId !== a.linkedEventId || row.reversalOfTransactionId ||
    row.correctionOfTransactionId) return false;
  const sources = holdings.filter(h => h.id === a.sourceHoldingId || h.positionId === a.sourceHoldingId);
  const targets = holdings.filter(h => h.id === a.receivingHoldingId || h.positionId === a.receivingHoldingId);
  if (sources.length !== 1 || targets.length !== 1) return false;
  const source = sources[0], target = targets[0];
  if (!source || !target || [source, target].some(h => h.entityId !== a.entityId ||
    h.portfolioId !== a.portfolioId || (h.currency || "INR") !== "INR")) return false;
  const legs = rows.filter(r => r.linkedEventId === a.linkedEventId);
  if (legs.length !== 3) return false;
  const [out, retained, received] = [a.sourceTransactionId, a.retainedTransactionId,
    a.receivingTransactionId].map(id => legs.find(leg => leg.id === id));
  if (!out || !retained || !received) return false;
  const evidence = out.evidenceJson?.merger;
  if (evidence?.actionType !== "DEMERGER" ||
    evidence.sourceHoldingId !== a.sourceHoldingId || evidence.newIsin !== target.isin ||
    !Number.isFinite(Number(evidence.oldQuantity)) || !Number.isFinite(Number(evidence.receivedQuantity)) ||
    evidence.oldQuantity <= 0 || evidence.receivedQuantity <= 0 ||
    !Number.isFinite(Number(evidence.costAllocationPercent)) ||
    evidence.costAllocationPercent <= 0 || evidence.costAllocationPercent >= 100) return false;
  return [out, retained, received].every((leg, i) =>
    leg!.tenantId === a.tenantId && leg!.entityId === a.entityId &&
    leg!.portfolioId === a.portfolioId && leg!.currency === "INR" &&
    !leg!.reversalOfTransactionId && !leg!.correctionOfTransactionId &&
    leg!.action === (i === 0 ? "MERGER_OUT" : "MERGER_IN") &&
    leg!.appliedHoldingId === (i === 2 ? target.id : source.id) &&
    leg!.tradeDate === (i === 2 ? evidence.mergerDate : evidence.eligibilityDate) &&
    Number(leg!.quantity) === (i === 2 ? evidence.receivedQuantity : evidence.oldQuantity) &&
    Number(leg!.amount) === 0 &&
    (i === 1 ? leg!.evidenceJson?.demergerLeg === "RETAINED"
      : leg!.evidenceJson?.demergerLeg !== "RETAINED") &&
    JSON.stringify(leg!.evidenceJson?.merger) === JSON.stringify(evidence));
}

export function reviewedDemergerCostBasis(
  source: DirectEquityLedgerRow, receiving: DirectEquityLedgerRow,
): DemergerCostBasis {
  const approved = reviewedFifoDemerger;
  const sameScope = (row: DirectEquityLedgerRow) =>
    row.tenantId === approved.tenantId && row.entityId === approved.entityId &&
    row.portfolioId === approved.portfolioId && row.linkedEventId === approved.linkedEventId &&
    row.currency === "INR" && !row.positionLinkBlocked;
  return sameScope(source) && sameScope(receiving) &&
    source.action === "MERGER_OUT" && receiving.action === "MERGER_IN" &&
    source.id === approved.sourceTransactionId && receiving.id === approved.receivingTransactionId &&
    source.evidenceJson?.merger?.sourceHoldingId === approved.sourceHoldingId &&
    receiving.evidenceJson?.merger?.sourceHoldingId === approved.sourceHoldingId &&
    !!source.appliedHoldingId && !!receiving.appliedHoldingId &&
    source.appliedHoldingId !== receiving.appliedHoldingId
    ? "FIFO" : "AVERAGE";
}
