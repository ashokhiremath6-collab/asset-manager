import { approvedFund as f } from "../approved-fund-restoration";

const purchases: [string, string, number, number, number][] = [
  ["6487aebc-1f2f-499b-8bd1-009014512ed2", "2000-02-18", 10000, 10, 100000],
  ["a2730384-74f5-424a-8fcf-e4a307351a59", "2006-01-30", 1713.796, 11.67, 20000],
  ["9ec5b80d-e6a3-4b93-98b2-340498862bd1", "2008-10-27", 872.211, 13.43, 11713.7939453125],
  ["e2e1a68a-85f4-4ed0-a50d-4793a5dde206", "2009-09-26", 966.667, 13.02, 12586.00390625],
  ["90076825-8fad-4d65-bdcb-18ea1d37cea2", "2010-09-09", 916.449, 13.31, 12197.9365234375],
  ["8e055169-549b-4a77-a274-df27135748d0", "2010-10-26", 797.842, 12.74, 10164.5068359375],
  ["de85a11c-a584-451f-af88-1f3221e1a30f", "2013-09-27", 904.315, 14.35, 12976.919921875],
  ["221a56cf-4cd5-41bc-be70-ff4e71e9e232", "2014-09-11", 1413.883, 18.30, 25874.05859375],
  ["e67ef265-46ac-4ef4-b9b3-04ccf6331259", "2015-07-31", 1958.259, 17.96, 35170.33203125],
  ["0e5546d5-1cfb-4735-b815-fcbe2cb863b2", "2016-07-29", 1471.260, 16.87, 24820.15625],
  ["b9f00efe-ec35-452c-ac4b-6fff772060f2", "2017-07-28", 1326.884, 16.63, 22066.080078125],
  ["0b21cd42-190c-4f90-8e4e-8dce1f4f6b3e", "2018-07-31", 2708.997, 20.30, 54992.640625],
  ["628f8dcf-f387-41ce-9b4b-aab121039db2", "2019-07-31", 1668.710, 19.14, 31939.109375],
  ["2be78933-701b-44da-8f12-b28216f2eae4", "2020-07-30", 1504.738, 21.68, 32622.720703125],
  ["e92f62c6-8592-4295-9794-895cd674f660", "2021-07-28", 1468.305, 38.75, 56896.8203125],
  ["eb8a2c1d-760f-42bc-910a-74aaa318e34b", "2022-07-25", 1650.348, 34.65, 57184.55859375],
  ["bcc13df1-68e8-4c2a-8209-c9c2548ef65f", "2023-07-20", 2113.476, 37.97, 80248.6875],
  ["08d75227-6b3d-4f8f-bd0a-e48fc5bed106", "2024-07-19", 2235.473, 46.44, 103815.3671875],
  ["4c0f93a9-195b-443e-8e29-0a70fd9e335d", "2025-07-25", 2100.498, 41.64, 87464.734375],
  ["8ca0cd00-af09-448d-b7b0-374e4193af6e", "2026-07-24", 2608.860, 34, 88701.2421875],
];
export function approvedFundRows() {
  const rows: any[] = purchases.map(([id, tradeDate, quantity, price, amount]) => ({
    id, tenantId: f.tenantId, portfolioId: f.sourcePortfolioId, entityId: f.entityId,
    action: "BUY", tradeDate, quantity: Math.fround(quantity), price: Math.fround(price),
    amount: Math.fround(amount), currency: "INR", appliedHoldingId: f.holdingId,
    appliedSnapshotId: f.sourceSnapshotId, entryMode: "HISTORY_ONLY",
    correctionOfTransactionId: null, reversalOfTransactionId: null, isin: null,
    accountId: null, ticker: null, contractNoteImportId: null, charges: null,
    grossAmount: null, withholdingTax: null, signedCashAmount: null, nativeDebit: null, nativeCredit: null,
  }));
  rows[0].correctionOfTransactionId = "571969a9-8c11-4ce9-bd8b-1997adacfafc";
  rows.push({ ...rows[0], id: rows[0].correctionOfTransactionId, tradeDate: "2000-10-18",
    correctionOfTransactionId: null, entryMode: "APPLIED" });
  rows.push({ ...rows[rows.length - 1], id: "d9b78d9f-1dc3-40a0-aa02-cbd26afab3b3",
    action: "SELL", amount: -100000, reversalOfTransactionId: rows[0].correctionOfTransactionId });
  return rows;
}
export function restoredFundPosition() {
  return { id: f.holdingId, positionId: f.positionId, portfolioId: "restored-book",
    entityId: f.entityId, currency: "INR", isin: f.isin, accountId: f.accountId,
    quantity: f.quantity, purchaseValue: f.purchaseValue,
    rawRowJson: { approvedFundRestoration: { sourcePortfolioId: f.sourcePortfolioId,
      historyHash: f.historyHash, confirmedOn: f.confirmedOn } } };
}
