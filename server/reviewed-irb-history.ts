// Explicitly approved association to the existing Alternatives position.
// Original broker rows remain stored unchanged, including their former scope.
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { snapshotDateToIso } from "@shared/snapshot-date";
export const irbScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "2a6bda3c-d5f6-433a-928b-ffe53cd2ba38",
  entityId: "22b57e95-5a4a-448f-b3e8-115cc43f21ed",
  positionId: "9cfb672f-c4b0-4086-8e63-0a972cdacb16",
  snapshotId: "bcb285ff-d1dc-4663-928e-e671779b9500",
  isin: "INE183W23014",
};
const first: Array<[string, number, number]> = [
  ["026d0436-6f95-4bba-bc7f-89c47faab5ea",10207,618141],
  ["27a36b03-247e-465d-9e86-3fd2f31240b2",10230,619533.9375],
  ["5a34d45a-b665-4c87-ae20-66365ed4bee5",23,1392.8900146484375],
  ["5a669a2e-c2a1-4f2c-931c-081e0e35d911",8021,485755.78125],
  ["6f2bacda-52bc-4752-8382-7ea5a65d2202",8,484.4800109863281],
  ["75c3d54b-d3a3-4468-bf84-54242707d4d6",626,37910.87109375],
  ["7d07b7fd-27ae-4df2-9e7d-7112dcae2b82",10230,619533.9375],
  ["87690537-f976-44e3-a9ec-90999041dfd7",583,35306.76953125],
  ["a79b226b-4055-43d8-93aa-ae39ec96f4c2",400,24224.19921875],
  ["b08e490e-2d21-42f2-ba09-6bb87a2e18a4",1871,113308.703125],
  ["bdc25191-dd49-44ec-a5a0-6c798b73aa1f",146,8840.3701171875],
  ["c35b3246-a30b-49ed-b7f4-a1579a4f425f",918,55594.5390625],
  ["cb73976c-87b2-4e26-9e40-d7db8f71c1e8",1,60.560001373291016],
  ["ce8ae11d-3db3-439d-8f4d-eef593dc97db",10230,619533.9375],
  ["d2eab661-4738-4da1-b33f-351cfc3574f8",1114,67464.3984375],
  ["d5c26290-ffbf-46b3-ada8-fdcc2211e9c3",5844,353915.5625],
  ["f32deddd-ce8b-4f37-b5e3-30bc615b8be2",417,25253.73046875],
  ["fe28ff7d-4c1c-476f-bcc0-454a84466c64",511,30946.419921875],
];
const second = [
  "182c8463-329e-49e9-95c5-b7645484f69f","1cc8d072-4e6c-4e9c-9da5-102e9ca59508",
  "1ed41f80-5e3c-40bd-8e02-8dbc8e8a42c5","37d65a75-f4cc-4457-b77a-8993e3e9b09f",
  "4490994f-95fa-4071-9699-849c352f55a7","8cd43bd3-a52e-4bff-bfce-df8d8a235510",
  "8dca83b8-0647-4730-a73f-228d5821b7ba","a81928d2-e377-4f52-8702-b1f7dc7942ed",
  "b48be7fa-1485-4d7f-81c4-ad972cb12adf","bc17a705-78cf-49ef-a463-ae1162f533b2",
];
export const reviewedIrbHistoryProtection = {
  ...irbScope,
  baseline: {
    quantity: 102300, purchaseValue: 6195338, purchaseDate: "2026-05-25",
    accountId: "20824643", securityId: "c6959964-c511-43cc-a5fe-e168c4e0dd10",
    isin: irbScope.isin, ticker: null, companyName: "IRB InvIT Fund",
    reviewedEvidenceIsin: irbScope.isin, snapshotId: irbScope.snapshotId,
  },
  transactions: [
    ...first.map(([id, quantity, amount]) => ({
      id, quantity, amount, tradeDate: "2026-05-25",
      price: id === "bdc25191-dd49-44ec-a5a0-6c798b73aa1f" ? Math.fround(60.49) : 60.5,
      contractNoteImportId: "fe17a60f-a52f-4b37-bc96-6665dc9f0aaa",
      createdAt: "2026-09-30T06:26:22.315Z",
    })),
    ...second.map(id => ({
      id, quantity: 4092, amount: 247813.5625, price: 60.5, tradeDate: "2026-05-27",
      contractNoteImportId: "ed34a904-f59e-4fe3-b35a-20918107ff7d",
      createdAt: "2026-09-30T06:29:27.115Z",
    })),
  ].map(row => ({
    ...row, action: "BUY", name: "IRB INVIT FUND", isin: irbScope.isin,
    currency: "INR", entryMode: "HISTORY_ONLY", portfolioType: "ALTERNATIVES",
    entityName: "Cabernet Trading and Advisors LLP",
    appliedHoldingId: irbScope.positionId, appliedSnapshotId: null,
    correctionOfTransactionId: null, reversalOfTransactionId: null,
    reconciliationStatus: "RECORDED_NEW",
  })),
  retiredTransactionIds: [] as string[],
};
type Row = Record<string, any>;
export const isReviewedIrbPortfolio = (portfolio: Row, tenantId: string) =>
  tenantId === irbScope.tenantId && portfolio.id === irbScope.portfolioId
  && portfolio.type === "ALTERNATIVES";

