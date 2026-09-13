export interface IntelligenceResult {
  question: string;
  answer: string;
  responseKind?: "coverage" | "calculation";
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