// Request parsing/validation for POST /api/forecast/:ticker/ai-analysis.
// Extracted from routes.ts so the validation paths (transcript-only
// submissions, allowlist rejection, empty-text 422, date sanitization)
// are unit-testable without spinning up the full server.

import { fetchExchangePdf } from "./exchange-pdf";
import { extractPdfText } from "./concall-summary";

export const NOTES_MIN_CHARS = 20;
export const NOTES_MAX_CHARS = 30000;

export type ParsedAiAnalysisRequest =
  | {
      ok: true;
      notes: string;
      transcriptUrl: string;
      transcriptDate: string | null;
    }
  | { ok: false; status: number; error: string };

/** Sanitize a user-supplied transcript date label: trim, cap length, strip
 *  anything outside word chars, whitespace and common date punctuation. */
export function sanitizeTranscriptDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return raw.trim().slice(0, 40).replace(/[^\w\s.,'/-]/g, "");
}

export function parseAiAnalysisRequest(body: any, hasUploadedTranscript = false): ParsedAiAnalysisRequest {
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const transcriptUrl = typeof body?.transcriptUrl === "string" ? body.transcriptUrl.trim() : "";
  const transcriptDate = sanitizeTranscriptDate(body?.transcriptDate);
  if (!transcriptUrl && !hasUploadedTranscript && notes.length < NOTES_MIN_CHARS) {
    return {
      ok: false,
      status: 400,
      error: "Please provide your research notes (at least a few sentences), or attach a concall transcript.",
    };
  }
  if (notes.length > NOTES_MAX_CHARS) {
    return {
      ok: false,
      status: 400,
      error: "Research notes too long (max ~30,000 characters). Please trim to the key points.",
    };
  }
  return { ok: true, notes, transcriptUrl, transcriptDate };
}

export type TranscriptResult =
  | { ok: true; transcript: { date?: string | null; text: string } }
  | { ok: false; status: 422; error: string };

export interface TranscriptDeps {
  fetchPdf: (url: string) => Promise<Buffer>;
  extractText: (buf: Buffer) => Promise<string>;
}

const defaultDeps: TranscriptDeps = { fetchPdf: fetchExchangePdf, extractText: extractPdfText };

/** Fetch + extract an exchange-hosted transcript PDF. Never throws: every
 *  failure surfaces as a 422 with an actionable message so it cannot be
 *  silently swallowed upstream. */
export async function loadTranscript(
  transcriptUrl: string,
  transcriptDate: string | null,
  deps: TranscriptDeps = defaultDeps,
): Promise<TranscriptResult> {
  try {
    const pdf = await deps.fetchPdf(transcriptUrl); // validates host allowlist internally
    const text = (await deps.extractText(pdf)).trim();
    if (!text) {
      return {
        ok: false,
        status: 422,
        error: "Transcript PDF contains no extractable text (likely a scanned document). Paste the key takeaways into the notes instead.",
      };
    }
    return { ok: true, transcript: { date: transcriptDate, text } };
  } catch (e: any) {
    return {
      ok: false,
      status: 422,
      error: `Could not fetch the transcript PDF: ${e?.message || "download failed"}. You can paste the key takeaways into the notes instead.`,
    };
  }
}
