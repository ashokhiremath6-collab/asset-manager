export interface Entity {
  id: string;
  name: string;
}

export const CANONICAL_ENTITIES: Entity[] = [
  { id: "ashok-hiremath", name: "Ashok Hiremath" },
  { id: "chitra-hiremath", name: "Chitra Hiremath" },
  { id: "cellular-trust", name: "Cellular Trust" },
  { id: "cosmos-family-trust", name: "Cosmos Family Trust" },
  { id: "astec-crop-care", name: "Astec Crop Care Pvt Ltd" },
];

export interface Snapshot {
  id: string;
  asOfDate: string;
  sourceName: string;
  createdAt: string;
  holdings: Holding[];
  totalValue?: number;
}

export interface Holding {
  id: string;
  entityId: string;
  companyName: string;
  ticker?: string;
  exchange?: string;
  market?: string; // 'India' | 'US' | 'Global'
  currency?: string;
  quantity: number;
  lotSize?: number;
  avgCost?: number;
  allocationPct?: number;
  purchaseValue?: number;
  marketPrice?: number;
  currentValue?: number;
  gainValue?: number;
  gainPct?: number;
  needsReview: boolean;
  rawHoldingText: string;
}

export interface Company {
  id: string;
  name: string;
  ticker?: string;
  exchange?: string;
  market?: string;
  sector?: string;
  dossier: CompanyDossier;
}

export interface CompanyDossier {
  metrics?: CompanyMetrics;
  news: NewsItem[];
  thesis?: Thesis;
  catalysts: Catalyst[];
  triggers: Trigger[];
  decisions: Decision[];
}

export interface CompanyMetrics {
  marketCap?: number;
  peRatio?: number;
  pbRatio?: number;
  evEbitda?: number;
  roe?: number;
  roce?: number;
  profitMargins?: number;
  revenueGrowth?: number;
  asOf: string;
}

export interface NewsItem {
  id: string;
  title: string;
  source: string;
  publishedAt: string;
  url: string;
}

export interface Thesis {
  mainThesis: string;
  bullCase?: string;
  bearCase?: string;
  risks: string[]; // Simple list for MVP
}

export interface Catalyst {
  id: string;
  date?: string;
  description: string;
  impact?: 'Low' | 'Medium' | 'High';
  confidence?: number; // 1-5
  status: 'Pending' | 'Occurred' | 'Invalidated';
}

export interface Trigger {
  id: string;
  condition: string;
  rationale: string;
  type: 'Add' | 'Trim' | 'Exit' | 'Review';
}

export interface Decision {
  id: string;
  date: string;
  type: 'Watch' | 'Initiate' | 'Add' | 'Trim' | 'Exit' | 'Hold-Review';
  rationale: string;
  confidence: number; // 1-5
  sizing?: 'Small' | 'Medium' | 'Large';
  whatCouldGoWrong?: string;
  reviewDate?: string;
  outcomeNotes?: string;
}

export interface OpportunityTheme {
  id: string;
  name: string;
  geography: string;
  description: string;
  indicators: string[];
  companies: ThemeCompany[];
}

export interface ThemeCompany {
  id: string;
  name: string;
  ticker: string;
  relevanceScore: number; // 0-100
  rationale: string;
  metrics?: {
    quality?: number; // 0-10
    growth?: number; // 0-10
    valuation?: number; // 0-10
  };
}
