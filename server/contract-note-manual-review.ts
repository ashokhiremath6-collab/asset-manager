import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import type { ContractNoteParseResult } from "./contract-note-parser";
import { MAX_CONTRACT_NOTE_REVIEW_ROWS } from "../shared/contract-note-review-request";

const positive = z.number().finite().positive();
export const manualNoteReviewSchema = z.object({
  noteNumber: z.string().trim().min(1).max(100),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
      value <= new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }, "Enter a valid trade date, not in the future."),
  broker: z.string().trim().min(1).max(200),
  clientName: z.string().trim().min(1).max(200),
  accepted: z.literal(true),
  trades: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    isin: z.string().trim().toUpperCase().regex(/^IN[A-Z0-9]{10}$/),
    exchange: z.enum(["NSE", "BSE"]),
    action: z.enum(["BUY", "SELL"]),
    quantity: positive,
    price: positive,
    netAmount: positive,
    tradeId: z.string().trim().min(1).max(100),
  })).min(1).max(MAX_CONTRACT_NOTE_REVIEW_ROWS).superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const key = `${row.exchange}:${row.tradeId}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index, "tradeId"], message: "Enter each broker trade ID only once per exchange." });
      seen.add(key);
    });
  }),
});

/** Manual transcription is never represented as a verified broker extraction. */
export function buildManualNoteReview(input: unknown, file: { buffer: Buffer; originalname: string; mimetype: string }): ContractNoteParseResult {
  const data = manualNoteReviewSchema.parse(input);
  const fileHash = createHash("sha256").update(file.buffer).digest("hex");
  return {
    broker: data.broker, noteNumber: data.noteNumber, tradeDate: data.tradeDate,
    clientName: data.clientName,
    trades: data.trades.map((row, index) => ({
      ...row, originalName: row.name, originalEntityName: data.clientName,
      rowId: createHash("sha256").update(`${fileHash}:manual:${index + 1}:${JSON.stringify(row)}`).digest("hex"), sourceRowOrdinal: index + 1,
      needsReview: true, summaryVerified: false, confidence: null,
      reviewReasons: ["User-entered from the original document; not automatically verified."],
      rawSourceText: JSON.stringify(row),
    })),
    equitySummary: [], summaryReconciliationComplete: null, summaryReconciliationIssues: [],
    warnings: ["User-entered figures. Check every fill against the original note, select the investor and review before saving. The original file will be retained; automatic extraction has not verified these figures."],
    fileHash, parserVersion: "manual-review-1", sourceFormat: "unknown",
    documentType: "USER_ENTERED", documentConfidence: null, rawTextDigest: null,
    sourceMetadata: {
      entryMethod: "USER_TRANSCRIBED", extractionComplete: false,
      parsedHeader: { clientName: data.clientName, noteNumber: data.noteNumber, tradeDate: data.tradeDate },
      manualAcceptance: { accepted: true, acceptedAt: new Date().toISOString() },
      originalDocument: {
        fileName: file.originalname, mimeType: file.mimetype, size: file.buffer.length,
        sha256: fileHash, encoding: "gzip-base64", data: gzipSync(file.buffer).toString("base64"),
      },
    },
  };
}

export function readManualNoteSource(metadata: Record<string, any> | null | undefined) {
  const source = metadata?.originalDocument;
  if (!source || source.encoding !== "gzip-base64" || typeof source.data !== "string") return null;
  const buffer = gunzipSync(Buffer.from(source.data, "base64"), { maxOutputLength: 20 * 1024 * 1024 });
  if (createHash("sha256").update(buffer).digest("hex") !== source.sha256) throw new Error("Source integrity check failed.");
  return { buffer, fileName: String(source.fileName) };
}

export function manualNotePreview(result: ContractNoteParseResult): ContractNoteParseResult {
  const { originalDocument, ...metadata } = result.sourceMetadata;
  return { ...result, sourceMetadata: { ...metadata, ...(originalDocument ? { sourceDocumentRetained: true } : {}) } };
}
