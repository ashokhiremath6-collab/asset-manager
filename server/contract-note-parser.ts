import * as crypto from "node:crypto";
import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";
import { openai } from "./replit_integrations/image/client";

// ---------------------------------------------------------------------------
// Extended canonical trade shape
// ---------------------------------------------------------------------------

export interface ContractNoteTrade {
  name: string;             // normalized company / security name
  action: "BUY" | "SELL";
  quantity: number;
  price: number;            // per-share weighted-average price
  netAmount: number;        // net obligation/proceeds for this line

  // Source-preserving optional fields
  originalName?: string | null;         // verbatim name from source
  symbol?: string | null;               // NSE/BSE symbol if visible
  isin?: string | null;                 // ISIN if present
  exchange?: string | null;             // e.g. "NSE", "BSE"
  series?: string | null;               // e.g. "EQ", "BE"
  tradeId?: string | null;
  orderId?: string | null;
  charges?: number | null;              // proportional charges for this line
  originalEntityName?: string | null;
  rawSourceText?: string | null;        // verbatim source row text
  sourceRows?: string[];
  rawIdentifiers?: Record<string, unknown> | null;
  confidence?: number | null;           // 0..1 model confidence for this row
  reviewReasons?: string[];
  needsReview?: boolean;
  rowId?: string;
  sourceRowOrdinal?: number;
}

// ---------------------------------------------------------------------------
// Parse result
// ---------------------------------------------------------------------------

