// In-app AI summary of concall (earnings/investor call) transcripts using Claude
// via Replit AI Integrations. Fetches the transcript PDF from the exchange, extracts
// text, and asks Claude for a structured, investor-focused summary.
import Anthropic from "@anthropic-ai/sdk";
import { PDFParse } from "pdf-parse";
import { fetchExchangePdf } from "./exchange-pdf";

const anthropic = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
});

// Summaries are deterministic-ish and expensive; cache per transcript URL in memory.
const CACHE = new Map<string, { summary: string; at: number }>();
const TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CHARS = 120000; // cap transcript length sent to the model
const MAX_CACHE_ENTRIES = 200; // bound memory; evict oldest insertion when exceeded

async function extractPdfText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buf, verbosity: 0 } as any);
  try {
    const r = await parser.getText();
    return r.text || "";
  } finally {
    await parser.destroy();
  }
}

export async function generateConcallSummary(
  url: string,
  meta?: { company?: string; date?: string },
): Promise<{ summary: string; cached: boolean }> {
  const cached = CACHE.get(url);
  if (cached && Date.now() - cached.at < TTL_MS) {
    return { summary: cached.summary, cached: true };
  }

  const buf = await fetchExchangePdf(url);
  let text = await extractPdfText(buf);
  if (!text || text.trim().length < 200) {
    throw Object.assign(new Error("Could not extract readable text from this transcript (it may be a scanned image)."), { code: "NO_TEXT" });
  }
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS);

  const header = meta?.company || meta?.date
    ? `Company: ${meta?.company || "—"}\nCall date: ${meta?.date || "—"}\n\n`
    : "";

  const prompt = `You are an experienced equity research analyst. Summarize the following earnings / investor conference call transcript for a professional investor. Be concise, specific, and use ONLY information present in the transcript — never invent figures.

Return GitHub-flavored markdown using exactly these section headings:
## TL;DR
(3-4 crisp bullets capturing the most important takeaways)
## Key Financial Highlights
(revenue, margins, profit, segment numbers actually mentioned)
## Guidance & Outlook
## Growth Drivers & Positives
## Risks & Concerns
## Notable Management Commentary
(1-3 short paraphrased points; include a brief direct quote only if impactful)
## Analyst Q&A Themes

If a section has no material content in the transcript, write "—" under it.

${header}Transcript:
"""
${text}
"""`;

  const msg = await anthropic.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 8192,
    messages: [{ role: "user", content: prompt }],
  });

  const first = msg.content[0];
  const summary = first && first.type === "text" ? first.text.trim() : "";
  if (!summary) throw new Error("The AI returned an empty summary. Please try again.");

  CACHE.set(url, { summary, at: Date.now() });
  if (CACHE.size > MAX_CACHE_ENTRIES) {
    const oldest = CACHE.keys().next().value;
    if (oldest !== undefined) CACHE.delete(oldest);
  }
  return { summary, cached: false };
}
