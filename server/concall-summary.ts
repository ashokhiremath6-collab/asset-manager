// In-app concall (earnings/investor call) summaries.
//
// Primary/auto source: Screener.in's own concall summary (behind Screener login).
// BSE blocks datacenter/server downloads of the raw transcript PDFs, so we cannot
// fetch those server-side. Screener, however, publishes a structured summary per
// concall which we can retrieve with the user's Screener session cookie.
//
// Fallback: the user downloads the transcript in their own browser and uploads the
// PDF here; we extract the text and ask Claude (via Replit AI Integrations) for a
// structured, investor-focused summary.
import Anthropic from "@anthropic-ai/sdk";
import { PDFParse } from "pdf-parse";

const anthropic = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
});

// Summaries are expensive/stable; cache in memory per source URL.
const CACHE = new Map<string, { summary: string; at: number }>();
const TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CHARS = 120000; // cap transcript length sent to the model
const MAX_CACHE_ENTRIES = 200; // bound memory; evict oldest insertion when exceeded

function cacheGet(key: string): string | null {
  const c = CACHE.get(key);
  if (c && Date.now() - c.at < TTL_MS) return c.summary;
  return null;
}
function cacheSet(key: string, summary: string) {
  CACHE.set(key, { summary, at: Date.now() });
  if (CACHE.size > MAX_CACHE_ENTRIES) {
    const oldest = CACHE.keys().next().value;
    if (oldest !== undefined) CACHE.delete(oldest);
  }
}

function err(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

// ─────────────────────────────────────────────────────────────────────────────
// Screener concall summary (auto path)
// ─────────────────────────────────────────────────────────────────────────────

// Only Screener's own concall-summary endpoint is allowed, to prevent SSRF via a
// caller-supplied URL.
export function isScreenerSummaryUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      u.hostname === "www.screener.in" &&
      /^\/concalls\/summary\/\d+\/?$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}

function screenerCookieHeader(): string | null {
  const raw = (process.env.SCREENER_SESSION_COOKIE || "").trim();
  if (!raw) return null;
  // Accept either a bare sessionid value or a full "name=value; ..." cookie string.
  return raw.includes("=") ? raw : `sessionid=${raw}`;
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'",
  "&apos;": "'", "&nbsp;": " ", "&rsquo;": "\u2019", "&lsquo;": "\u2018",
  "&ldquo;": "\u201C", "&rdquo;": "\u201D", "&ndash;": "\u2013", "&mdash;": "\u2014",
  "&hellip;": "\u2026", "&bull;": "\u2022",
};
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&[a-zA-Z]+;/g, (m) => HTML_ENTITIES[m] ?? m);
}

// Convert Screener's summary HTML (h2/h3, ul/li, strong, p, hr, tables) into the
// lightweight markdown that the client's MiniMarkdown renderer understands
// (# headings, - bullets, **bold**).
function htmlToMarkdown(html: string): string {
  let s = html;
  s = s.replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, "");
  // Headings
  s = s.replace(/<\s*h1[^>]*>/gi, "\n## ").replace(/<\s*h2[^>]*>/gi, "\n## ");
  s = s.replace(/<\s*h3[^>]*>/gi, "\n### ").replace(/<\s*h4[^>]*>/gi, "\n#### ");
  s = s.replace(/<\/\s*h[1-6]\s*>/gi, "\n");
  // Bold (MiniMarkdown supports **bold** only; strip em/i to plain text so stray
  // single asterisks don't render literally).
  s = s.replace(/<\s*(strong|b)\s*>/gi, "**").replace(/<\/\s*(strong|b)\s*>/gi, "**");
  s = s.replace(/<\/?\s*(em|i)\s*>/gi, "");
  // Lists
  s = s.replace(/<\s*li[^>]*>/gi, "\n- ").replace(/<\/\s*li\s*>/gi, "");
  s = s.replace(/<\/?\s*(ul|ol)[^>]*>/gi, "\n");
  // Tables → degrade to plain lines
  s = s.replace(/<\/\s*tr\s*>/gi, "\n").replace(/<\s*t[dh][^>]*>/gi, " ").replace(/<\/\s*t[dh]\s*>/gi, " ");
  // Paragraphs / breaks / rules
  s = s.replace(/<\s*br\s*\/?>/gi, "\n");
  s = s.replace(/<\s*p[^>]*>/gi, "\n").replace(/<\/\s*p\s*>/gi, "\n");
  s = s.replace(/<\s*hr\s*\/?>/gi, "\n\n");
  // Strip any remaining tags
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  // Tidy whitespace WITHOUT touching ** markers (spaces between adjacent bold spans
  // must be preserved). Collapse runs of spaces, trim trailing spaces, cap blanks.
  s = s.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

