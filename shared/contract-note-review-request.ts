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
  bucket: z.enum(["PROMOTER", "IIFL"]).optional(),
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