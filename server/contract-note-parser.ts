import * as crypto from "node:crypto";
import { PDFParse } from "pdf-parse";
import { STATEMENT_RECOGNITION_GUIDANCE } from "@shared/statement-recognition-guidance";
import * as XLSX from "xlsx";
import { openai } from "./replit_integrations/image/client";
import { OPENAI_DEFAULT_MODEL } from "./ai-models";
import { parseKotakHtmlContractNote } from "./kotak-html-contract-note";
import { diagnostic } from "./diagnostic-log";
import { runStatementReadWithDeadline, isStatementReadingTimeout, type StatementReadBudget } from "./statement-reading-deadline";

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
  summaryVerified?: boolean;
  identitySource?: "DETAIL" | "EQUITY_SEGMENT_SUMMARY";
  rowId?: string;
  sourceRowOrdinal?: number;
}

export interface ContractNoteSummarySecurity {
  name: string;
  originalName?: string | null;
  symbol?: string | null;
  isin?: string | null;
  exchange?: string | null;
  series?: string | null;
  buyQuantity: number | null;
  sellQuantity: number | null;
  rawSourceText?: string | null;
  rawIdentifiers?: Record<string, unknown> | null;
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
  equitySummary: ContractNoteSummarySecurity[];
  summaryReconciliationComplete: boolean | null;
  summaryReconciliationIssues: string[];
  warnings: string[];
  fileHash: string;
  parserVersion: string;
  sourceFormat: "pdf" | "csv" | "xlsx" | "xls" | "html" | "unknown";
  documentType: string | null;
  documentConfidence: number | null;
  rawTextDigest: string | null;
  sourceMetadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Parser version — bump when logic changes materially
// ---------------------------------------------------------------------------
const PARSER_VERSION = "3.5.2";

// ---------------------------------------------------------------------------
// LLM prompt — handles arbitrary broker layouts, preserves verbatim originals
// ---------------------------------------------------------------------------

const PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
You are a financial data extraction expert specializing in Indian broker trade confirmations.
You will receive raw text (or a row matrix) from a broker document. The layout, headings, and column names will vary across brokers — do NOT assume any fixed header names or column order.

Extract and return strict JSON with the following top-level fields:
- documentType: one of "CONTRACT_NOTE", "STATEMENT_OF_TRADES", "LEDGER", "ACCOUNT_STATEMENT", "UNKNOWN"
- documentConfidence: a number 0..1 representing your overall confidence that this document contains valid equity trade data
- broker: broker firm name (e.g. "Zerodha Broking Ltd") or null
- noteNumber: the contract note number / reference number (string) or null
- tradeDate: the trade date in ISO YYYY-MM-DD format or null
- clientName: the client/account holder name or null
- equitySummary: rows from the "Equity Segment Summary" (or equivalent cash-equity security summary), kept separately from detailed fills
- trades: array of trade objects (see below)

WHAT TO INCLUDE IN equitySummary:
- One object per cash-equity security shown in the Equity Segment Summary or equivalent summary section.
- These rows are identity and quantity-check evidence only. NEVER also include a summary row in trades.
- Extract name/originalName, ISIN, symbol, exchange, series, total buy quantity, total sell quantity, verbatim row text, and other visible identifiers.
- Use 0 when the summary explicitly shows no quantity for one side; use null only when that side is not shown or cannot be read.
- Combine wrapped or visually split fragments of the SAME summary security into one object. A standalone ISIN fragment is not a second security.
- The name field must be the company/security name, never the ISIN. Put values matching IN[A-Z0-9]{10} only in isin.
- Read buyQuantity and sellQuantity only from their labelled quantity columns. Never copy one quantity into both sides, and never use turnover, value, amount, rate, or a row count as a quantity.
- For a security with SELL activity only, return buyQuantity: 0. For BUY activity only, return sellQuantity: 0.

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
- Total / sub-total / grand-total rows (security-level Equity Segment Summary rows belong only in equitySummary)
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
8. The detailed fills' price and netAmount must come only from detailed transaction evidence. Never copy a summary valuation into a fill.
9. If a detailed row has a final amount/value/consideration column, put that monetary value in netAmount. Do not return null merely because the column is not labelled "Net Amount".

Respond with ONLY valid JSON — no markdown, no prose:
{
  "documentType": string,
  "documentConfidence": number,
  "broker": string|null,
  "noteNumber": string|null,
  "tradeDate": "YYYY-MM-DD"|null,
  "clientName": string|null,
  "equitySummary": [{
    "originalName": string|null,
    "name": string,
    "symbol": string|null,
    "isin": string|null,
    "exchange": string|null,
    "series": string|null,
    "buyQuantity": number|null,
    "sellQuantity": number|null,
    "rawSourceText": string|null,
    "rawIdentifiers": object|null
  }],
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
const UNIDENTIFIED_TRADE_NAME = "Unidentified cash-equity trade";

function recoverNetAmountFromSource(
  rawSourceText: unknown,
  quantity: number,
  price: number,
): number | null {
  const text = String(rawSourceText || "").trim();
  if (!text) return null;
  const grossAmount = quantity * price;
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) return null;

  const tokens = text.match(/(?:₹|RS\.?)?\s*\(?-?\d[\d,]*(?:\.\d+)?\)?/gi) || [];
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const amount = Math.abs(Number(tokens[index].replace(/[^0-9.-]/g, "")));
    if (
      Number.isFinite(amount) &&
      amount > 0 &&
      amount >= grossAmount * 0.75 &&
      amount <= grossAmount * 1.25
    ) {
      return amount;
    }
  }
  return null;
}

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
  let netAmountFallbackCount = 0;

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

    const suppliedName = String(raw?.name || raw?.originalName || "").trim();
    const originalName = raw?.originalName ? String(raw.originalName).trim() || null : null;
    const action = String(raw?.action || "").toUpperCase();
    const quantity = Number(raw?.quantity);
    const price = Number(raw?.price);
    let netAmount = Number(raw?.netAmount);
    const rowConfidence: number = typeof raw?.confidence === "number"
      ? Math.min(1, Math.max(0, raw.confidence))
      : 1;

    if (action !== "BUY" && action !== "SELL") continue;
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0) {
      warnings.push(`Skipped "${suppliedName || "unknown"}" — missing quantity or price.`);
      continue;
    }

    const reviewReasons: string[] = [];
    let needsReview = false;
    let netAmountRecovered = false;

    if (!Number.isFinite(netAmount) || netAmount <= 0) {
      const sourceAmount = recoverNetAmountFromSource(raw?.rawSourceText, quantity, price);
      if (sourceAmount != null) {
        netAmount = sourceAmount;
        netAmountRecovered = true;
      } else {
        netAmount = quantity * price;
        reviewReasons.push("Net amount missing — fell back to quantity × price");
        needsReview = true;
        netAmountFallbackCount += 1;
      }
    }

    // ISIN validation
    const rawIsin = typeof raw?.isin === "string" ? raw.isin.trim().toUpperCase() : null;
    const isin = isValidIsin(rawIsin) ? rawIsin : null;
    if (rawIsin && !isin) {
      reviewReasons.push(`Invalid ISIN format: "${rawIsin}"`);
      needsReview = true;
      warnings.push(`Invalid ISIN "${rawIsin}" for "${suppliedName || "unidentified row"}" — cleared.`);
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
    const name = suppliedName || symbol || isin || UNIDENTIFIED_TRADE_NAME;

    if (!suppliedName) {
      reviewReasons.push("Security name missing from detailed transaction row");
      needsReview = true;
    }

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
      rawIdentifiers: raw?.rawIdentifiers && typeof raw.rawIdentifiers === "object"
        ? {
            ...raw.rawIdentifiers,
            ...(netAmountRecovered ? { netAmountRecoveredFromSource: true } : {}),
          }
        : (netAmountRecovered ? { netAmountRecoveredFromSource: true } : null),
      confidence: rowConfidence,
      reviewReasons: reviewReasons.length > 0 ? reviewReasons : undefined,
      needsReview: needsReview || undefined,
      identitySource: "DETAIL",
    };

    validated.push(trade);
  }

  if (netAmountFallbackCount > 0) {
    warnings.push(
      `${netAmountFallbackCount} detailed fill${netAmountFallbackCount === 1 ? "" : "s"} had no readable net amount; quantity × price was used. Review the affected rows before importing.`,
    );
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

function optionalSummaryQuantity(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function securityNameKey(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/\b(?:PRIVATE|PVT|LIMITED|LTD)\b\.?/g, " ")
    .replace(/[^A-Z0-9]+/g, "");
}

const upperIdentifier = (value: unknown) => String(value ?? "").trim().toUpperCase();
const hasReliableIdentity = (security: {
  isin?: string | null;
  symbol?: string | null;
  exchange?: string | null;
  series?: string | null;
}) => !!security.isin || !!(security.symbol && security.exchange && security.series);

function normalizeEquitySummary(rawSummary: unknown): ContractNoteSummarySecurity[] {
  const normalized: ContractNoteSummarySecurity[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(rawSummary) ? rawSummary : []) {
    const raw = value as Record<string, any>;
    if (getKnownNonCashEquityReason(raw)) continue;
    const rawName = String(raw?.name || "").trim();
    const rawIsin = upperIdentifier(raw?.isin);
    const nameAsIsin = isValidIsin(upperIdentifier(rawName)) ? upperIdentifier(rawName) : null;
    const isin = isValidIsin(rawIsin) ? rawIsin : nameAsIsin;
    const symbol = upperIdentifier(raw?.symbol) || null;
    const exchange = upperIdentifier(raw?.exchange) || null;
    const series = upperIdentifier(raw?.series) || null;
    const originalName = String(raw?.originalName || "").trim() || null;
    const name = String(rawName || originalName || symbol || isin || "").trim();
    const buyQuantity = optionalSummaryQuantity(
      raw?.buyQuantity ?? raw?.buyQty ?? raw?.totalBuyQuantity,
    );
    const sellQuantity = optionalSummaryQuantity(
      raw?.sellQuantity ?? raw?.sellQty ?? raw?.totalSellQuantity,
    );
    if (!name || (buyQuantity == null && sellQuantity == null)) continue;
    const summary: ContractNoteSummarySecurity = {
      name,
      originalName,
      symbol,
      isin,
      exchange,
      series,
      buyQuantity,
      sellQuantity,
      rawSourceText: String(raw?.rawSourceText || "").trim() || null,
      rawIdentifiers: raw?.rawIdentifiers && typeof raw.rawIdentifiers === "object"
        ? raw.rawIdentifiers
        : null,
    };
    const key = JSON.stringify({
      name: securityNameKey(summary.name),
      symbol: summary.symbol,
      isin: summary.isin,
      exchange: summary.exchange,
      series: summary.series,
      buyQuantity: summary.buyQuantity,
      sellQuantity: summary.sellQuantity,
    });
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(summary);
    }
  }
  return mergeFracturedSummarySecurities(normalized);
}

