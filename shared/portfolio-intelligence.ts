export interface IntelligenceResult {
  question: string;
  answer: string;
  responseKind?: "coverage" | "calculation" | "conversation";
  conversationId?: string;
  calculations?: IntelligenceResult[];
  schemeCalculations?: Array<{
    sourceId: string; requestedOpeningDate: string; requestedClosingDate: string;
    rows: Array<{
      name: string; status: string; reason?: string;
      openingDate?: string; closingDate?: string; totalReturnPct?: number;
      annualizedReturnPct?: number | null; closingLagDays?: number;
    }>;
  }>;
  sources?: Array<{ id: string; label: string; href: string }>;
  startDate: string;
  endDate: string;
  requestedStartDate?: string;
  requestedEndDate?: string;
  notes: string[];
  rows: Array<{
    name: string; currency: string; xirr: number | null;
    opening: number | null; closing: number | null;
    invested: number; withdrawn: number; status: string;
    reasons: string[]; href: string; rank?: string;
  }>;
}