export function projectReviewedIrbHolding<T extends Row>(row: T, tenantId: string): T {
  if (tenantId !== irbScope.tenantId || (row.positionId || row.id) !== irbScope.positionId
    || row.entityId !== irbScope.entityId || row.accountId !== "20824643"
    || row.securityId !== "c6959964-c511-43cc-a5fe-e168c4e0dd10"
    || (row.isin && row.isin !== irbScope.isin)) return row;
  const legacySummary = row.quantity === 1 && row.purchaseValue === 6195338;
  return {
    ...row, positionId: irbScope.positionId, isin: irbScope.isin, reviewedStockHistory: true,
    ...(legacySummary ? {
      quantity: 102300, avgCost: row.purchaseValue / 102300,
      marketPrice: Number(row.currentValue) / 102300, purchaseDate: "2026-05-25",
    } : {}),
  };
}

export function projectReviewedIrbTrades<T extends Row>(rows: T[], tenantId: string): T[] {
  if (tenantId !== irbScope.tenantId) return rows;
  const approved = new Map(reviewedIrbHistoryProtection.transactions.map(row => [row.id, row]));
  return rows.map(row => {
    const saved = approved.get(row.id);
    if (!saved || row.tenantId !== tenantId) return row;
    if (row.action !== "BUY" || row.isin !== irbScope.isin
      || row.contractNoteImportId !== saved.contractNoteImportId
      || row.quantity !== saved.quantity || row.tradeDate !== saved.tradeDate
      || Math.fround(row.amount) !== Math.fround(saved.amount)
      || row.reversalOfTransactionId || row.correctionOfTransactionId) return row;
    return {
      ...row, portfolioId: irbScope.portfolioId, portfolioType: "ALTERNATIVES", portfolioName: "IRB InvIT Fund",
      entityId: irbScope.entityId, entityName: "Cabernet Trading and Advisors LLP",
      appliedHoldingId: irbScope.positionId, positionLinkBlocked: false,
      positionLinkSourceMissing: false,
      positionLinkReason: "User-approved IRB history linked to the existing Alternatives holding.",
      reviewedOriginalScope: row.reviewedOriginalScope || {
        entityId: row.entityId, portfolioId: row.portfolioId, appliedHoldingId: row.appliedHoldingId,
      },
    };
  });
}

/** One dated calculation for the Alternatives list, holdings and portfolio detail. */
export function calculateReviewedIrbComparison(input: {
  holding: Row; tenantId: string; transactions: Row[]; payments: any[];
  terminalDate: string | null; reportedXirrPct: number | null;
}) {
  const holding = projectReviewedIrbHolding(input.holding, input.tenantId);
  const date = snapshotDateToIso(input.terminalDate);
  const trades = selectCurrentLedgerVersions(projectReviewedIrbTrades(input.transactions, input.tenantId))
    .filter(row => row.tenantId === input.tenantId && row.portfolioId === irbScope.portfolioId
      && row.entityId === irbScope.entityId && row.isin === irbScope.isin
      && row.currency === "INR" && !row.reconciliationLockExcluded
      && date && String(row.tradeDate) <= date);
  const units = trades.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity
    : row.action === "SELL" ? -row.quantity : row.action === "SPLIT" ? row.quantity : 0), 0);
  const comparison = calculatePmsXirrComparison({
    scope: { currency: "INR", entityId: irbScope.entityId, portfolioIds: [irbScope.portfolioId] },
    flows: [
      ...trades.filter(row => ["BUY", "SELL", "DIVIDEND"].includes(row.action)).map(row => ({
        id: row.id, date: row.tradeDate, amount: row.amount,
        grossAmount: row.grossAmount, withholdingTax: row.withholdingTax,
        type: row.action === "BUY" ? "INVESTMENT" : row.action === "SELL" ? "WITHDRAWAL" : "DISTRIBUTION",
        currency: "INR", entityId: irbScope.entityId, portfolioId: irbScope.portfolioId,
      })),
      ...input.payments.filter(payment => payment.evidenceMetadata?.projectedFrom !== "INVIT_TRADE"),
    ],
    currentValue: Number(holding.currentValue), terminalDate: date,
    reportedXirrPct: input.reportedXirrPct, includeCashFlows: true,
  });
  if (input.tenantId !== irbScope.tenantId || holding.positionId !== irbScope.positionId
    || Math.abs(units - Number(holding.quantity)) > 1e-6 || !trades.length) {
    return { ...comparison, calculatedXirr: null, calculatedPostTaxXirr: null,
      linkageIssue: "The approved IRB purchases do not reconcile to the dated holding units." };
  }
  return comparison;
}

export function reviewedIrbHoldingPerformance(
  comparison: ReturnType<typeof calculateReviewedIrbComparison>, asOfDate: string | null = null,
) {
  const percent = (value: number | null) => value == null ? null : value * 100;
  return { ...comparison, rateUnit: "percentage", currency: "INR", asOfDate,
    calculatedXirr: percent(comparison.calculatedPostTaxXirr),
    calculatedPostTaxXirr: percent(comparison.calculatedPostTaxXirr),
    reportedXirr: percent(comparison.reportedXirr),
    calculationStatus: comparison.calculatedPostTaxXirr == null ? "unavailable" : "ok",
    unavailableReason: comparison.linkageIssue || null };
}
