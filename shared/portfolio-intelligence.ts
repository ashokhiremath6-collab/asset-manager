export interface IntelligenceResult {
  question: string;
  answer: string;
  responseKind?: "coverage" | "calculation" | "conversation";
  conversationId?: string;
  calculations?: IntelligenceResult[];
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