export interface ContractNoteParseResult {
  broker: string | null;
  noteNumber: string | null;
  tradeDate: string | null; // ISO YYYY-MM-DD
  clientName: string | null;
  trades: ContractNoteTrade[];
  warnings: string[];
  fileHash: string;
  parserVersion: string;
  sourceFormat: "pdf" | "csv" | "xlsx" | "xls" | "unknown";
  documentType: string | null;
  documentConfidence: number | null;
  rawTextDigest: string | null;
  sourceMetadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Parser version — bump when logic changes materially
// ---------------------------------------------------------------------------
const PARSER_VERSION = "3.1.0";

// ---------------------------------------------------------------------------
// LLM prompt — handles arbitrary broker layouts, preserves verbatim originals
// ---------------------------------------------------------------------------

const PROMPT = `You are a financial data extraction expert specializing in Indian broker trade confirmations.
You will receive raw text (or a row matrix) from a broker document. The layout, headings, and column names will vary across brokers — do NOT assume any fixed header names or column order.

Extract and return strict JSON with the following top-level fields:
- documentType: one of "CONTRACT_NOTE", "STATEMENT_OF_TRADES", "LEDGER", "ACCOUNT_STATEMENT", "UNKNOWN"
- documentConfidence: a number 0..1 representing your overall confidence that this document contains valid equity trade data
- broker: broker firm name (e.g. "Zerodha Broking Ltd") or null
- noteNumber: the contract note number / reference number (string) or null
- tradeDate: the trade date in ISO YYYY-MM-DD format or null
- clientName: the client/account holder name or null
- trades: array of trade objects (see below)

WHAT TO INCLUDE IN trades:
- Every direct cash equity fill and every plausible cash-equity candidate row.
- A row with BUY/SELL plus quantity and price is a candidate even when its ISIN, symbol, exchange, series, or security name is missing or unclear.
- Include one entry per fill row as found. Never aggregate fills.
- For each trade object extract ALL of the following that are visible; use null when not found:
  - originalName: VERBATIM security/company name exactly as it appears in the source
  - name: cleaned/normalized company name (proper casing, remove trailing punctuation)
  - symbol: NSE/BSE trading symbol if shown
  - isin: ISIN code (12 chars, starts with IN)
  - exchange: exchange name if shown (e.g. "NSE", "BSE")
  - series: series code if shown (e.g. "EQ", "BE")
  - tradeId: trade/deal number if shown
  - orderId: order number if shown
  - action: "BUY" or "SELL"
  - quantity: number of shares (positive)
  - price: trade price per share
  - netAmount: net amount for this fill; if not directly shown, use quantity × price (and set confidence lower)
  - charges: this fill's share of brokerage/taxes if separately itemized, else null
  - rawSourceText: verbatim original row text if identifiable
  - rawIdentifiers: object of any other ID-like fields (trade ref, settlement no, etc.)
  - confidence: 0..1 confidence that this is a valid equity trade row

WHAT TO SKIP (return nothing for these):
- F&O rows (futures, options, CE, PE suffixes)
- Currency / forex rows
- Commodity rows
- Mutual fund rows
- Corporate action rows (dividend, bonus, rights, split)
- Total / sub-total / grand-total summary rows
- Legal disclaimers, footer text, terms and conditions
- Rows that are clearly not trades (no BUY/SELL side or no quantity/price)

RULES:
1. Numbers must be plain numbers — no commas or currency symbols.
2. quantity and price are always positive; action carries direction.
3. If documentType is not CONTRACT_NOTE or STATEMENT_OF_TRADES, set documentConfidence < 0.5.
4. Preserve verbatim originals in originalName and rawSourceText even when name is cleaned.
5. Never silently drop a plausible trade row. When uncertain, include it with confidence < 0.5 so the user can review it.
6. Spreadsheet rows may start with a [Sheet!ROW_N] marker. Preserve that marker in rawSourceText/rawIdentifiers.
7. Never extract rows inside a block labelled CONTEXT ROWS ONLY.

Respond with ONLY valid JSON — no markdown, no prose:
{
  "documentType": string,
  "documentConfidence": number,
  "broker": string|null,
  "noteNumber": string|null,
  "tradeDate": "YYYY-MM-DD"|null,
  "clientName": string|null,
  "trades": [{
    "originalName": string|null,
    "name": string,
    "symbol": string|null,
    "isin": string|null,
    "exchange": string|null,
    "series": string|null,
    "tradeId": string|null,
    "orderId": string|null,
    "action": "BUY"|"SELL",
    "quantity": number,
    "price": number,
    "netAmount": number|null,
    "charges": number|null,
    "rawSourceText": string|null,
    "rawIdentifiers": object|null,
    "confidence": number
  }]
}`;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const ISIN_RE = /^IN[A-Z0-9]{10}$/;

function isValidIsin(s: unknown): s is string {
  return typeof s === "string" && ISIN_RE.test(s.trim());
}

const VALID_EXCHANGES = new Set(["NSE", "BSE", "NSE-SME", "BSE-SME", "MSEI"]);
const VALID_EQUITY_SERIES = new Set(["EQ", "BE", "BT", "SM", "ST", "GR", "IL"]);
const KNOWN_NON_CASH_SERIES = /^(?:FO|F&O|FUT|OPT|FUTSTK|FUTIDX|OPTSTK|OPTIDX|CDS|CUR|COM|MF|DEBT|BOND)$/i;
const KNOWN_NON_CASH_EXCHANGES = /^(?:NFO|BFO|MCX|NCDEX|CDS)$/i;
const KNOWN_NON_CASH_INSTRUMENT = /\b(?:DERIVATIVE|FUTURES?|OPTIONS?|FUTSTK|FUTIDX|OPTSTK|OPTIDX|CURRENCY|FOREX|COMMODIT(?:Y|IES)|MUTUAL\s*FUND|DEBT|BOND)\b/i;
const DERIVATIVE_NAME_PATTERN = /(?:\b(?:\d{1,2}[- ]?[A-Z]{3}[- ]?\d{2,4}|[A-Z]{3}\d{2})\s+FUT\b|\b\d+(?:\.\d+)?\s*(?:CE|PE)\b)/i;

export function getKnownNonCashEquityReason(raw: any): string | null {
  const series = String(raw?.series || "").trim();
  if (KNOWN_NON_CASH_SERIES.test(series)) {
    return `Series ${series} is not a cash-equity series`;
  }

  const exchange = String(raw?.exchange || "").trim();
  if (KNOWN_NON_CASH_EXCHANGES.test(exchange)) {
    return `Exchange/segment ${exchange} is not a cash-equity venue`;
  }

  const structuredInstrumentText = Object.entries(raw?.rawIdentifiers || {})
    .filter(([key]) => /instrument|segment|product|asset|security.?type|market.?type/i.test(key))
    .map(([, value]) => String(value ?? ""))
    .join(" ");
  if (KNOWN_NON_CASH_INSTRUMENT.test(structuredInstrumentText)) {
    return "Instrument metadata identifies a product that is not cash equity";
  }

  const name = String(raw?.name || raw?.originalName || "").trim();
  if (DERIVATIVE_NAME_PATTERN.test(name)) {
    return "Security description identifies a derivative contract, not cash equity";
  }
  return null;
}

// Legal/disclaimer patterns — rows matching these should be skipped
const DISCLAIMER_PATTERNS = [
  /this\s+(is\s+not\s+a\s+)?tax\s+invoice/i,
  /terms?\s+(and\s+conditions|&\s+conditions)/i,
  /subject\s+to\s+(nse|bse|sebi)\s+rules/i,
  /arbitration\s+clause/i,
  /grievance\s+(redressal|officer)/i,
  /investor\s+charter/i,
  /risk\s+disclosure/i,
  /^\s*(note|disclaimer|important)\s*:/i,
  /rights?\s+and\s+obligations?/i,
  /brokerage\s+will\s+not\s+exceed/i,
  /sebi\s+registration\s+no/i,
];

function looksLikeDisclaimer(text: string): boolean {
  return DISCLAIMER_PATTERNS.some((r) => r.test(text));
}

// ---------------------------------------------------------------------------
// normalizeParsedTrades — deterministic validation, one output per source fill
// ---------------------------------------------------------------------------

export function normalizeParsedTrades(rawTrades: unknown): {
  trades: ContractNoteTrade[];
  warnings: string[];
  inputCount: number;
  excludedCount: number;
} {
  const warnings: string[] = [];
  const validated: ContractNoteTrade[] = [];
  const inputCount = Array.isArray(rawTrades) ? rawTrades.length : 0;

  for (const t of Array.isArray(rawTrades) ? rawTrades : []) {
    const raw = t as Record<string, any>;
    const ineligibleReason = getKnownNonCashEquityReason(raw);
    if (ineligibleReason) {
      warnings.push(`Skipped ineligible non-cash-equity row "${raw?.name || "unknown"}": ${ineligibleReason}.`);
      continue;
    }

    // Skip legal/disclaimer-looking rows regardless of numeric fields
    const rawText = String(raw?.rawSourceText || raw?.name || raw?.originalName || "");
    if (looksLikeDisclaimer(rawText)) {
      warnings.push(`Skipped disclaimer/legal row: "${rawText.slice(0, 80)}"`);
      continue;
    }

    const name = String(raw?.name || "").trim();
    const originalName = raw?.originalName ? String(raw.originalName).trim() || null : null;
    const action = String(raw?.action || "").toUpperCase();
    const quantity = Number(raw?.quantity);
    const price = Number(raw?.price);
    let netAmount = Number(raw?.netAmount);
    const rowConfidence: number = typeof raw?.confidence === "number"
      ? Math.min(1, Math.max(0, raw.confidence))
      : 1;

    if (!name || (action !== "BUY" && action !== "SELL")) continue;
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0) {
      warnings.push(`Skipped "${name || "unknown"}" — missing quantity or price.`);
      continue;
    }

    const reviewReasons: string[] = [];
    let needsReview = false;

    if (!Number.isFinite(netAmount) || netAmount <= 0) {
      netAmount = quantity * price;
      reviewReasons.push("netAmount missing — fell back to qty×price");
      needsReview = true;
      warnings.push(`No net amount for "${name}" — using quantity × price.`);
    }

    // ISIN validation
    const rawIsin = typeof raw?.isin === "string" ? raw.isin.trim().toUpperCase() : null;
    const isin = isValidIsin(rawIsin) ? rawIsin : null;
    if (rawIsin && !isin) {
      reviewReasons.push(`Invalid ISIN format: "${rawIsin}"`);
      needsReview = true;
      warnings.push(`Invalid ISIN "${rawIsin}" for "${name}" — cleared.`);
    }

    // Exchange/series validation
    const rawExchange = typeof raw?.exchange === "string" ? raw.exchange.trim().toUpperCase() : null;
    const exchange = rawExchange && VALID_EXCHANGES.has(rawExchange) ? rawExchange : (rawExchange || null);
    if (rawExchange && !VALID_EXCHANGES.has(rawExchange)) {
      reviewReasons.push(`Unrecognised exchange: "${rawExchange}"`);
      needsReview = true;
    }

    const rawSeries = typeof raw?.series === "string" ? raw.series.trim().toUpperCase() : null;
    const series = rawSeries || null;
    if (rawSeries && !VALID_EQUITY_SERIES.has(rawSeries)) {
      reviewReasons.push(`Non-equity series: "${rawSeries}"`);
      needsReview = true;
    }

    const symbol = typeof raw?.symbol === "string" && raw.symbol.trim()
      ? raw.symbol.trim().toUpperCase()
      : null;

    if (rowConfidence < 0.8) {
      reviewReasons.push(`Low model confidence: ${rowConfidence.toFixed(2)}`);
      needsReview = true;
    }

    if (!isin && !(symbol && exchange && series)) {
      reviewReasons.push("No complete reliable identifier (need ISIN or exchange + symbol + series)");
      needsReview = true;
    }

    if (!raw?.rawSourceText || !String(raw.rawSourceText).trim()) {
      reviewReasons.push("Verbatim source row was not captured");
      needsReview = true;
    }

    const trade: ContractNoteTrade = {
      name,
      action: action as "BUY" | "SELL",
      quantity,
      price,
      netAmount,
      originalName,
      symbol,
      isin,
      exchange,
      series,
      tradeId: raw?.tradeId ? String(raw.tradeId) : null,
      orderId: raw?.orderId ? String(raw.orderId) : null,
      charges: typeof raw?.charges === "number" && Number.isFinite(raw.charges) ? raw.charges : null,
      originalEntityName: raw?.originalEntityName ? String(raw.originalEntityName) : null,
      rawSourceText: raw?.rawSourceText ? String(raw.rawSourceText) : null,
      sourceRows: raw?.rawSourceText ? [String(raw.rawSourceText)] : [],
      rawIdentifiers: raw?.rawIdentifiers && typeof raw.rawIdentifiers === "object" ? raw.rawIdentifiers : null,
      confidence: rowConfidence,
      reviewReasons: reviewReasons.length > 0 ? reviewReasons : undefined,
      needsReview: needsReview || undefined,
    };

    validated.push(trade);
  }