function isIdentifierOnlySummary(summary: ContractNoteSummarySecurity): boolean {
  return !!summary.isin && securityNameKey(summary.name) === securityNameKey(summary.isin);
}

function summarySecuritiesConflict(
  first: ContractNoteSummarySecurity,
  second: ContractNoteSummarySecurity,
): boolean {
  if (first.isin && second.isin && upperIdentifier(first.isin) !== upperIdentifier(second.isin)) return true;
  if (first.symbol && second.symbol && upperIdentifier(first.symbol) !== upperIdentifier(second.symbol)) return true;
  if (first.exchange && second.exchange && upperIdentifier(first.exchange) !== upperIdentifier(second.exchange)) return true;
  if (first.series && second.series && upperIdentifier(first.series) !== upperIdentifier(second.series)) return true;
  return false;
}

function summaryQuantitiesOverlap(
  first: ContractNoteSummarySecurity,
  second: ContractNoteSummarySecurity,
): boolean {
  return (
    first.buyQuantity != null &&
    second.buyQuantity != null &&
    first.buyQuantity > 0 &&
    quantityEqual(first.buyQuantity, second.buyQuantity)
  ) || (
    first.sellQuantity != null &&
    second.sellQuantity != null &&
    first.sellQuantity > 0 &&
    quantityEqual(first.sellQuantity, second.sellQuantity)
  );
}

function mergeFracturedSummarySecurities(
  summaries: ContractNoteSummarySecurity[],
): ContractNoteSummarySecurity[] {
  const consumed = new Set<number>();
  const mergedByNameIndex = new Map<number, ContractNoteSummarySecurity>();

  summaries.forEach((identifierFragment, identifierIndex) => {
    if (consumed.has(identifierIndex) || !isIdentifierOnlySummary(identifierFragment)) return;
    const candidates = summaries
      .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
      .filter(({ candidate, candidateIndex }) =>
        candidateIndex !== identifierIndex &&
        !consumed.has(candidateIndex) &&
        !isIdentifierOnlySummary(candidate) &&
        !hasReliableIdentity(candidate) &&
        !summarySecuritiesConflict(identifierFragment, candidate) &&
        summaryQuantitiesOverlap(identifierFragment, candidate),
      );
    if (candidates.length !== 1) return;

    const { candidate: nameFragment, candidateIndex: nameIndex } = candidates[0];
    const nameFragmentMirrorsBothSides =
      nameFragment.buyQuantity != null &&
      nameFragment.sellQuantity != null &&
      quantityEqual(nameFragment.buyQuantity, nameFragment.sellQuantity);
    const merged: ContractNoteSummarySecurity = {
      ...nameFragment,
      originalName: nameFragment.originalName || identifierFragment.originalName || null,
      isin: identifierFragment.isin || nameFragment.isin || null,
      symbol: identifierFragment.symbol || nameFragment.symbol || null,
      exchange: identifierFragment.exchange || nameFragment.exchange || null,
      series: identifierFragment.series || nameFragment.series || null,
      buyQuantity: identifierFragment.buyQuantity ??
        (nameFragmentMirrorsBothSides && identifierFragment.sellQuantity != null
          ? null
          : nameFragment.buyQuantity),
      sellQuantity: identifierFragment.sellQuantity ??
        (nameFragmentMirrorsBothSides && identifierFragment.buyQuantity != null
          ? null
          : nameFragment.sellQuantity),
      rawSourceText: [nameFragment.rawSourceText, identifierFragment.rawSourceText]
        .filter(Boolean)
        .join("\n") || null,
      rawIdentifiers: {
        ...(nameFragment.rawIdentifiers || {}),
        ...(identifierFragment.rawIdentifiers || {}),
        summaryFragmentsMerged: true,
        identifierFragmentName: identifierFragment.name,
      },
    };
    consumed.add(identifierIndex);
    consumed.add(nameIndex);
    mergedByNameIndex.set(nameIndex, merged);
  });

  return summaries.flatMap((summary, index) => {
    const merged = mergedByNameIndex.get(index);
    if (merged) return [merged];
    return consumed.has(index) ? [] : [summary];
  });
}

