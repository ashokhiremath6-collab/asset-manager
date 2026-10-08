import { approvedStockPurchaseAssociation as r } from "../reviewed-stock-purchase-association";

export function reviewedPurchaseFixture() {
  const scope = { tenantId: r.tenantId, portfolioId: r.portfolioId, entityId: r.entityId, currency: "INR" };
  const rows = r.chain.map(row => ({
    ...scope, id: row.id, name: "Example continuing investment",
    action: row.action, tradeDate: row.date, amount: row.amount, quantity: 64650, price: 5373.5,
    portfolioType: "DIRECT_EQUITY", assetType: "equity", entryMode: "APPLIED",
    ticker: "DRAGARWQ", appliedHoldingId: r.sourceId, appliedSnapshotId: r.snapshotId,
    correctionOfTransactionId: row.correction || null, reversalOfTransactionId: row.reversal || null,
  }));
  const holding = {
    ...scope, id: r.targetRoot, securityId: r.securityId, ticker: "DRAGARWQ",
    companyName: "Example continuing investment", quantity: 64650, avgCost: 5373.5,
    purchaseDate: "2022-04-01", purchaseValue: 347396775, currentValue: 360000000,
    terminalDate: "2026-10-08",
  };
  const otherHolding = {
    ...holding, id: "ecff90e7-14f0-48d2-a77f-e44f5a5fea5b", ticker: null,
    companyName: "Example separate current investment",
    quantity: 37352, avgCost: 3633, purchaseDate: "2024-04-01", purchaseValue: 135699816,
    currentValue: 210000000,
  };
  return { rows, holding, otherHolding };
}
