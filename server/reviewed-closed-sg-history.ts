// Approved position evidence, not a purchase transaction or an assumed purchase date.
export const sgClosedScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "22b57e95-5a4a-448f-b3e8-115cc43f21ed",
  currency: "INR", isin: "INE385F01024",
  purchaseDate: null as string | null,
  securityName: "SG MART LIMITED",
  noteId: "8af6b1a6-ba2b-41a3-911f-c0687858411e",
  saleDate: "2026-05-14", throughDate: "2026-10-10",
  quantity: 10500, cost: 4466826.5, netProceeds: 6254260.836303711,
  fillCount: 297,
  holdingIds: [
    "4d6bf437-163a-408d-85da-4d8e7aae1654",
    "88c99ac2-ba71-4579-a90c-646fe233d173",
    "8c0e9cd7-e62a-47f3-8d9e-014c01600cf3",
  ],
};
// Each approval contributes evidence only; all reviews use the same matcher,
// calculation and write protections.
export const sgClosedReviews = [sgClosedScope, {
  ...sgClosedScope,
  entityId: "41a585fc-2489-4fd7-afce-f64342954ad2",
  noteId: "70f1d196-f82d-496a-90ae-5bc6d0fd1b75",
  quantity: 1030, cost: 386829.375, netProceeds: 615269.3797607422,
  fillCount: 35,
  holdingIds: [
    "bfec36a2-5e08-42a7-a2f9-425324608292",
    "43eccff0-61bd-4380-ad7e-f7c043621791",
    "edf485ee-a641-4aef-b32d-3ed5bc69b825",
  ],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE095N01031", securityName: "NBCC (INDIA) LIMITED",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 20000, cost: 2004002, netProceeds: 1633746.063774109,
  fillCount: 64,
  holdingIds: [
    "8260a843-ddb6-459e-b80a-3de1dbc029e4",
    "38e8dcaf-3603-4534-a4eb-352221fc237c",
    "b0a1b188-6a98-4da8-808e-ea2fc6f29cd3",
  ],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE870H01013", securityName: "NETWORK18 MEDIA & INVESTMENTS LIMITED",
  purchaseDate: "2025-11-01",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 17500, cost: 995230.8125, netProceeds: 524350.429069519,
  fillCount: 40,
  holdingIds: [
    "6e4e2d2d-acd4-41a9-ae4e-2d4511cb4774",
    "67435855-e266-4f4f-b5bb-f860524b7b46",
    "99b19d1f-5afd-47aa-a244-ba8f01e0d815",
  ],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE379A01028", securityName: "ITC HOTELS LIMITED",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 9800, cost: 1996618, netProceeds: 1423985.8833465576,
  fillCount: 82,
  holdingIds: [
    "bbafc419-a04d-46e1-b1ad-0272d4f364d5",
    "71d0d433-a40c-42a3-8dbf-ed694e57d7c5",
    "7ed32d17-f553-46b4-ae09-ea2ab930fbe2",
  ],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE683A01023", securityName: "THE SOUTH INDIAN BANK LTD.",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 32500, cost: 991391.0625, netProceeds: 1124695.0482711792,
  fillCount: 89,
  holdingIds: ["6a235344-3469-43bc-bdc9-89191511fceb"],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE602A01031", securityName: "PCBL CHEMICAL LIMITED",
  purchaseDate: "2025-06-12",
  reportedPurchasePrice: 408.61, reportedSalePrice: 232.34,
  purchaseCashBasis: "REPORTED_UNIT_PRICE",
  previousStatementCost: 1021530,
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 2500, cost: 1021525, netProceeds: 580852.7613372803,
  fillCount: 98,
  holdingIds: ["09d11e13-95a4-4cf6-afdf-6015b5fc46cf"],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE485C01029", securityName: "IOL CHEMICALS & PHARMACEUTICALS LTD.",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 28500, cost: 1942111.75, netProceeds: 2195195.7486572266,
  fillCount: 166,
  holdingIds: ["79b58ef8-2259-466d-8286-e5aaaa87663d"],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE244B01030", securityName: "PATEL ENGINEERING LTD.",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 55225, cost: 2233576, netProceeds: 1326723.931640625,
  fillCount: 4,
  holdingIds: ["ea24c1b0-bd3b-4385-a892-53d41782fd7a"],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE003A01024", securityName: "SIEMENS LIMITED",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 1010, cost: 2986489.25, netProceeds: 3046920.6416015625,
  fillCount: 102,
  holdingIds: ["7ee06365-4365-46a5-a422-734d89afd3ee"],
}, {
  ...sgClosedScope,
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  isin: "INE256A01028", securityName: "ZEE ENTERTAINMENT ENTERPRISES LIMITED",
  noteId: "70fc81c7-d3cc-4222-8c97-46dec28cc64e",
  saleDate: "2026-03-24",
  quantity: 7400, cost: 998275.5625, netProceeds: 515984.1267089844,
  fillCount: 32,
  holdingIds: ["ca2b4261-edd2-45ef-8ba0-7dacd476c7d2"],
}];
type Row = Record<string, any>;
export const astecIrbReview = {
  ...sgClosedScope,
  entityId: "a69d4f6d-3478-46af-8eee-2305f007e618",
  isin: "INE183W23014",
  holdingIds: [
    "21eca11a-7d1a-4938-8ec1-797e89dbc237",
    "959e0cdb-ee9d-4efa-b6fa-c9bc406f1f39",
    "bc5a2239-a2b6-4385-b338-58d5e3985f30",
    "b1c962be-1960-4482-b6b2-e4fa89143c07",
  ],
  notes: [
    { id: "41c89a9b-ccb3-4447-bdbe-451ad7dd568e", action: "BUY", date: "2026-05-25", count: 40, units: 94949, cash: 5750158.944278717 },
    { id: "6656e306-b12d-4c46-911d-c6cd549f908a", action: "BUY", date: "2026-05-27", count: 15, units: 70051, cash: 4242323.658203125 },
    { id: "5aaffc74-ceb8-4b5c-8a10-6794581785b2", action: "SELL", date: "2026-09-15", count: 1059, units: 142770, cash: 9127537.454051971 },
    { id: "c739e4d8-c8ec-4008-b142-f3ef61d6f3fd", action: "SELL", date: "2026-09-17", count: 89, units: 22230, cash: 1415760.430644989 },
  ],
};
const owned = (row: Row, review: typeof sgClosedScope) => row.tenantId === review.tenantId
  && row.portfolioId === review.portfolioId && row.entityId === review.entityId
  && row.currency === review.currency;