  // Fills are intentionally not aggregated. Broker trade/order identifiers,
  // charges, and verbatim source rows are audit evidence and must remain
  // independently deduplicatable in the append-only ledger.
  return {
    trades: validated,
    warnings,
    inputCount,
    excludedCount: inputCount - validated.length,
  };
}

// ---------------------------------------------------------------------------
// PDF text extraction (with scanned/image fallback via screenshots)
// ---------------------------------------------------------------------------

async function extractPdfText(pdfBuffer: Buffer): Promise<{
  text: string;
  pages: string[];
  pageCount: number;
  isScanned: boolean;
}> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 } as any);
  try {
    const textResult = await parser.getText();
    const text = textResult.text || "";
    return {
      text,
      pages: textResult.pages.map((page) => page.text || ""),
      pageCount: textResult.total,
      isScanned: !text.trim(),
    };
  } finally {
    await parser.destroy();
  }
}

async function extractPdfScreenshotsAsDataUrls(
  pdfBuffer: Buffer,
  pageNumbers: number[],
): Promise<string[]> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 } as any);
  try {
    const screenshotResult = await parser.getScreenshot({
      partial: pageNumbers,
      imageDataUrl: true,
      imageBuffer: false,
      desiredWidth: 1200,
    });
    return screenshotResult.pages
      .filter((p) => p.dataUrl && p.dataUrl.length > 100)
      .map((p) => p.dataUrl);
  } finally {
    await parser.destroy();
  }
}

