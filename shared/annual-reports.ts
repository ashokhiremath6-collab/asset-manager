import { z } from "zod";

export const annualReportSections = {
  performance: "Business, segments & profitability",
  cash: "Cash generation & earnings quality",
  debt: "Debt, liquidity & commitments",
  capital: "Capital allocation & expansion",
  governance: "Audit, governance & related parties",
  outlook: "Management outlook & investment risks",
} as const;

export const annualFindingSchema = z.object({
  section: z.enum(["performance", "cash", "debt", "capital", "governance", "outlook"]),
  fact: z.string().min(1).max(1400),
  implication: z.string().min(1).max(1000),
  significance: z.number().int().min(1).max(5),
  tone: z.enum(["positive", "risk", "neutral"]),
  citations: z.array(z.object({
    page: z.number().int().positive(),
    quote: z.string().min(12).max(500),
  })).min(1).max(3),
});

export type AnnualFinding = z.infer<typeof annualFindingSchema>;
export type AnnualReportCandidate = { title: string; url: string; domain: string };
export type PreparedAnnualReport = {
  id: string;
  companyName: string;
  ticker: string | null;
  fileName: string;
  sourceUrl: string | null;
  sha256: string;
  pageCount: number;
  preview: Array<{ page: number; text: string }>;
  expiresAt: string;
};
export type AnnualReportAnalysis = {
  generatedAt: string;
  financialYear: string;
  reportedCompany: string | null;
  reportedPeriod: string | null;
  documentType: string | null;
  findings: AnnualFinding[];
  pagesRead: number[];
  totalPages: number;
  limitations: string[];
};
