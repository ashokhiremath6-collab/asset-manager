import { z } from "zod";

// One bounded capacity for the whole review path, not a separate smaller
// confirmation limit after a large note has already been parsed.
export const MAX_CONTRACT_NOTE_REVIEW_ROWS = 10_000;
export const CONTRACT_NOTE_ROW_LIMIT_MESSAGE = "Contract-note review supports up to 10,000 trades per note.";
const rowId = z.string().regex(/^[a-f0-9]{64}$/i);
const rowIds = z.array(rowId).max(MAX_CONTRACT_NOTE_REVIEW_ROWS, CONTRACT_NOTE_ROW_LIMIT_MESSAGE);
const reviewFields = {
  parseSessionId: z.string().uuid(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bucket: z.enum(["PROMOTER", "IIFL", "STF"]).optional(),
  portfolioId: z.string().trim().min(1).max(100).optional(),
  entityName: z.string().trim().max(200).nullish(),
};

export const contractNoteReconciliationRequestSchema = z.object({
  ...reviewFields,
  selectedRowIds: rowIds.optional(),
});

export const contractNoteImportRequestSchema = z.object({
  ...reviewFields,
  noteNumber: z.string().trim().min(1).max(100).optional(),
  selectedRowIds: rowIds.min(1),
  reviewedRowIds: rowIds.default([]),
  holdingLinks: z.array(z.object({
    rowId,
    holdingId: z.string().uuid(),
  })).max(MAX_CONTRACT_NOTE_REVIEW_ROWS, CONTRACT_NOTE_ROW_LIMIT_MESSAGE).default([]),
});

export function contractNoteRequestError(error: z.ZodError, fallback: string): string {
  return error.issues.some(issue => issue.message === CONTRACT_NOTE_ROW_LIMIT_MESSAGE)
    ? CONTRACT_NOTE_ROW_LIMIT_MESSAGE : fallback;
}

// These choices bind existing records, not client-supplied sale economics.
// remainingQuantity is allowed only for an explicitly reviewed value-only
// alternative whose original statement did not preserve its unit balance.
export const holdingSourceSelectionsSchema = z.array(z.object({
  key: z.string().min(1).max(300),
  holdingId: z.string().uuid(),
  family: z.enum(["equity_holding", "equity_line"]),
  remainingQuantity: z.number().finite().nonnegative().optional(),
}).strict()).max(MAX_CONTRACT_NOTE_REVIEW_ROWS).default([]);
export type HoldingSourceSelection = z.infer<typeof holdingSourceSelectionsSchema>[number];

export type HoldingSourceCandidate = {
  holdingId: string;
  family: "equity_holding" | "equity_line";
  name: string;
  location: string;
  quantity: number;
  valueOnly: boolean;
};
export type HoldingSourceReview = {
  key: string;
  name: string;
  soldQuantity: number;
  purchaseQuantity?: number;
  selectedHoldingId?: string;
  candidates: HoldingSourceCandidate[];
};