// ---------------------------------------------------------------------------
// CSV / XLS / XLSX → complete, bounded-size chunks (never silent truncation)
// ---------------------------------------------------------------------------

function xlsxBufferToMatrixChunks(
  buffer: Buffer,
  maxRowsPerChunk = 60,
): { chunks: string[]; sheetNames: string[]; totalRows: number } {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const chunks: string[] = [];
  let totalRows = 0;
  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    totalRows += rows.length;
    const rowLine = (row: unknown[], rowIndex: number) =>
      `[${sheetName}!ROW_${rowIndex + 1}]\t` +
      row.map((cell) => String(cell ?? "").replace(/\r?\n/g, " ")).join("\t");
    const contextRows = rows.slice(0, Math.min(12, rows.length));
    for (let start = 0; start < rows.length; start += maxRowsPerChunk) {
      const actual = rows.slice(start, start + maxRowsPerChunk);
      const lines = [`--- Sheet: ${sheetName} ---`];
      if (start > 0 && contextRows.length > 0) {
        lines.push("CONTEXT ROWS ONLY — use these to understand headings; do not extract trades from this block:");
        contextRows.forEach((row, index) => lines.push(rowLine(row, index)));
        lines.push("ROWS TO EXTRACT:");
      }
      actual.forEach((row, offset) => lines.push(rowLine(row, start + offset)));
      chunks.push(lines.join("\n"));
    }
  }
  return { chunks, sheetNames: workbook.SheetNames, totalRows };
}