function identifiersConflict(
  trade: ContractNoteTrade,
  summary: ContractNoteSummarySecurity,
): boolean {
  if (trade.isin && summary.isin && upperIdentifier(trade.isin) !== upperIdentifier(summary.isin)) return true;
  if (trade.symbol && summary.symbol && upperIdentifier(trade.symbol) !== upperIdentifier(summary.symbol)) return true;
  if (trade.exchange && summary.exchange && upperIdentifier(trade.exchange) !== upperIdentifier(summary.exchange)) return true;
  if (trade.series && summary.series && upperIdentifier(trade.series) !== upperIdentifier(summary.series)) return true;
  return false;
}

function summaryMatchBasis(
  trade: ContractNoteTrade,
  summary: ContractNoteSummarySecurity,
  summaryCount: number,
): string | null {
  if (identifiersConflict(trade, summary)) return null;
  if (trade.isin && summary.isin && upperIdentifier(trade.isin) === upperIdentifier(summary.isin)) {
    return "ISIN";
  }
  if (
    trade.symbol && trade.exchange && trade.series &&
    summary.symbol && summary.exchange && summary.series &&
    upperIdentifier(trade.symbol) === upperIdentifier(summary.symbol) &&
    upperIdentifier(trade.exchange) === upperIdentifier(summary.exchange) &&
    upperIdentifier(trade.series) === upperIdentifier(summary.series)
  ) {
    return "exchange + symbol + series";
  }
  const namesMatch =
    trade.name !== UNIDENTIFIED_TRADE_NAME &&
    securityNameKey(trade.name) !== "" &&
    securityNameKey(trade.name) === securityNameKey(summary.name);
  if (trade.symbol && summary.symbol && upperIdentifier(trade.symbol) === upperIdentifier(summary.symbol) && namesMatch) {
    return "symbol + exact normalized name";
  }
  if (namesMatch) return "exact normalized name";
  if (
    summaryCount === 1 &&
    trade.name === UNIDENTIFIED_TRADE_NAME &&
    !trade.isin && !trade.symbol
  ) {
    return "single summary security + reconciled quantity";
  }
  return null;
}

function quantityEqual(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= Math.max(1e-6, Math.abs(expected) * 1e-9);
}

function sourceQuantityOccurrenceCount(rawSourceText: unknown, quantity: number): number {
  const text = String(rawSourceText || "");
  const tokens = text.match(/-?\d[\d,]*(?:\.\d+)?/g) || [];
  return tokens.reduce((count, token) => {
    const value = Math.abs(Number(token.replace(/,/g, "")));
    return Number.isFinite(value) && quantityEqual(value, quantity) ? count + 1 : count;
  }, 0);
}

type OneSidedFillEvidence = {
  action: "BUY" | "SELL";
  fillCount: number;
  uniqueTradeIdCount: number;
  sourceVerifiedFillCount: number;
  sourceVerifiedTradeIdCount: number;
  uniqueSourceRowCount: number;
  evidenceMode: "UNIQUE_TRADE_IDS_AND_SOURCE_ROWS";
};