/** Current-holdings views only: retain these source rows in statement/audit APIs. */
export function isReviewedClosedAstecIrbHolding(row: Row, tenantId: string) {
  return tenantId === astecIrbReview.tenantId && row.entityId === astecIrbReview.entityId
    && astecIrbReview.holdingIds.includes(row.positionId || row.id);
}
/** Match the existing exit-marker policy so all holding readers retain zero ownership. */
export function reviewedClosedAstecIrbHolding<T extends Row>(row: T): T {
  if (!isReviewedClosedAstecIrbHolding(row, astecIrbReview.tenantId)
    || (row.tenantId && row.tenantId !== astecIrbReview.tenantId)
    || (row.portfolioId && row.portfolioId !== astecIrbReview.portfolioId)
    || (row.isin && row.isin !== astecIrbReview.isin)
    || (row.currency && row.currency !== astecIrbReview.currency)) return row;
  return { ...row, quantity: 0, currentValue: 0, purchaseValue: 0, avgCost: 0,
    rawRowJson: { ...row.rawRowJson, __removedDirectStock: true },
    reviewedExitReason: "User-approved Astec IRB: all 165,000 units sold; original snapshot and broker history retained." };
}
const source = (row: Row, review: typeof sgClosedScope) => owned(row, review) && row.contractNoteImportId === review.noteId
  && row.isin === review.isin;
export function reviewedSgOpeningForRows(rows: Row[]) {
  const review = sgClosedReviews.find(review => rows.length === review.fillCount && rows.every(row => source(row, review)));
  if (!review || new Set(rows.map(row => row.id)).size !== review.fillCount
    || !rows.every(row => row.action === "SELL" && row.tradeDate === review.saleDate)
    || rows.reduce((sum, row) => sum + Number(row.quantity), 0) !== review.quantity
    || Math.abs(rows.reduce((sum, row) => sum + Math.fround(Number(row.amount)), 0) - review.netProceeds) > 0.02)
    return null;
  return { quantity: review.quantity, cost: review.cost, purchaseDate: review.purchaseDate,
    // SG Mart's retained opening statement is dated 8 March 2026. Unknown
    // purchase dates cannot establish a position before that statement.
    asOfDate: [sgClosedScope.isin, "INE095N01031", "INE379A01028"].includes(review.isin)
      ? "2026-03-08" : review.purchaseDate,
    ...("purchaseCashBasis" in review ? {
      purchaseCashBasis: review.purchaseCashBasis,
      reportedPurchasePrice: review.reportedPurchasePrice,
      reportedSalePrice: review.reportedSalePrice,
      previousStatementCost: review.previousStatementCost,
    } : {}),
    sourceHoldingIds: review.holdingIds };
}

