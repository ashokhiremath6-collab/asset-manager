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
  receivingTransactionId: "cbc9402b-2a60-49bb-ac21-0ea4c5537ee7",
});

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
