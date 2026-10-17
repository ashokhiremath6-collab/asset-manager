/** Explicitly requested reclassification; missing market prices alone are not a classification rule. */
export const canMoveStockToPrivateInvestment = (name: string) =>
  name.trim().replace(/\s+/g, " ").toUpperCase() === "JAGRUTI REHAB CENTRE";

export type StockPrivateInvestmentMovePreview = {
  holdingId: string;
  reviewToken: string;
  name: string;
  entityName: string;
  entityId: string | null;
  currency: string;
  quantity: number;
  avgCost: number | null;
  marketPrice: number | null;
  purchaseValue: number;
  currentValue: number;
  purchaseDate: string | null;
  valuationDate: string;
  cashFlowCount: number;
  valuationCount: number;
};