export function chunkPdfPages(pages: string[], maxChars = 16_000): string[] {
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current);
    current = "";
  };
  pages.forEach((pageText, index) => {
    const marked = `--- PDF PAGE ${index + 1} ---\n${pageText}`;
    if (marked.length > maxChars) {
      flush();
      for (let start = 0; start < marked.length; start += maxChars) {
        chunks.push(marked.slice(start, start + maxChars));
      }
      return;
    }
    if (current && current.length + marked.length + 1 > maxChars) flush();
    current += `${current ? "\n" : ""}${marked}`;
  });
  flush();
  return chunks;
}

// ---------------------------------------------------------------------------
// SHA-256 file hash
// ---------------------------------------------------------------------------

function sha256Hex(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// Short digest of text for rawTextDigest (not the full sensitive text)
function textDigest(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

// ---------------------------------------------------------------------------
// Shared LLM call
// ---------------------------------------------------------------------------

interface LlmCallResult {
  text: string;
  truncated: boolean;
}

async function callLlm(content: string, isVision: boolean, imageDataUrls?: string[]): Promise<LlmCallResult> {
  if (isVision && imageDataUrls && imageDataUrls.length > 0) {
    const imageMessages = imageDataUrls.map((url) => ({
      type: "image_url" as const,
      image_url: { url, detail: "high" as const },
    }));
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        { role: "system", content: PROMPT },
        {
          role: "user",
          content: [
            { type: "text" as const, text: "Contract note pages (scanned images):" },
            ...imageMessages,
          ],
        },
      ],
      max_tokens: 8192,
    });
    const choice = response.choices[0];
    return {
      text: choice?.message?.content || "",
      truncated: choice?.finish_reason === "length",
    };
  }

  const response = await openai.chat.completions.create({
    model: "gpt-4o",
    messages: [
      { role: "system", content: PROMPT },
      { role: "user", content: "Document content:\n\n" + content },
    ],
    max_tokens: 8192,
  });
  const choice = response.choices[0];
  return {
    text: choice?.message?.content || "",
    truncated: choice?.finish_reason === "length",
  };
}

function parseLlmJson(responseText: string): Record<string, unknown> {
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Could not parse the extraction response as JSON. No trades were imported.");
  }
  return JSON.parse(jsonMatch[0]);
}

function splitTextAtRowBoundary(content: string): [string, string] | null {
  if (content.length < 2_000) return null;
  const midpoint = Math.floor(content.length / 2);
  const before = content.lastIndexOf("\n", midpoint);
  const after = content.indexOf("\n", midpoint);
  const splitAt = before > content.length * 0.3
    ? before
    : after > 0 && after < content.length * 0.7
      ? after
      : midpoint;
  const left = content.slice(0, splitAt).trim();
  const right = content.slice(splitAt).trim();
  return left && right ? [left, right] : null;
}

async function parseTextChunkWithRetry(content: string, depth = 0): Promise<Record<string, unknown>[]> {
  const response = await callLlm(content, false);
  try {
    if (response.truncated) throw new Error("MODEL_OUTPUT_TRUNCATED");
    return [parseLlmJson(response.text)];
  } catch (error) {
    const split = depth < 6 ? splitTextAtRowBoundary(content) : null;
    if (!split) throw error;
    const [left, right] = split;
    const [leftParsed, rightParsed] = await Promise.all([
      parseTextChunkWithRetry(left, depth + 1),
      parseTextChunkWithRetry(right, depth + 1),
    ]);
    return [...leftParsed, ...rightParsed];
  }
}

async function parseVisionBatchWithRetry(imageDataUrls: string[]): Promise<Record<string, unknown>[]> {
  const response = await callLlm("", true, imageDataUrls);
  try {
    if (response.truncated) throw new Error("MODEL_OUTPUT_TRUNCATED");
    return [parseLlmJson(response.text)];
  } catch (error) {
    if (imageDataUrls.length <= 1) throw error;
    const midpoint = Math.ceil(imageDataUrls.length / 2);
    const [leftParsed, rightParsed] = await Promise.all([
      parseVisionBatchWithRetry(imageDataUrls.slice(0, midpoint)),
      parseVisionBatchWithRetry(imageDataUrls.slice(midpoint)),
    ]);
    return [...leftParsed, ...rightParsed];
  }
}