export function projectReviewedClosedSgHistory<T extends Row>(rows: T[]): T[] {
  const irbRows = rows.filter(row => owned(row, astecIrbReview) && row.isin === astecIrbReview.isin
    && astecIrbReview.notes.some(note => note.id === row.contractNoteImportId));
  const irbComplete = astecIrbReview.notes.every(note => {
    const fills = irbRows.filter(row => row.contractNoteImportId === note.id);
    return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
      && fills.every(row => row.action === note.action && row.tradeDate === note.date
        && !row.reversalOfTransactionId && !row.correctionOfTransactionId
        && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.amount))
      && fills.reduce((sum, row) => sum + Number(row.quantity), 0) === note.units
      && Math.abs(fills.reduce((sum, row) => sum + Math.fround(Number(row.amount)), 0) - note.cash) < 0.02;
  });
  const irbIds = new Set(irbRows.map(row => row.id));
  const reviews = new Map(sgClosedReviews.map(review =>
    [review, reviewedSgOpeningForRows(rows.filter(row => source(row, review)))]));
  return rows.map(row => {
    if (irbIds.has(row.id) && owned(row, astecIrbReview) && row.isin === astecIrbReview.isin) return {
      ...row, positionLinkHistorical: irbComplete, positionLinkBlocked: !irbComplete,
      positionLinkSourceMissing: !irbComplete,
      positionHistoryKey: `reviewed-closed:${astecIrbReview.portfolioId}:${astecIrbReview.entityId}:${astecIrbReview.isin}`,
      positionLinkReason: irbComplete
        ? "Approved Astec IRB history: 165,000 units bought and fully sold; original dated broker cash flows retained."
        : "Protected Astec IRB broker evidence differs from the approved history; explicit review is required.",
    };
    const review = sgClosedReviews.find(review => source(row, review));
    if (!review) return row;
    const complete = reviews.get(review);
    return {
    ...row, positionLinkHistorical: !!complete,
    ...(!complete ? { positionLinkBlocked: true } : {}),
    positionHistoryKey: `reviewed-closed:${review.portfolioId}:${review.entityId}:${review.isin}`,
    positionLinkReason: complete
      ? `Approved ${review.quantity.toLocaleString("en-IN")}-share opening position fully sold. ${review.purchaseDate
        ? `User-confirmed purchase date: ${review.purchaseDate}; ${"purchaseCashBasis" in review
          ? "shares × reported purchase price supplies cash; separate charges were not supplied."
          : "saved opening cost supplies the dated cash flow."}`
        : "Purchase date is unavailable; no purchase cash flow was created."}`
      : "Protected broker evidence differs from the accepted sale; explicit review is required.",
    };
  });
}

/** Only complete, unchanged approved exits can be confirmed without replay. */
export function reviewedClosedTransactionIds(rows: Row[]): Set<string> {
  return new Set(projectReviewedClosedSgHistory(rows)
    .filter(row => row.positionLinkHistorical && !row.positionLinkBlocked
      && String(row.positionHistoryKey || "").startsWith("reviewed-closed:"))
    .map(row => row.id));
}

export function reviewedSgMutationBlocked(row: Row, kind: "create" | "update" | "delete") {
  if (owned(row, astecIrbReview) && (row.isin === astecIrbReview.isin
    || astecIrbReview.holdingIds.includes(row.appliedHoldingId))) {
    if (kind !== "create" && astecIrbReview.notes.some(note => note.id === row.contractNoteImportId)) return true;
    if (kind === "create" && row.tradeDate && row.tradeDate <= astecIrbReview.throughDate) return true;
  }
  if (kind !== "create") return sgClosedReviews.some(review => source(row, review));
  return sgClosedReviews.some(review => owned(row, review) && row.tradeDate && row.tradeDate <= review.throughDate
    && (row.isin === review.isin || review.holdingIds.includes(row.appliedHoldingId)));
}
export function reviewedSgPositionMutationBlocked(tenantId: string, holding: Row, changes: Row) {
  if (![...sgClosedReviews, astecIrbReview].some(review => tenantId === review.tenantId
    && review.holdingIds.includes(holding.positionId || holding.id))) return false;
  return ["entityId", "companyName", "currency", "accountId", "isin", "ticker", "securityId",
    "positionId", "quantity", "purchaseValue", "avgCost", "purchaseDate", "rawRowJson"]
    .some(key => key in changes && JSON.stringify(changes[key] ?? null) !== JSON.stringify(holding[key] ?? null));
}
