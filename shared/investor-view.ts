export const INVESTOR_CATEGORIES = [
  "Equity Mutual Funds", "Equity ETFs", "Direct Stocks", "Private Investments",
  "PMS", "Private Equity", "Promoter Investments", "IIFL", "Alternatives",
  "Bank Cash", "Debt Funds", "Fixed Income", "LRS", "Insurance Policies",
  "My Portfolio", "Real Estate", "Short Term Funds",
] as const;
export type InvestorCategory = typeof INVESTOR_CATEGORIES[number];
export type InvestorPosition = {
  id: string;
  name: string;
  category: InvestorCategory;
  section: string;
  currency: string;
  quantity: number | null;
  purchaseValue: number | null;
  currentValue: number | null;
  purchaseDate: string | null;
  valuationDate: string | null;
  reportedXirr: number | null;
  valuationBasis: string;
};
export type InvestorView = {
  label: string; preview: boolean; status: string;
  positions: InvestorPosition[];
  categories: InvestorCategory[];
  notice: string;
};