function mergeParsedChunks(parsedChunks: Record<string, unknown>[]): Record<string, unknown> {
  if (parsedChunks.length === 0) return { trades: [] };
  const firstValue = (key: string) =>
    parsedChunks.map((chunk) => chunk[key]).find((value) =>
      typeof value === "string" ? value.trim().length > 0 : value != null) ?? null;
  const confidenceValues = parsedChunks
    .map((chunk) => chunk.documentConfidence)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const types = parsedChunks
    .map((chunk) => chunk.documentType)
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  const acceptedType = types.find((type) =>
    type === "CONTRACT_NOTE" || type === "STATEMENT_OF_TRADES");
  return {
    documentType: acceptedType || types[0] || "UNKNOWN",
    documentConfidence: confidenceValues.length > 0 ? Math.min(...confidenceValues) : null,
    broker: firstValue("broker"),
    noteNumber: firstValue("noteNumber"),
    tradeDate: firstValue("tradeDate"),
    clientName: firstValue("clientName"),
    trades: parsedChunks.flatMap((chunk) => Array.isArray(chunk.trades) ? chunk.trades : []),
  };
}

// ---------------------------------------------------------------------------
// Shared parse-and-normalize logic
// ---------------------------------------------------------------------------

function buildResult(
  parsed: Record<string, unknown>,
  normalizedTrades: ContractNoteTrade[],
  warnings: string[],
  fileHash: string,
  sourceFormat: ContractNoteParseResult["sourceFormat"],
  rawTextDigest: string | null,
  sourceMetadata: Record<string, unknown>
): ContractNoteParseResult {
  const tradeDate =
    typeof parsed.tradeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.tradeDate)
      ? parsed.tradeDate
      : null;

  const documentType =
    typeof parsed.documentType === "string" && parsed.documentType.trim()
      ? parsed.documentType.trim()
      : null;

  const documentConfidence =
    typeof parsed.documentConfidence === "number"
      ? Math.min(1, Math.max(0, parsed.documentConfidence))
      : null;

  return {
    broker:
      typeof parsed.broker === "string" && parsed.broker.trim()
        ? parsed.broker.trim()
        : null,
    noteNumber:
      typeof parsed.noteNumber === "string" && String(parsed.noteNumber).trim()
        ? String(parsed.noteNumber).trim()
        : null,
    tradeDate,
    clientName:
      typeof parsed.clientName === "string" && parsed.clientName.trim()
        ? parsed.clientName.trim()
        : null,
    trades: normalizedTrades.map((trade) => ({
      ...trade,
      originalEntityName: trade.originalEntityName || (
        typeof parsed.clientName === "string" && parsed.clientName.trim()
          ? parsed.clientName.trim()
          : null
      ),
    })),
    warnings,
    fileHash,
    parserVersion: PARSER_VERSION,
    sourceFormat,
    documentType,
    documentConfidence,
    rawTextDigest,
    sourceMetadata,
  };
}

// ---------------------------------------------------------------------------
// Public API: parseContractNote (PDF, backward compatible)
// ---------------------------------------------------------------------------

export async function parseContractNote(pdfBuffer: Buffer): Promise<ContractNoteParseResult> {
  return parseContractNoteFile(pdfBuffer, "document.pdf", "application/pdf");
}

// ---------------------------------------------------------------------------
// Public API: parseContractNoteFile (multi-format)
// ---------------------------------------------------------------------------