function numericSourceToken(token: string | undefined): number | null {
  if (!token) return null;
  const normalized = token
    .replace(/[₹,()]/g, "")
    .replace(/^[^\d-]+|[^\d.]+$/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const value = Math.abs(Number(normalized));
  return Number.isFinite(value) ? value : null;
}

function sourceRowProvesActionAndQuantity(trade: ContractNoteTrade): boolean {
  const tokens = String(trade.rawSourceText || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;

  const expectedMarkers = trade.action === "BUY" ? new Set(["BUY", "B"]) : new Set(["SELL", "S"]);
  const oppositeMarkers = trade.action === "BUY" ? new Set(["SELL", "S"]) : new Set(["BUY", "B"]);
  let expectedPairFound = false;
  let oppositePairFound = false;

  for (let index = 0; index < tokens.length - 1; index += 1) {
    const marker = tokens[index].replace(/[^A-Za-z&]/g, "").toUpperCase();
    const followingQuantity = numericSourceToken(tokens[index + 1]);
    if (followingQuantity == null) continue;
    if (expectedMarkers.has(marker) && quantityEqual(followingQuantity, trade.quantity)) {
      expectedPairFound = true;
    }
    if (oppositeMarkers.has(marker)) oppositePairFound = true;
  }

  return expectedPairFound && !oppositePairFound;
}

function regexEscape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validHhMmSsPrefix(value: string): boolean {
  if (!/^\d{6}$/.test(value)) return false;
  const hours = Number(value.slice(0, 2));
  const minutes = Number(value.slice(2, 4));
  const seconds = Number(value.slice(4, 6));
  return hours <= 23 && minutes <= 59 && seconds <= 59;
}

function sourceTextContainsTradeId(rawSourceText: unknown, rawTradeId: unknown): boolean {
  const tradeId = upperIdentifier(rawTradeId);
  const sourceText = String(rawSourceText || "").toUpperCase();
  if (!tradeId || !sourceText) return false;

  const boundedIdentifier = new RegExp(
    `(?:^|[^A-Z0-9])${regexEscape(tradeId)}(?=$|[^A-Z0-9])`,
  );
  if (boundedIdentifier.test(sourceText)) return true;

  // Some PDF text extractors collapse adjacent columns, yielding a token such
  // as "11:47:46604645557" for time 11:47:46 + trade no. 604645557.
  // Accept only a numeric trade ID that is the suffix after a valid HHMMSS.
  if (!/^\d+$/.test(tradeId)) return false;
  const sourceTokens = sourceText.match(/[A-Z0-9:._/-]+/g) || [];
  return sourceTokens.some((token) => {
    if (!token.includes(":")) return false;
    const digits = token.replace(/\D/g, "");
    if (!digits.endsWith(tradeId)) return false;
    const prefix = digits.slice(0, -tradeId.length);
    return validHhMmSsPrefix(prefix);
  });
}

function normalizedSourceRow(rawSourceText: unknown): string {
  return String(rawSourceText || "").trim().replace(/\s+/g, " ").toUpperCase();
}

function getOneSidedFillEvidence(
  trades: ContractNoteTrade[],
  assigned: { tradeIndex: number; basis: string }[],
): OneSidedFillEvidence | null {
  if (assigned.length < 2) return null;
  const assignedTrades = assigned.map(({ tradeIndex }) => trades[tradeIndex]);
  const action = assignedTrades[0]?.action;
  if (!action || assignedTrades.some((trade) => trade.action !== action)) return null;

  const tradeIds = assignedTrades.map((trade) => upperIdentifier(trade.tradeId));
  if (tradeIds.some((tradeId) => !tradeId)) return null;
  if (new Set(tradeIds).size !== assignedTrades.length) return null;
  const sourceRows = assignedTrades.map((trade) => normalizedSourceRow(trade.rawSourceText));
  if (sourceRows.some((sourceRow) => !sourceRow)) return null;
  if (new Set(sourceRows).size !== assignedTrades.length) return null;
  if (!assignedTrades.every((trade) =>
    sourceRowProvesActionAndQuantity(trade) &&
    sourceTextContainsTradeId(trade.rawSourceText, trade.tradeId))) {
    return null;
  }
  const sourceOccurrenceCounts = tradeIds.map((tradeId) =>
    sourceRows.filter((sourceRow) => sourceTextContainsTradeId(sourceRow, tradeId)).length);
  if (sourceOccurrenceCounts.some((count) => count !== 1)) return null;

  return {
    action,
    fillCount: assignedTrades.length,
    uniqueTradeIdCount: tradeIds.length,
    sourceVerifiedFillCount: assignedTrades.length,
    sourceVerifiedTradeIdCount: assignedTrades.length,
    uniqueSourceRowCount: sourceRows.length,
    evidenceMode: "UNIQUE_TRADE_IDS_AND_SOURCE_ROWS",
  };
}

function withReviewReason(trade: ContractNoteTrade, reason: string): ContractNoteTrade {
  const reasons = Array.from(new Set([...(trade.reviewReasons || []), reason]));
  return { ...trade, needsReview: true, reviewReasons: reasons };
}

export function reconcileTradesWithEquitySummary(
  trades: ContractNoteTrade[],
  rawSummary: unknown,
): {
  trades: ContractNoteTrade[];
  equitySummary: ContractNoteSummarySecurity[];
  warnings: string[];
  verifiedTradeCount: number;
  reconciliationComplete: boolean | null;
  issues: string[];
} {
  const equitySummary = normalizeEquitySummary(rawSummary);
  if (equitySummary.length === 0) {
    return {
      trades,
      equitySummary,
      warnings: [],
      verifiedTradeCount: 0,
      reconciliationComplete: null,
      issues: [],
    };
  }

  const issues: string[] = [];
  const candidateIndexes = trades.map((trade) =>
    equitySummary
      .map((summary, index) => ({
        index,
        basis: summaryMatchBasis(trade, summary, equitySummary.length),
      }))
      .filter((candidate): candidate is { index: number; basis: string } => !!candidate.basis),
  );
  const assignments = new Map<number, { tradeIndex: number; basis: string }[]>();
  const output = trades.map((trade, tradeIndex) => {
    const candidates = candidateIndexes[tradeIndex];
    if (candidates.length === 1) {
      const candidate = candidates[0];
      const group = assignments.get(candidate.index) || [];
      group.push({ tradeIndex, basis: candidate.basis });
      assignments.set(candidate.index, group);
      return trade;
    }
    if (candidates.length > 1) {
      issues.push(`Detailed row "${trade.name}" matches multiple Equity Segment Summary securities`);
      return withReviewReason(
        trade,
        "Detailed row matches multiple Equity Segment Summary securities; identifiers were not filled automatically",
      );
    }
    const sameNameConflict = equitySummary.some((summary) =>
      trade.name !== UNIDENTIFIED_TRADE_NAME &&
      securityNameKey(trade.name) === securityNameKey(summary.name) &&
      identifiersConflict(trade, summary));
    const reason = sameNameConflict
      ? "Detailed identifiers conflict with the Equity Segment Summary"
      : "Detailed row did not reconcile to any Equity Segment Summary security";
    issues.push(`${reason}: "${trade.name}"`);
    return withReviewReason(trade, reason);
  });

  const warnings: string[] = [];
  let verifiedTradeCount = 0;
  equitySummary.forEach((summary, summaryIndex) => {
    const assigned = assignments.get(summaryIndex) || [];
    const actualBuy = assigned.reduce(
      (sum, assignment) => sum + (trades[assignment.tradeIndex].action === "BUY" ? trades[assignment.tradeIndex].quantity : 0),
      0,
    );
    const actualSell = assigned.reduce(
      (sum, assignment) => sum + (trades[assignment.tradeIndex].action === "SELL" ? trades[assignment.tradeIndex].quantity : 0),
      0,
    );
    const cameFromMergedFragments = summary.rawIdentifiers?.summaryFragmentsMerged === true;
    let expectedBuy = summary.buyQuantity;
    let expectedSell = summary.sellQuantity;
    const mirroredPositiveSummaryQuantities =
      expectedBuy != null &&
      expectedSell != null &&
      expectedBuy > 0 &&
      expectedSell > 0 &&
      quantityEqual(expectedBuy, expectedSell);
    const mirroredQuantitySourceOccurrences = mirroredPositiveSummaryQuantities
      ? sourceQuantityOccurrenceCount(summary.rawSourceText, expectedBuy!)
      : 0;
    const oneSidedFillEvidence = getOneSidedFillEvidence(trades, assigned);
    const summarySourceSupportsMirroredCorrection =
      mirroredQuantitySourceOccurrences >= 1 &&
      mirroredQuantitySourceOccurrences <= 2;
    if (
      hasReliableIdentity(summary) &&
      mirroredPositiveSummaryQuantities &&
      summarySourceSupportsMirroredCorrection &&
      oneSidedFillEvidence?.action === "SELL" &&
      actualBuy === 0 &&
      quantityEqual(actualSell, expectedSell!)
    ) {
      const originalBuyQuantity = expectedBuy;
      const originalSellQuantity = expectedSell;
      expectedBuy = 0;
      summary.buyQuantity = 0;
      summary.rawIdentifiers = {
        ...(summary.rawIdentifiers || {}),
        mirroredSummaryQuantityCorrection: {
          correctedSide: "BUY",
          originalBuyQuantity,
          originalSellQuantity,
          sourceQuantityOccurrenceCount: mirroredQuantitySourceOccurrences,
          oneSidedFillEvidence,
        },
      };
    }
    if (
      hasReliableIdentity(summary) &&
      mirroredPositiveSummaryQuantities &&
      summarySourceSupportsMirroredCorrection &&
      oneSidedFillEvidence?.action === "BUY" &&
      actualSell === 0 &&
      quantityEqual(actualBuy, expectedBuy!)
    ) {
      const originalBuyQuantity = expectedBuy;
      const originalSellQuantity = expectedSell;
      expectedSell = 0;
      summary.sellQuantity = 0;
      summary.rawIdentifiers = {
        ...(summary.rawIdentifiers || {}),
        mirroredSummaryQuantityCorrection: {
          correctedSide: "SELL",
          originalBuyQuantity,
          originalSellQuantity,
          sourceQuantityOccurrenceCount: mirroredQuantitySourceOccurrences,
          oneSidedFillEvidence,
        },
      };
    }
    if (
      cameFromMergedFragments &&
      expectedBuy == null &&
      actualBuy === 0 &&
      expectedSell != null &&
      expectedSell > 0 &&
      quantityEqual(actualSell, expectedSell)
    ) {
      expectedBuy = 0;
      summary.buyQuantity = 0;
      summary.rawIdentifiers = {
        ...(summary.rawIdentifiers || {}),
        inferredZeroQuantitySide: "BUY",
      };
    }
    if (
      cameFromMergedFragments &&
      expectedSell == null &&
      actualSell === 0 &&
      expectedBuy != null &&
      expectedBuy > 0 &&
      quantityEqual(actualBuy, expectedBuy)
    ) {
      expectedSell = 0;
      summary.sellQuantity = 0;
      summary.rawIdentifiers = {
        ...(summary.rawIdentifiers || {}),
        inferredZeroQuantitySide: "SELL",
      };
    }
    const hasBothSideQuantities = expectedBuy != null && expectedSell != null;
    const buyMatches = expectedBuy != null && quantityEqual(actualBuy, expectedBuy);
    const sellMatches = expectedSell != null && quantityEqual(actualSell, expectedSell);
    const hasExpectedQuantity = (expectedBuy || 0) > 0 || (expectedSell || 0) > 0;
    if (!hasBothSideQuantities || !hasExpectedQuantity || !buyMatches || !sellMatches) {
      const expected = `BUY ${expectedBuy ?? "not supplied"}, SELL ${expectedSell ?? "not supplied"}`;
      const actual = `BUY ${actualBuy}, SELL ${actualSell}`;
      const reason = !hasBothSideQuantities
        ? `Equity Segment Summary quantities are incomplete for "${summary.name}" (${expected})`
        : `Equity Segment Summary quantity mismatch for "${summary.name}" (${expected}; detailed fills ${actual})`;
      warnings.push(reason);
      issues.push(reason);
      for (const assignment of assigned) {
        output[assignment.tradeIndex] = withReviewReason(output[assignment.tradeIndex], reason);
      }
      return;
    }

    for (const assignment of assigned) {
      const trade = output[assignment.tradeIndex];
      const addedSummaryIdentity = !hasReliableIdentity(trade) && hasReliableIdentity(summary);
      const hadMissingName = trade.name === UNIDENTIFIED_TRADE_NAME;
      const enriched: ContractNoteTrade = {
        ...trade,
        name: hadMissingName ? summary.name : trade.name,
        originalName: trade.originalName || summary.originalName || null,
        isin: trade.isin || summary.isin || null,
        symbol: trade.symbol || summary.symbol || null,
        exchange: trade.exchange || summary.exchange || null,
        series: trade.series || summary.series || null,
        summaryVerified: true,
        identitySource: addedSummaryIdentity || hadMissingName
          ? "EQUITY_SEGMENT_SUMMARY"
          : (trade.identitySource || "DETAIL"),
        rawIdentifiers: {
          ...(trade.rawIdentifiers || {}),
          equitySummaryVerification: {
            summaryName: summary.name,
            matchBasis: assignment.basis,
            buyQuantity: summary.buyQuantity,
            sellQuantity: summary.sellQuantity,
            rawSourceText: summary.rawSourceText || null,
            mirroredSummaryQuantityCorrection:
              summary.rawIdentifiers?.mirroredSummaryQuantityCorrection || null,
          },
        },
      };
      const reasons = (enriched.reviewReasons || []).filter((reason) =>
        reason !== "No complete reliable identifier (need ISIN or exchange + symbol + series)" &&
        reason !== "Security name missing from detailed transaction row");
      if (!hasReliableIdentity(enriched)) {
        reasons.push("Equity Segment Summary quantity matched but did not provide a complete reliable identifier");
      }
      enriched.reviewReasons = reasons.length > 0 ? Array.from(new Set(reasons)) : undefined;
      enriched.needsReview = reasons.length > 0 || undefined;
      output[assignment.tradeIndex] = enriched;
      verifiedTradeCount += 1;
    }
  });

  return {
    trades: output,
    equitySummary,
    warnings,
    verifiedTradeCount,
    reconciliationComplete: issues.length === 0,
    issues: Array.from(new Set(issues)),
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

async function callLlm(content: string, isVision: boolean, budget: StatementReadBudget, imageDataUrls?: string[]): Promise<LlmCallResult> {
  if (isVision && imageDataUrls && imageDataUrls.length > 0) {
    const imageMessages = imageDataUrls.map((url) => ({
      type: "image_url" as const,
      image_url: { url, detail: "high" as const },
    }));
    const response = await openai.chat.completions.create({
      model: OPENAI_DEFAULT_MODEL,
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
      max_completion_tokens: 8192,
    }, budget.requestOptions());
    budget.check();
    const choice = response.choices[0];
    return {
      text: choice?.message?.content || "",
      truncated: choice?.finish_reason === "length",
    };
  }

  const response = await openai.chat.completions.create({
    model: OPENAI_DEFAULT_MODEL,
    messages: [
      { role: "system", content: PROMPT },
      { role: "user", content: "Document content:\n\n" + content },
    ],
    max_completion_tokens: 8192,
  }, budget.requestOptions());
  budget.check();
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

async function parseTextChunkWithRetry(content: string, budget: StatementReadBudget, depth = 0): Promise<Record<string, unknown>[]> {
  const response = await callLlm(content, false, budget);
  try {
    if (response.truncated) throw new Error("MODEL_OUTPUT_TRUNCATED");
    return [parseLlmJson(response.text)];
  } catch (error) {
    budget.check();
    const split = depth < 6 ? splitTextAtRowBoundary(content) : null;
    if (!split) throw error;
    const [left, right] = split;
    const [leftParsed, rightParsed] = await Promise.all([
      parseTextChunkWithRetry(left, budget, depth + 1),
      parseTextChunkWithRetry(right, budget, depth + 1),
    ]);
    return [...leftParsed, ...rightParsed];
  }
}

async function parseVisionBatchWithRetry(imageDataUrls: string[], budget: StatementReadBudget): Promise<Record<string, unknown>[]> {
  const response = await callLlm("", true, budget, imageDataUrls);
  try {
    if (response.truncated) throw new Error("MODEL_OUTPUT_TRUNCATED");
    return [parseLlmJson(response.text)];
  } catch (error) {
    budget.check();
    if (imageDataUrls.length <= 1) throw error;
    const midpoint = Math.ceil(imageDataUrls.length / 2);
    const [leftParsed, rightParsed] = await Promise.all([
      parseVisionBatchWithRetry(imageDataUrls.slice(0, midpoint), budget),
      parseVisionBatchWithRetry(imageDataUrls.slice(midpoint), budget),
    ]);
    return [...leftParsed, ...rightParsed];
  }
}

export function mergeParsedChunks(parsedChunks: Record<string, unknown>[]): Record<string, unknown> {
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
    reportWarnings: parsedChunks.flatMap(chunk => Array.isArray(chunk.reportWarnings) ? chunk.reportWarnings : []),
    equitySummary: parsedChunks.flatMap((chunk) => {
      if (Array.isArray(chunk.equitySummary)) return chunk.equitySummary;
      if (Array.isArray(chunk.equitySegmentSummary)) return chunk.equitySegmentSummary;
      if (Array.isArray(chunk.summarySecurities)) return chunk.summarySecurities;
      return [];
    }),
    trades: parsedChunks.flatMap((chunk) => Array.isArray(chunk.trades) ? chunk.trades : []),
  };
}

function parseContractNumber(value: string): number {
  return Number(value.replace(/,/g, ""));
}

function contractSecurityKey(value: unknown): string {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

function normalizeKotakText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\f/g, "\n")
    .split("\n").map(line => line.replace(/[\t\u00a0 ]+/g, " ").trim()).join("\n");
}

function matchKotakIdentity<T extends Record<string, unknown>>(
  name: string,
  candidates: T[],
): T | undefined {
  const key = contractSecurityKey(name);
  const firstToken = key.split(" ")[0];
  const tiers: Array<(candidate: string) => boolean> = [
    (candidate) => candidate === key,
    (candidate) => candidate.length >= 8 && (candidate.startsWith(key) || key.startsWith(candidate)),
  ];
  if (firstToken.length >= 5) {
    tiers.push((candidate) => candidate.split(" ")[0] === firstToken);
  }
  for (const predicate of tiers) {
    const matches = candidates.filter((row) =>
      predicate(contractSecurityKey(row.name || row.originalName || row.symbol)));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return undefined;
  }
  return undefined;
}

const KOTAK_DETAIL_ROW_PATTERN =
  /^(NSE|BSE)\s+(\d+)\s+(\d{2}:\d{2}:\d{2})\s*(\d+)\s+(\d{2}:\d{2}:\d{2})\s+(.+?)\s+([BS])\s+([\d,]+)\s+([\d,]+\.\d+)\s+([\d,]+\.\d+)\s+([\d,]+\.\d+)\s+(-?[\d,]+\.\d+)$/;

function extractKotakDetailBlockIsins(detailText: string): Array<{ name: string; isin: string }> {
  const entries = new Map<string, Set<string>>();
  let blockNames = new Set<string>();
  for (const line of detailText.split("\n")) {
    const fill = line.match(KOTAK_DETAIL_ROW_PATTERN);
    if (fill) {
      blockNames.add(fill[6].trim());
      continue;
    }
    const isinLine = line.match(/^ISIN\s+(IN[EF][A-Z0-9]{9})$/i);
    if (isinLine) {
      const isin = isinLine[1].toUpperCase();
      if (isValidIsin(isin) && blockNames.size === 1) {
        const [securityName] = Array.from(blockNames);
        const set = entries.get(securityName) ?? new Set<string>();
        set.add(isin);
        entries.set(securityName, set);
      }
      blockNames = new Set<string>();
    }
  }
  const result: Array<{ name: string; isin: string }> = [];
  for (const [name, isins] of entries.entries()) {
    if (isins.size === 1) result.push({ name, isin: Array.from(isins)[0] });
  }
  return result;
}

export function extractKotakEquitySummary(text: string): Record<string, unknown>[] {
  text = normalizeKotakText(text);
  if (!/KOTAK SECURITIES LTD/i.test(text)) return [];
  // Kotak uses both headings for the same cash-market summary layout.
  // Recognition must not send an otherwise verifiable note through AI.
  const start = text.search(/\bEquity(?:\s*\/\s*EGR)?\s+Segment\s+Summary\b/i);
  const detailHeader = /Exch\s+Order/g;
  detailHeader.lastIndex = Math.max(start, 0);
  const end = detailHeader.exec(text)?.index ?? -1;
  if (start < 0 || end <= start) return [];
  const summaryBlock = text.slice(start, end);
  const rowPattern =
    /^(.+?) +([\d,]+) +([\d,]+\.\d+) +([\d,]+\.\d+) +([\d,]+\.\d+) +([\d,]+\.\d{2}) +(-?[\d,]+) +(-?[\d,]+\.\d{2})$/gm;
  const rows = [...summaryBlock.matchAll(rowPattern)].map((match) => {
    const [, sourceName, quantity, grossRate, brokerageRate, netRate, totalValue, netQuantity, netObligation] = match;
    const inlineIsin = sourceName.match(/^(IN[EF][A-Z0-9]{9}) +(.+)$/);
    const name = inlineIsin ? inlineIsin[2] : sourceName;
    const absoluteQuantity = parseContractNumber(quantity);
    const signedNetQuantity = parseContractNumber(netQuantity);
    return {
      name: name.trim(),
      isin: inlineIsin && isValidIsin(inlineIsin[1]) ? inlineIsin[1] : null,
      originalName: name.trim(),
      symbol: contractSecurityKey(name).split(" ")[0] || null,
      buyQuantity: signedNetQuantity > 0 ? absoluteQuantity : 0,
      sellQuantity: signedNetQuantity < 0 ? absoluteQuantity : 0,
      rawSourceText: match[0],
      rawIdentifiers: {
        netQuantity: signedNetQuantity,
        netObligation: parseContractNumber(netObligation),
        grossRate: parseContractNumber(grossRate),
        brokerageRate: parseContractNumber(brokerageRate),
        netRate: parseContractNumber(netRate),
        totalValue: parseContractNumber(totalValue),
        deterministicExtractor: "KOTAK_EQUITY_SUMMARY_V1",
      },
    };
  });
  const detailBlockIsins = extractKotakDetailBlockIsins(text.slice(end));
  const summaryStandaloneIsins = Array.from(new Set(
    (summaryBlock.match(/^(IN[EF][A-Z0-9]{9})$/gm) || [])
      .map((value) => value.trim().toUpperCase())
      .filter(isValidIsin),
  ));
  const trailingIsins = Array.from(new Set(
    (text.slice(end).match(/(?:^|\s)(IN[EF][A-Z0-9]{9})(?=\s|$)/gm) || [])
      .map((value) => value.trim().toUpperCase())
      .filter(isValidIsin),
  ));
  // Prefer explicit detail-block `ISIN <ISIN>` lines bound to each security's
  // fills, then standalone ISINs printed inside the summary block (same row
  // order as summary rows), and only fall back to bare trailing ISINs for a
  // single-security note so execution-order ISINs are never zipped onto an
  // alphabetical multi-security summary.
  const positionalIsins = summaryStandaloneIsins.length === rows.length
    ? summaryStandaloneIsins
    : (rows.length === 1 && trailingIsins.length === 1 ? trailingIsins : []);
  return rows.map((row, index) => ({
    ...row,
    isin: row.isin || matchKotakIdentity(row.name, detailBlockIsins)?.isin || positionalIsins[index] || null,
  }));
}

/**
 * Kotak's text PDF has one physical fill per line with stable order/trade IDs.
 * Prefer these deterministic rows over a shorter AI response; never construct
 * fills from summary totals.
 */
export function extractKotakDetailedTrades(
  text: string,
  parsed: Record<string, unknown> = {},
): Record<string, unknown>[] {
  text = normalizeKotakText(text);
  if (!/KOTAK SECURITIES LTD/i.test(text)) return [];
  const rowPattern = new RegExp(KOTAK_DETAIL_ROW_PATTERN.source, "gm");
  const identityRows = [
    ...(Array.isArray(parsed.equitySummary) ? parsed.equitySummary : []),
    ...(Array.isArray(parsed.equitySegmentSummary) ? parsed.equitySegmentSummary : []),
    ...(Array.isArray(parsed.summarySecurities) ? parsed.summarySecurities : []),
    ...(Array.isArray(parsed.trades) ? parsed.trades : []),
  ] as Record<string, unknown>[];
  const identityFor = (name: string) => matchKotakIdentity(name, identityRows);

  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(rowPattern)) {
    const [
      rawSourceText,
      exchange,
      orderId,
      orderTime,
      tradeId,
      tradeTime,
      originalName,
      side,
      quantity,
      grossPrice,
      brokeragePerUnit,
      netRate,
      netAmount,
    ] = match;
    // Only identical physical evidence is redundant. Repeated IDs with
    // different economics are a conflict, never a reason to drop a fill.
    const dedupKey = rawSourceText;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const identity = identityFor(originalName);
    rows.push({
      name: originalName,
      originalName,
      action: side === "B" ? "BUY" : "SELL",
      quantity: parseContractNumber(quantity),
      price: parseContractNumber(grossPrice),
      netAmount: Math.abs(parseContractNumber(netAmount)),
      charges: parseContractNumber(brokeragePerUnit) * parseContractNumber(quantity),
      exchange,
      orderId,
      tradeId,
      isin: identity?.isin || null,
      symbol: identity?.symbol || null,
      series: identity?.series || null,
      confidence: 1,
      rawSourceText,
      rawIdentifiers: {
        orderTime,
        tradeTime,
        brokeragePerUnit: parseContractNumber(brokeragePerUnit),
        netRate: parseContractNumber(netRate),
        signedNetAmount: parseContractNumber(netAmount),
        deterministicExtractor: "KOTAK_DETAIL_ROW_V1",
      },
    });
  }
  return rows;
}

/** Accept a text-layout note without AI only when every physical fill and
 * printed security total agrees. Confidence here is validation, not a guess. */
export function parseVerifiedKotakText(text: string): Record<string, unknown> | null {
  text = normalizeKotakText(text);
  const summary = extractKotakEquitySummary(text);
  const header = text.match(/Contract Note No\.\s*:\s*(\d+)\s+Trade Date\s+(\d{2})\/(\d{2})\/(\d{4})/);
  if (!summary.length || !header || !summary.every(row => isValidIsin(String(row.isin || "")))) return null;
  const tradeDate = `${header[4]}-${header[3]}-${header[2]}`;
  const parsedDate = new Date(`${tradeDate}T00:00:00Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== tradeDate) return null;
  const trades = extractKotakDetailedTrades(text, { equitySummary: summary });
  const physicalRows = text.match(/^(?:NSE|BSE)\s+\d+\s+\d{2}:\d{2}:\d{2}/gm) || [];
  if (!trades.length || trades.length !== physicalRows.length) return null;
  const fillKeys = trades.map(row => `${row.exchange}:${row.orderId}:${row.tradeId}`);
  if (new Set(fillKeys).size !== fillKeys.length) return null;
  const reportWarnings: string[] = [];
  if (trades.some(row => {
    const quantity = Number(row.quantity);
    const evidence = row.rawIdentifiers as any;
    const netRate = Number(evidence?.netRate);
    const expectedRate = Number(row.price) + (row.action === "BUY" ? 1 : -1) * Number(evidence?.brokeragePerUnit);
    const validTime = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time);
    return !validTime(evidence?.orderTime) || !validTime(evidence?.tradeTime) ||
      !Number.isInteger(quantity) || quantity <= 0 ||
      (row.action === "BUY" ? evidence?.signedNetAmount <= 0 : evidence?.signedNetAmount >= 0) ||
      !Number.isFinite(netRate) || netRate <= 0 || !Number.isFinite(expectedRate);
  })) return null;
  for (const row of trades) {
    const evidence = row.rawIdentifiers as any;
    const netRate = Number(evidence.netRate), quantity = Number(row.quantity);
    const expectedRate = Number(row.price) + (row.action === "BUY" ? 1 : -1) * Number(evidence.brokeragePerUnit);
    if (Math.abs(expectedRate - netRate) > 0.00015) reportWarnings.push(
      `${row.name}: gross price plus signed brokerage ${expectedRate}; printed net rate ${netRate}; difference ${netRate - expectedRate}.`);
    const expectedAmount = quantity * netRate;
    if (Math.abs(expectedAmount - Number(row.netAmount)) > quantity * 0.00005 + 0.011) reportWarnings.push(
      `${row.name}: units × printed net rate INR ${expectedAmount.toFixed(2)}; printed settlement to save INR ${Number(row.netAmount).toFixed(2)}; difference INR ${(Number(row.netAmount) - expectedAmount).toFixed(2)}.`);
  }
  const normalized = normalizeParsedTrades(trades);
  const reconciled = reconcileTradesWithEquitySummary(normalized.trades, summary);
  if (normalized.trades.length !== trades.length || !reconciled.reconciliationComplete ||
      reconciled.trades.some(row => row.needsReview)) return null;
  for (const security of summary) {
    const fills = trades.filter(row => row.isin === security.isin);
    const net = fills.reduce((sum, row) => sum + (row.action === "BUY" ? 1 : -1) * Number(row.netAmount), 0);
    const evidence = security.rawIdentifiers as any;
    const expected = Number(evidence?.netObligation);
    if (!Number.isFinite(expected)) return null;
    if (Math.abs(net - expected) > 0.02) reportWarnings.push(
      `${security.name}: fill settlements INR ${net.toFixed(2)}; printed security net obligation INR ${expected.toFixed(2)}; difference INR ${(expected - net).toFixed(2)}.`);
    const quantity = Number(security.buyQuantity) + Number(security.sellQuantity);
    const signedQuantity = Number(security.buyQuantity) - Number(security.sellQuantity);
    const gross = fills.reduce((sum, row) => sum + Number(row.quantity) * Number(row.price), 0);
    const summaryRate = Number(evidence.grossRate) + (signedQuantity > 0 ? 1 : -1) * Number(evidence.brokerageRate);
    if (signedQuantity !== evidence.netQuantity) return null;
    if (Math.abs(Math.abs(net) - evidence.totalValue) > 0.02) reportWarnings.push(
      `${security.name}: fill settlement total INR ${Math.abs(net).toFixed(2)}; printed summary value INR ${Number(evidence.totalValue).toFixed(2)}; difference INR ${(Number(evidence.totalValue) - Math.abs(net)).toFixed(2)}.`);
    if (Math.abs(summaryRate - evidence.netRate) > 0.00015) reportWarnings.push(
      `${security.name}: calculated summary net rate ${summaryRate}; printed net rate ${evidence.netRate}; difference ${Number(evidence.netRate) - summaryRate}.`);
    if (Math.abs(gross - quantity * evidence.grossRate) > quantity * 0.00005 + 0.011) reportWarnings.push(
      `${security.name}: fill gross INR ${gross.toFixed(2)}; summary units × gross rate INR ${(quantity * evidence.grossRate).toFixed(2)}; difference INR ${(quantity * evidence.grossRate - gross).toFixed(2)}.`);
  }
  const clientName = text.match(/UCC Code[^\n]*\n([^\n]+)/)?.[1]?.trim() || null;
  return {
    documentType: "CONTRACT_NOTE", documentConfidence: 1,
    broker: "Kotak Securities Ltd.", noteNumber: header[1],
    tradeDate,
    clientName, equitySummary: summary, trades, reportWarnings,
  };
}

// ---------------------------------------------------------------------------
// Shared parse-and-normalize logic
// ---------------------------------------------------------------------------

function buildResult(
  parsed: Record<string, unknown>,
  normalizedTrades: ContractNoteTrade[],
  equitySummary: ContractNoteSummarySecurity[],
  summaryReconciliationComplete: boolean | null,
  summaryReconciliationIssues: string[],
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
    equitySummary,
    summaryReconciliationComplete,
    summaryReconciliationIssues,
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
  mimetype: string,
  options?: { shortTermFunds?: boolean; budgetMs?: number },
): Promise<ContractNoteParseResult> {
  return runStatementReadWithDeadline(budget =>
    parseContractNoteWithinDeadline(buffer, filename, mimetype, budget, options), options?.budgetMs);
}

async function parseContractNoteWithinDeadline(
  buffer: Buffer,
  filename: string,
  mimetype: string,
  budget: StatementReadBudget,
  options?: { shortTermFunds?: boolean },
): Promise<ContractNoteParseResult> {
  const fileHash = sha256Hex(buffer);
  const lowerFilename = (filename || "").toLowerCase();
  const lowerMime = (mimetype || "").toLowerCase();

  let sourceFormat: ContractNoteParseResult["sourceFormat"] = "unknown";
  let rawTextDigest: string | null = null;
  let extractedPdfText = "";
  let sourceMetadata: Record<string, unknown> = {};
  const parsedChunks: Record<string, unknown>[] = [];

  // ---- Detect format ----
  const isPdf =
    lowerMime.includes("pdf") ||
    lowerFilename.endsWith(".pdf");
  const isHtml =
    lowerFilename.endsWith(".htm") ||
    lowerFilename.endsWith(".html") ||
    lowerMime.includes("text/html") ||
    lowerMime.includes("application/xhtml+xml");
  const isCsv =
    /(?:^|[+/.-])csv(?:$|[;+.-])/.test(lowerMime) ||
    lowerMime.includes("text/comma-separated-values") ||
    lowerFilename.endsWith(".csv");
  const isXlsx =
    lowerMime.includes("spreadsheetml") ||
    lowerMime.includes("openxmlformats") ||
    lowerFilename.endsWith(".xlsx");
  const isXls =
    lowerMime.includes("ms-excel") ||
    lowerMime.includes("application/vnd.ms-excel") ||
    lowerFilename.endsWith(".xls");

  if (isHtml) {
    sourceFormat = "html";
    const html = parseKotakHtmlContractNote(buffer);
    const coverageFlag = (value: boolean | undefined) => value === undefined ? "UNKNOWN" : value ? "1" : "0";
    // Only bounded parser metadata is logged, never filenames, headers or rows.
    diagnostic("contract_note.html_read", {
      stage: `kotak_html_v${PARSER_VERSION.replace(/\./g, "_")}`,
      operationId: fileHash.slice(0, 16),
      code: `MAIN_${coverageFlag(html.mainSummaryFound)}_ANNEX_${coverageFlag(html.annexFound)}_TABLES_${html.tableCount ?? "UNKNOWN"}`,
      failed: !html.parsed,
    });
    const readerReference = `Reader ${PARSER_VERSION}; file reference ${fileHash.slice(0, 16)}.`;
    if (!html.recognized) {
      throw new Error(`Unsupported HTML contract-note layout. HTML imports are limited to fully verifiable Kotak contract notes; nothing was imported. ${readerReference}`);
    }
    if (!html.parsed) {
      throw new Error(
        `${html.reason || "This Kotak HTML contract note could not be verified against its physical annex and printed totals."} ` +
        `Nothing was imported. ${readerReference} Keep the original file for investigation; its contents could not be verified by this reader.`,
      );
    }
    parsedChunks.push(html.parsed);
    sourceMetadata.verificationMethod = "KOTAK_HTML_PHYSICAL_ANNEX_AND_MAIN_SUMMARY";
    sourceMetadata.htmlCharset = html.charset;
    sourceMetadata.htmlTableCount = html.tableCount;
    sourceMetadata.deterministicDetailRows = html.detailRowCount;
    sourceMetadata.deterministicSummaryRows = html.summaryRowCount;
    sourceMetadata.bytes = buffer.length;
    rawTextDigest = fileHash.slice(0, 16);
  } else if (isPdf) {
    sourceFormat = "pdf";
    const pdf = await extractPdfText(buffer);
    extractedPdfText = pdf.text;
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

    const verifiedKotak = imagePages.length === 0 ? parseVerifiedKotakText(pdf.text) : null;
    // A recognized physical-fill layout must not fall back to a shorter,
    // plausible-looking AI result when source verification fails.
    if (!verifiedKotak && extractKotakEquitySummary(pdf.text).length > 0 &&
        /^(?:NSE|BSE) +\d+ +\d{2}:\d{2}:\d{2}/m.test(normalizeKotakText(pdf.text))) {
      throw new Error("This Kotak note could not be fully verified against its physical fills and printed totals. Nothing was imported. Upload a complete, readable broker PDF or CSV export; incomplete extraction will not be accepted.");
    }
    if (verifiedKotak) {
      parsedChunks.push(verifiedKotak);
      sourceMetadata.verificationMethod = "KOTAK_PHYSICAL_FILLS_AND_SUMMARY";
    }
    const textChunks = verifiedKotak ? [] : chunkPdfPages(textPages.map((page) => page.text));
    for (const chunk of textChunks) {
      parsedChunks.push(...await parseTextChunkWithRetry(chunk, budget));
    }

    for (let start = 0; start < imagePages.length; start += 3) {
      budget.check();
      const pageBatch = imagePages.slice(start, start + 3);
      try {
        const images = await extractPdfScreenshotsAsDataUrls(buffer, pageBatch);
        if (images.length !== pageBatch.length) {
          throw new Error(`rendered ${images.length} of ${pageBatch.length} requested pages`);
        }
        parsedChunks.push(...await parseVisionBatchWithRetry(images, budget));
      } catch (screenshotErr: any) {
        if (isStatementReadingTimeout(screenshotErr) || budget.signal.aborted) throw screenshotErr;
        budget.check();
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
      parsedChunks.push(...await parseTextChunkWithRetry(chunk, budget));
    }
    rawTextDigest = fileHash.slice(0, 16);
    sourceMetadata.bytes = buffer.length;
    sourceMetadata.sheetNames = matrix.sheetNames;
    sourceMetadata.totalRows = matrix.totalRows;
  } else {
    throw new Error("Unsupported contract-note file. Upload a PDF, CSV, XLS, XLSX, HTML, or HTM export.");
  }

  if (parsedChunks.length === 0) {
    throw new Error("The document had no readable pages or rows. Nothing was imported.");
  }
  const parsed = mergeParsedChunks(parsedChunks);
  const deterministicKotakSummary = sourceFormat === "pdf"
    ? extractKotakEquitySummary(extractedPdfText)
    : [];
  if (deterministicKotakSummary.length > 0) {
    parsed.equitySummary = deterministicKotakSummary;
    sourceMetadata.deterministicSummaryRows = deterministicKotakSummary.length;
  }
  const deterministicPdfTrades = sourceFormat === "pdf"
    ? extractKotakDetailedTrades(extractedPdfText, parsed)
    : [];
  const modelTradeCount = Array.isArray(parsed.trades) ? parsed.trades.length : 0;
  if (deterministicPdfTrades.length > modelTradeCount) {
    parsed.trades = deterministicPdfTrades;
    sourceMetadata.deterministicDetailRows = deterministicPdfTrades.length;
    sourceMetadata.modelDetailRowsReplaced = modelTradeCount;
  }
  const normalized = normalizeParsedTrades(parsed.trades);
  const reconciled = reconcileTradesWithEquitySummary(normalized.trades, parsed.equitySummary);
  if (sourceFormat === "html" &&
      (normalized.trades.length !== (sourceMetadata.deterministicDetailRows as number) ||
       reconciled.trades.length !== normalized.trades.length ||
       reconciled.reconciliationComplete !== true ||
       reconciled.trades.some(trade => trade.needsReview))) {
    throw new Error("This Kotak HTML contract note did not pass shared fill normalization and security-summary reconciliation. Nothing was imported.");
  }
  const warnings = [...normalized.warnings, ...reconciled.warnings];
  if (Array.isArray(parsed.reportWarnings) && parsed.reportWarnings.length) {
    const reportWarnings = parsed.reportWarnings.filter((warning): warning is string => typeof warning === "string");
    warnings.push(...reportWarnings);
    for (const trade of reconciled.trades) {
      trade.needsReview = true;
      trade.reviewReasons = [...(trade.reviewReasons || []), ...reportWarnings];
    }
  }

  if (rawTextDigest) sourceMetadata.rawTextDigest = rawTextDigest;
  sourceMetadata.chunkCount = parsedChunks.length;
  sourceMetadata.extractedCandidateRows = normalized.inputCount;
  sourceMetadata.reviewableTradeRows = reconciled.trades.length;
  sourceMetadata.excludedCandidateRows = normalized.excludedCount;
  sourceMetadata.equitySummaryRows = reconciled.equitySummary.length;
  sourceMetadata.summaryVerifiedTradeRows = reconciled.verifiedTradeCount;
  sourceMetadata.summaryReconciliationComplete = reconciled.reconciliationComplete;
  sourceMetadata.extractionComplete =
    sourceMetadata.verificationMethod === "KOTAK_PHYSICAL_FILLS_AND_SUMMARY" ||
    sourceMetadata.verificationMethod === "KOTAK_HTML_PHYSICAL_ANNEX_AND_MAIN_SUMMARY";
  sourceMetadata.extractionVerification = sourceMetadata.extractionComplete ? "VERIFIED" : "REVIEW_REQUIRED";
  const result = buildResult(
    parsed,
    reconciled.trades,
    reconciled.equitySummary,
    reconciled.reconciliationComplete,
    reconciled.issues,
    warnings,
    fileHash,
    sourceFormat,
    rawTextDigest,
    sourceMetadata,
  );
  if (options?.shortTermFunds) {
    const { prepareShortTermContractNote } = await import("./stf-contract-note");
    prepareShortTermContractNote(result, extractedPdfText);
  }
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
