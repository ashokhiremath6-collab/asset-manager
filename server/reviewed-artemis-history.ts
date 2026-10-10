// Explicitly approved association. Original database rows remain audit evidence.
export const reviewedArtemisScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "10fa77de-80b7-4d8e-87f0-31f50c8cc6a0",
  positionId: "5a83f41c-2b5e-4a9e-8ad9-56583043b30b",
};

export const reviewedArtemisHistoryProtection = {
  entityId: reviewedArtemisScope.entityId,
  positionId: reviewedArtemisScope.positionId,
  baseline: {
    quantity: 2500, purchaseValue: 809250, purchaseDate: "12-May-2021",
    accountId: null, securityId: "948be8fc-457b-4b2d-898d-14a4dde17b19",
    isin: null, ticker: null, companyName: "Artemis Medicare Services Ltd.",
  },
  transactions: [{
    id: "36de96a6-cddf-4eb4-9340-18cd214bb7c0",
    name: "Artemis Medicare Services Ltd.",
    action: "BUY", tradeDate: "2021-05-12", quantity: 2500, price: 323.7, amount: 809250,
    entryMode: "APPLIED", appliedSnapshotId: null,
    correctionOfTransactionId: null, reversalOfTransactionId: null,
  }],
  retiredTransactionIds: [] as string[],
};

export function projectReviewedArtemisTrades<T extends Record<string, any>>(
  rows: T[], tenantId: string,
): Array<T & { reviewedOriginalName?: string }> {
  if (tenantId !== reviewedArtemisScope.tenantId) return rows;
  const approved = reviewedArtemisHistoryProtection.transactions[0];
  return rows.map(row => {
    if (row.id !== approved.id || row.tenantId !== tenantId
      || row.portfolioId !== reviewedArtemisScope.portfolioId
      || row.entityId !== reviewedArtemisScope.entityId || row.currency !== "INR"
      || row.action !== approved.action || row.tradeDate !== approved.tradeDate
      || Number(row.quantity) !== approved.quantity || Number(row.amount) !== approved.amount
      || Math.fround(Number(row.price)) !== Math.fround(approved.price)
      || row.correctionOfTransactionId || row.reversalOfTransactionId
      || (row.appliedHoldingId && row.appliedHoldingId !== reviewedArtemisScope.positionId)) return row;
    return {
      ...row, name: approved.name,
      reviewedOriginalName: row.reviewedOriginalName || row.name,
      appliedHoldingId: reviewedArtemisScope.positionId,
      positionLinkBlocked: false, positionLinkSourceMissing: false,
      positionLinkReason: "User-approved Artemis purchase linked to the existing holding; financial values unchanged.",
    };
  });
}
