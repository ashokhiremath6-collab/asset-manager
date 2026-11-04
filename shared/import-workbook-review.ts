/** Only editable, name-based previews. Signed bank/PMS/CAS/contract-note
 * readers retain their native source/reconciliation receipts. */
export const workbookReviewProfiles = {
  "/api/debt-funds/import-excel": { collection: "funds", name: "fundName", required: ["fundName", "investedAmount", "currentValue"], fields: ["fundName", "entityName", "investedAmount", "currentValue", "units", "nav", "schemeCode", "category", "subCategory", "purchaseDate"] },
  "/api/fixed-income/import-excel": { collection: "holdings", name: "instrumentName", required: ["instrumentName", "quantity", "currentValue"], fields: ["instrumentName", "isin", "instrumentType", "quantity", "faceValuePerUnit", "purchasePrice", "currentValue", "couponRate", "maturityDate", "issuer", "creditRating"] },
  "/api/private-investments/import-excel": { collection: "investments", name: "companyName", required: ["companyName", "amountInvested", "currentValuation"], fields: ["companyName", "entityName", "currency", "quantity", "avgCost", "marketPrice", "amountInvested", "currentValuation", "investmentDate", "instrumentType"] },
  "/api/private-equity/import": { collection: "funds", name: "fundName", required: ["fundName", "nav"], fields: ["fundName", "entityName", "currency", "fundManager", "strategy", "committedCapital", "calledCapital", "distributions", "nav", "investmentDate", "statementDate"] },
  "/api/real-estate/parse": { collection: "rows", name: "propertyName", required: ["propertyName", "purchasePrice", "currentValue"], fields: ["propertyName", "ownership", "address", "city", "propertyType", "purchaseDate", "purchasePrice", "currentValue", "notes"] },
} as const;
export const workbookProfile = (path: string) => workbookReviewProfiles[path as keyof typeof workbookReviewProfiles];