export async function fetchScreenerConcallSummary(
  summaryUrl: string,
): Promise<{ summary: string; source: "screener"; cached: boolean }> {
  const cached = cacheGet(summaryUrl);
  if (cached) return { summary: cached, source: "screener", cached: true };

  const cookie = screenerCookieHeader();
  if (!cookie) {
    throw err(
      "Screener session cookie is not configured, so the automatic summary is unavailable.",
      "SCREENER_NO_COOKIE",
    );
  }

  let html = "";
  let status = 0;
  try {
    const res = await fetch(summaryUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "X-Requested-With": "XMLHttpRequest",
        Referer: "https://www.screener.in/",
        Cookie: cookie,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    status = res.status;
    html = await res.text();
  } catch (e: any) {
    throw err(`Could not reach Screener (${e?.message || "network error"}).`, "SCREENER_FETCH_FAILED");
  }

  if (status === 404) throw err("Screener has no summary for this concall.", "SCREENER_EMPTY");
  if (status >= 500) throw err("Screener is temporarily unavailable. Please try again.", "SCREENER_FETCH_FAILED");

  // Logged-out / expired sessions get a "Register" page instead of the summary.
  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (!articleMatch) {
    if (/Register\s*-\s*Screener|\bLogin\b|\/login\//i.test(html)) {
      throw err(
        "Screener didn't accept the saved session (it may have expired). Refresh the Screener cookie, or upload the transcript to summarize it.",
        "SCREENER_GATED",
      );
    }
    throw err("Screener returned no summary for this concall.", "SCREENER_EMPTY");
  }

  const md = htmlToMarkdown(articleMatch[1]);
  if (!md || md.length < 40) throw err("Screener returned an empty summary for this concall.", "SCREENER_EMPTY");

  cacheSet(summaryUrl, md);
  return { summary: md, source: "screener", cached: false };
}

// ─────────────────────────────────────────────────────────────────────────────
// Claude summary of an uploaded transcript PDF (fallback path)
// ─────────────────────────────────────────────────────────────────────────────

export async function extractPdfText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buf, verbosity: 0 } as any);
  try {
    const r = await parser.getText();
    return r.text || "";
  } finally {
    await parser.destroy();
  }
}

async function summarizeTranscriptText(text: string, meta?: { company?: string; date?: string }): Promise<string> {
  let t = text;
  if (t.length > MAX_CHARS) t = t.slice(0, MAX_CHARS);

  const header =
    meta?.company || meta?.date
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
${t}
"""`;

  const msg = await anthropic.messages.create({
    model: "claude-sonnet-4-6",
    max_completion_tokens: 8192,
    messages: [{ role: "user", content: prompt }],
  });

  const first = msg.content[0];
  const summary = first && first.type === "text" ? first.text.trim() : "";
  if (!summary) throw new Error("The AI returned an empty summary. Please try again.");
  return summary;
}

export async function summarizeUploadedTranscript(
  buf: Buffer,
  meta?: { company?: string; date?: string },
): Promise<{ summary: string; source: "claude"; cached: boolean }> {
  if (buf.length < 5 || buf.slice(0, 5).toString("latin1") !== "%PDF-") {
    throw err("That file isn't a PDF. Please upload the transcript PDF.", "NOT_PDF");
  }
  const text = await extractPdfText(buf);
  if (!text || text.trim().length < 200) {
    throw err(
      "Could not extract readable text from this transcript (it may be a scanned image).",
      "NO_TEXT",
    );
  }
  const summary = await summarizeTranscriptText(text, meta);
  return { summary, source: "claude", cached: false };
}