export async function parseContractNoteFile(
  buffer: Buffer,
  filename: string,
  mimetype: string
): Promise<ContractNoteParseResult> {
  const fileHash = sha256Hex(buffer);
  const lowerFilename = (filename || "").toLowerCase();
  const lowerMime = (mimetype || "").toLowerCase();

  let sourceFormat: ContractNoteParseResult["sourceFormat"] = "unknown";
  let rawTextDigest: string | null = null;
  let sourceMetadata: Record<string, unknown> = {};
  const parsedChunks: Record<string, unknown>[] = [];

  // ---- Detect format ----
  const isPdf =
    lowerMime.includes("pdf") ||
    lowerFilename.endsWith(".pdf");
  const isCsv =
    lowerMime.includes("csv") ||
    lowerMime.includes("text/") ||
    lowerFilename.endsWith(".csv");
  const isXlsx =
    lowerMime.includes("spreadsheetml") ||
    lowerMime.includes("openxmlformats") ||
    lowerFilename.endsWith(".xlsx");
  const isXls =
    lowerMime.includes("ms-excel") ||
    lowerMime.includes("application/vnd.ms-excel") ||
    lowerFilename.endsWith(".xls");

  if (isPdf) {
    sourceFormat = "pdf";
    const pdf = await extractPdfText(buffer);
    if (pdf.pageCount > 100) {
      throw new Error(
        `This PDF has ${pdf.pageCount} pages. For safety, upload a broker CSV/XLS/XLSX export ` +
        "or split the PDF into files of 100 pages or fewer. Nothing was imported.",
      );
    }
    sourceMetadata.pageCount = pdf.pageCount;
    rawTextDigest = pdf.text.trim() ? textDigest(pdf.text) : fileHash.slice(0, 16);

    const textPages = pdf.pages.map((text, index) => ({ text, page: index + 1 }))
      .filter((page) => page.text.trim().length > 0);
    const imagePages = pdf.pages.map((text, index) => ({ text, page: index + 1 }))
      .filter((page) => page.text.trim().length === 0)
      .map((page) => page.page);

    const textChunks = chunkPdfPages(textPages.map((page) => page.text));
    for (const chunk of textChunks) {
      parsedChunks.push(...await parseTextChunkWithRetry(chunk));
    }

    for (let start = 0; start < imagePages.length; start += 3) {
      const pageBatch = imagePages.slice(start, start + 3);
      try {
        const images = await extractPdfScreenshotsAsDataUrls(buffer, pageBatch);
        if (images.length !== pageBatch.length) {
          throw new Error(`rendered ${images.length} of ${pageBatch.length} requested pages`);
        }
        parsedChunks.push(...await parseVisionBatchWithRetry(images));
      } catch (screenshotErr: any) {
        throw new Error(
          `Scanned/image PDF page extraction failed (${pageBatch.join(", ")}): ` +
          `${screenshotErr?.message || "unknown error"}. Nothing was imported. ` +
          "Please upload a text-based PDF or a CSV/Excel export.",
        );
      }
    }
    sourceMetadata.scannedPages = imagePages;
  } else if (isCsv || isXlsx || isXls) {
    sourceFormat = isCsv ? "csv" : isXlsx ? "xlsx" : "xls";
    const matrix = xlsxBufferToMatrixChunks(buffer);
    if (matrix.totalRows > 20_000) {
      throw new Error(
        `This file has ${matrix.totalRows} rows. For safety, split it into files of 20,000 rows or fewer. ` +
        "Nothing was imported.",
      );
    }
    for (const chunk of matrix.chunks) {
      parsedChunks.push(...await parseTextChunkWithRetry(chunk));
    }
    rawTextDigest = fileHash.slice(0, 16);
    sourceMetadata.bytes = buffer.length;
    sourceMetadata.sheetNames = matrix.sheetNames;
    sourceMetadata.totalRows = matrix.totalRows;
  } else {
    throw new Error("Unsupported contract-note file. Upload a PDF, CSV, XLS, or XLSX export.");
  }

  if (parsedChunks.length === 0) {
    throw new Error("The document had no readable pages or rows. Nothing was imported.");
  }
  const parsed = mergeParsedChunks(parsedChunks);
  const { trades, warnings, inputCount, excludedCount } = normalizeParsedTrades(parsed.trades);

  if (rawTextDigest) sourceMetadata.rawTextDigest = rawTextDigest;
  sourceMetadata.chunkCount = parsedChunks.length;
  sourceMetadata.extractedCandidateRows = inputCount;
  sourceMetadata.reviewableTradeRows = trades.length;
  sourceMetadata.excludedCandidateRows = excludedCount;
  sourceMetadata.extractionComplete = true;
  const result = buildResult(parsed, trades, warnings, fileHash, sourceFormat, rawTextDigest, sourceMetadata);
  result.trades = result.trades.map((trade, sourceRowOrdinal) => ({
    ...trade,
    sourceRowOrdinal,
    rowId: crypto.createHash("sha256").update(JSON.stringify({
      fileHash,
      sourceRowOrdinal,
      tradeId: trade.tradeId ?? null,
      orderId: trade.orderId ?? null,
      rawSourceText: trade.rawSourceText ?? null,
      isin: trade.isin ?? null,
      symbol: trade.symbol ?? null,
      action: trade.action,
      quantity: trade.quantity,
      price: trade.price,
    })).digest("hex"),
  }));
  return result;
}
