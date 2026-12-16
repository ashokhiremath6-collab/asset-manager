import { PDFParse } from "pdf-parse";
import { STATEMENT_RECOGNITION_GUIDANCE } from "@shared/statement-recognition-guidance";
import { openai } from "./replit_integrations/image/client";
import { OPENAI_DEFAULT_MODEL, OPENAI_FAST_MODEL } from "./ai-models";
import type {
  WealthGroup,
  WealthHolding,
  WealthRegisterResult,
} from "./wealth-register-parser";
import { normalizeDbsLrsTransactions, type DbsLrsTransactionInput } from "./dbs-lrs-transactions";
import {
  extractDbsPositionedPages,
  parseDbsConsolidatedPositionedPages,
} from "./dbs-consolidated-statement-parser";

type ExtractedHolding = Partial<WealthHolding> & {
  companyName?: unknown;
  entityName?: unknown;
  accountId?: unknown;
  currency?: unknown;
  securityCode?: unknown;
  isin?: unknown;
  issuer?: unknown;
  couponRate?: unknown;
  maturityDate?: unknown;
  creditRating?: unknown;
};

type ExtractedGroup = {
  section?: unknown;
  subcategory?: unknown;
  asOfDate?: unknown;
  currency?: unknown;
  holdings?: unknown;
  classification?: unknown;
};

export const DBS_PDF_PROCESSING_LIMIT_MS = 105_000;
export const DBS_PDF_PROCESSING_LIMIT_CODE = "DBS_PDF_PROCESSING_LIMIT";
export const DBS_PDF_PROCESSING_LIMIT_MESSAGE =
  "DBS statement parsing exceeded the processing limit. No data was staged. Please retry the same file.";
export const DBS_LAYOUT_UNRECOGNIZED_CODE = "DBS_LAYOUT_UNRECOGNIZED";

export class DbsPdfProcessingLimitError extends Error {
  readonly code = DBS_PDF_PROCESSING_LIMIT_CODE;

  constructor() {
    super(DBS_PDF_PROCESSING_LIMIT_MESSAGE);
    this.name = "DbsPdfProcessingLimitError";
  }
}

export class DbsLayoutUnrecognizedError extends Error {
  readonly code = DBS_LAYOUT_UNRECOGNIZED_CODE;

  constructor() {
    super("This DBS statement layout is not recognized by the deterministic importer. Nothing was staged.");
    this.name = "DbsLayoutUnrecognizedError";
  }
}

type CompletionResult = {
  choices: Array<{ message?: { content?: string | null } }>;
};

export type DbsCompletion = (
  request: {
    model: string;
    messages: Array<{ role: "system" | "user"; content: string }>;
    max_completion_tokens: number;
    reasoning_effort: "low";
  },
  options: { timeout: number; maxRetries: 0 },
) => Promise<CompletionResult>;

export type DbsExtractionClock = { now: () => number };

const PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
Extract this supported DBS investment holdings report into JSON.

The input is either:
- a DBS Wealth Register Report, or
- a DBS Consolidated/Investment Statement containing a "Portfolio Details" section and a "Your Total Equity" table.

Return only valid JSON with this shape:
{
  "reportTitle": "string",
  "reportDate": "YYYY-MM-DD or null",
  "groups": [{
    "section": "lrs/equity for a Wealth Register, or Cash, Equity, Fixed Income, Fund for an Investment Statement",
    "classification": "for DBS, the exact displayed statement heading/subheading; never normalize it (for example keep Alternatives Fund exactly)",
    "subcategory": "the exact displayed portfolio/sub-category heading",
    "asOfDate": "YYYY-MM-DD or null",
    "currency": "INR, USD, SGD, EUR, GBP, or another ISO currency",
    "holdings": [{
      "companyName": "string",
      "entityName": "string",
      "accountId": "string",
      "currency": "ISO currency",
      "quantity": 0,
      "lotSize": null,
      "avgCost": null,
      "allocationPct": null,
      "purchaseValue": null,
      "marketPrice": null,
      "currentValue": null,
      "gainValue": null,
      "gainPct": null,
      "valuationDate": "YYYY-MM-DD or null",
      "irrPct": null
      ,"securityCode": "string or null"
      ,"isin": "string or null"
      ,"issuer": "string or null"
      ,"couponRate": "string or null"
      ,"maturityDate": "YYYY-MM-DD or null"
      ,"creditRating": "string or null"
    }]
  }],
  "transactions": [{
    "reference": "exact statement reference or null",
    "transactionDate": "YYYY-MM-DD",
    "valueDate": "YYYY-MM-DD or null",
    "action": "BUY, SELL, SUBSCRIPTION, REDEMPTION, DIVIDEND, INTEREST, FEE, CASH_TRANSFER_IN, CASH_TRANSFER_OUT, FX_IN, FX_OUT, or SPLIT",
    "securityCode": "string or null",
    "securityName": "string",
    "quantity": 0,
    "price": null,
    "currency": "ISO currency",
    "amount": null,
    "debit": null,
    "credit": null,
    "cashAccount": "string or null",
    "rowOrdinal": 0,
    "legKind": "SECURITY, CASH, or FX",
    "tableSource": "exact transaction table heading",
    "classification": "exact statement classification",
    "rawText": "verbatim row text"
  }]
}

Rules:
1. For a Wealth Register, preserve the existing behavior: extract only LRS, Mutual Fund, and direct Stock groups; do not extract PMS, private equity, real estate, insurance, fixed income, cash, or alternatives.
2. Preserve each LRS sub-category as its own group.
3. A holding identity often appears as "Company (Entity:Account:Currency)"; split those fields.
4. Numbers must be plain numbers, not formatted strings. Use null when absent.
5. Skip subtotal and total rows when detailed holdings exist.
6. If LRS is collapsed and only its aggregate value is available, return one lrs group containing one holding named "LRS Summary", quantity 1, currency INR, and the aggregate purchase/current/gain values. Do not add this summary when detailed LRS holdings exist.
7. For a DBS Consolidated/Investment Statement, extract detailed positions ONLY from the investment "Portfolio Details" tables: the "Total Cash and Cash Investments" rows under "Your Total Asset", "Your Total Equity", "Your Total Fixed Income", and "Your Total Fund". Never extract balances from the earlier banking/account summary pages.
8. Return separate groups for each statement classification and subheading. The classification field must be the exact nonempty displayed heading/subheading, with no reducer or inferred replacement: preserve "Alternatives Fund", "Capital Protected Notes", and other unfamiliar labels exactly. Every such group remains an LRS group; do not reinterpret a precious-metals Alternatives Fund as a mutual fund.
9. For that statement format, use each row's native currency values: Cost Value as purchaseValue, Market Value as currentValue, Cost Price as avgCost, Market Price as marketPrice, and Unrealized P/L as gainValue. Do not use the SGD-equivalent "Value in SGD" as currentValue.
10. Cash rows use the native Amount as currentValue and quantity 1. Extract currency, quantity/notional, Security Code and ISIN, coupon, maturity, issuer and rating whenever displayed.
11. For that statement format, use the customer name as entityName and the Portfolio Number as accountId.
12. Never invent missing holdings or values.
13. For a DBS Investment Statement, extract transactions only from the investment Transactional Details section supplied after the Portfolio Details section. Never use early banking/account transaction pages.
14. Preserve a reference repeated in cash and security/fund tables as two rows, with distinct legKind and tableSource. Preserve both sides of FX conversions, even when currencies differ.
15. SPLIT changes quantity and has zero cash. Never infer a transaction from Cost Value, Market Value, unrealized P/L, or valuation changes.
16. For a Wealth Register report return an empty transactions array.`;

const DBS_TRANSACTION_PROMPT = `Extract every physical activity row from this DBS investment "Transactional Details" section.

Return only valid JSON with this shape:
{
  "transactions": [{
    "reference": "exact Ref. No. or null",
    "transactionDate": "YYYY-MM-DD",
    "valueDate": "YYYY-MM-DD or null",
    "action": "BUY, SELL, SUBSCRIPTION, REDEMPTION, DIVIDEND, INTEREST, FEE, CASH_TRANSFER_IN, CASH_TRANSFER_OUT, FX_IN, FX_OUT, or SPLIT",
    "securityCode": "exact security code or null",
    "securityName": "exact security/fund/issuer description, or Interest payment for account interest",
    "quantity": 0,
    "price": null,
    "currency": "ISO currency",
    "amount": null,
    "debit": null,
    "credit": null,
    "cashAccount": "exact Account No. for Cash Transaction rows, otherwise null",
    "rowOrdinal": 0,
    "legKind": "SECURITY, CASH, or FX",
    "tableSource": "exact table heading",
    "classification": "printed table classification or null",
    "rawText": "verbatim physical row text"
  }]
}

Rules:
1. Extract every dated activity row with a reference number. Skip balance-carried-forward, totals, and balance-in-your-favour rows.
2. A reference can be printed once in Cash Transaction and again in Equity/Fund/Fixed Income Transaction. Return BOTH physical rows. The cash-account row is legKind CASH; the security/fund/bond table row is legKind SECURITY.
3. Preserve both sides of an FX conversion as distinct FX rows, even when currencies and amounts differ.
4. For cash-account rows, keep the exact debit or credit and account currency. A Cash Transaction row must use debit/credit, never amount. For security rows, put the printed settlement/acquisition value in amount with the correct action sign inferred later by the server.
5. SPLIT has a signed quantity adjustment and zero cash. Never infer activity from valuation changes.
6. Do not combine, summarize, deduplicate, or omit rows.`;

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function finite(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number"
    ? value
    : Number(String(value).replace(/[₹$£€,%\s,]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function isoDate(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

const IMPORTABLE_SECTIONS = new Set([
  "lrs", "equity", "mutual fund", "mutual funds", "direct stock", "direct stocks", "direct equity", "stocks",
]);
const EXCLUDED_SECTION_OR_GROUP = /\b(?:pms|private\s+equity|real\s+estate|insurance|fixed\s+income|cash|deposit|bond|debenture|alternative|commodity|gold|jewell(?:er|ry)|reit|invit|pension)\b/i;
const TOTAL_ROW = /\b(?:grand\s*total|sub\s*-?\s*total|total)\b/i;

export function isAllowedWealthRegisterPdfGroup(section: string, subcategory: string): boolean {
  return IMPORTABLE_SECTIONS.has(section) && !EXCLUDED_SECTION_OR_GROUP.test(section) &&
    !EXCLUDED_SECTION_OR_GROUP.test(subcategory);
}

function classify(section: string, subcategory: string): WealthGroup["assetType"] | null {
  if (!isAllowedWealthRegisterPdfGroup(section, subcategory)) return null;
  if (section === "lrs") return "FOREIGN_STOCKS";
  if (section === "mutual fund" || section === "mutual funds") return "MUTUAL_FUND";
  if (section === "direct stock" || section === "direct stocks" || section === "direct equity") return "DIRECT_EQUITY";
  const name = subcategory.toLowerCase();
  if (name.includes("mutual fund")) return "MUTUAL_FUND";
  if (name.includes("stock")) return "DIRECT_EQUITY";
  return null;
}

function dbsClassification(section: string, subcategory: string, classification: string): string {
  // This is a display/audit label, not an asset-class inference.  In
  // particular, "Alternatives Fund" must not be reduced to "Fund", and an
  // unfamiliar statement heading must not silently become Equity.
  if (/^(?:your\s+)?total\s+(?:asset|cash(?:\s+and\s+cash\s+investments)?|equity|fixed\s+income|fund)$/i.test(classification)) {
    const canonicalSection: Record<string, string> = {
      cash: "Cash",
      equity: "Equity",
      "fixed income": "Fixed Income",
    };
    if (canonicalSection[section]) return canonicalSection[section];
    if (section === "fund" && !/^(?:your\s+)?total\s+fund$|^fund$/i.test(subcategory)) {
      return subcategory;
    }
    if (section === "fund") return "Fund";
    return subcategory || section;
  }
  return classification || subcategory || section;
}

/** Removes contents/index and banking pages before DBS extraction reaches AI. */
export function extractDbsPortfolioDetailsText(rawText: string): string | null {
  const startMatch = [...rawText.matchAll(/Your\s+Total\s+(?:Assets?|Cash\s+and\s+Cash\s+Equivalents)\b/ig)].at(-1);
  if (!startMatch || startMatch.index == null) return null;
  const start = startMatch.index;
  const tail = rawText.slice(start);
  const endMatch = /(?:Your\s+)?Transactional\s+Details\b|Additional\s+Information\b/i.exec(tail);
  return rawText.slice(start, endMatch?.index === undefined ? rawText.length : start + endMatch.index).trim() || null;
}

/** Separately slices holdings and investment activity after Portfolio Details. */
export function extractDbsInvestmentSections(rawText: string): {
  portfolioDetails: string;
  transactionalDetails: string | null;
} | null {
  const portfolioHeading = /\bPortfolio\s+Details\b/i.exec(rawText);
  if (!portfolioHeading || portfolioHeading.index == null) return null;
  const afterPortfolioHeading = rawText.slice(portfolioHeading.index);
  const holdings = extractDbsPortfolioDetailsText(afterPortfolioHeading);
  if (!holdings) return null;
  // The contents page also prints "Transactional Details <page>". Anchor the
  // search after the actual holdings start so that TOC text is never sent as
  // the transaction section.
  const actualHoldingsStart = [...afterPortfolioHeading.matchAll(/\bYour\s+Total\s+(?:Assets?|Cash\s+and\s+Cash\s+Equivalents)\b/ig)].at(-1);
  const afterActualHoldings = actualHoldingsStart?.index == null
    ? afterPortfolioHeading
    : afterPortfolioHeading.slice(actualHoldingsStart.index);
  const transactionHeading = /\b(?:Your\s+|Investment\s+)?Transactional\s+Details\b/i.exec(afterActualHoldings);
  if (!transactionHeading || transactionHeading.index == null) {
    return { portfolioDetails: holdings, transactionalDetails: null };
  }
  const transactionTail = afterActualHoldings.slice(transactionHeading.index);
  const end = /\bAdditional\s+Information\b|\bImportant\s+Notes?\b/i.exec(transactionTail.slice(transactionHeading[0].length));
  const endIndex = end?.index == null
    ? transactionTail.length
    : transactionHeading[0].length + end.index;
  return {
    portfolioDetails: holdings,
    transactionalDetails: transactionTail.slice(0, endIndex).trim() || null,
  };
}

export function dbsExtractedCashBalancesMatch(
  transactionalDetails: string,
  transactions: unknown[],
): boolean {
  const review = dbsCashBalanceReview(transactionalDetails, transactions);
  return review.complete && review.issues.length === 0;
}

export function dbsCashBalanceReview(
  transactionalDetails: string, transactions: unknown[],
): { complete: boolean; issues: string[] } {
  const accountPattern = /Account\s+No\.\s+(MCSA\s+[A-Z0-9-]+-[A-Z]{3}-\d+)/gi;
  const matches = [...transactionalDetails.matchAll(accountPattern)];
  if (!matches.length) return { complete: false, issues: [] };
  const balances = new Map<string, { opening?: number; closing?: number; currency: string }>();
  const parseAmount = (value: string | undefined): number | undefined => {
    if (!value) return undefined;
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  for (let index = 0; index < matches.length; index++) {
    const account = matches[index][1].replace(/\s+/g, " ").trim();
    const currency = account.match(/-([A-Z]{3})-\d+$/i)?.[1]?.toUpperCase() || "";
    const block = transactionalDetails.slice(
      matches[index].index,
      matches[index + 1]?.index ?? transactionalDetails.length,
    );
    const entry = balances.get(account) || { currency };
    entry.opening ??= parseAmount(block.match(/Balance\s+carried\s+forward\s+([\d,]+(?:\.\d+)?)/i)?.[1]);
    // DBS sometimes prints a zero closing balance as just "Balance".
    // The pending-inclusive balance is separate and must never replace it.
    const closing = parseAmount(block.match(/Balance\s+in\s+your\s+favour\s+([\d,]+(?:\.\d+)?)/i)?.[1])
      ?? parseAmount(block.match(/^\s*\d{1,2}[-/][A-Z]{3}[-/]\d{4}\s+Balance\s+([\d,]+(?:\.\d+)?)[ \t]*$/im)?.[1]);
    if (closing != null) entry.closing = closing;
    balances.set(account, entry);
  }
  const complete = [...balances.entries()].filter(([, value]) =>
    value.opening != null && value.closing != null);
  if (!complete.length || complete.length !== balances.size) return { complete: false, issues: [] };
  const normalized = normalizeDbsLrsTransactions(transactions as DbsLrsTransactionInput[]);
  if (normalized.errors.length) return { complete: false, issues: [] };
  const sums = new Map<string, number>();
  for (const row of normalized.rows) {
    if (row.legKind === "SECURITY" || !row.cashAccount) continue;
    const key = `${row.cashAccount}|${row.currency}`;
    if (!row.pendingAfterClose && row.settlementStatus !== "PENDING") {
      const movement = row.settlementStatus === "NEEDS_ACTION"
        ? row.nativeCredit != null ? Math.abs(row.nativeCredit) : -(row.nativeDebit ?? 0)
        : row.signedCashAmount ?? 0;
      sums.set(key, (sums.get(key) || 0) + movement);
    }
  }
  const issues = complete.flatMap(([account, value]) => {
    const movement = sums.get(`${account}|${value.currency}`) ?? 0;
    const expected = value.opening! + movement;
    return Math.abs(expected - value.closing!) <= 0.02 ? [] : [
      `${account}: printed opening ${value.currency} ${value.opening!.toFixed(2)} + recorded movements ${movement.toFixed(2)} = ${expected.toFixed(2)}; printed closing ${value.closing!.toFixed(2)}; difference ${(value.closing! - expected).toFixed(2)}. Keep printed figures without a balancing transaction.`,
    ];
  });
  return { complete: true, issues };
}

const DBS_DATE_TOKEN = /^\d{1,2}[-/][A-Z]{3}[-/]\d{4}$/i;
const DBS_CURRENCY_TOKEN = /^[A-Z]{3}$/;

function dbsCells(line: string): string[] {
  if (line.includes("|")) {
    return line.split("|").map(value => value.trim());
  }
  if (line.includes("\t")) {
    return line.split(/\t/).map(value => value.trim());
  }
  // Plain spaces do not preserve empty PDF table columns. Reject this layout
  // instead of risking a Credit becoming a Debit (or shifting holding values).
  return [];
}

function dbsHeaderMap(cells: string[]): Map<string, number> {
  return new Map(cells.map((cell, index) => [
    cell.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    index,
  ]));
}

function dbsColumn(
  cells: string[],
  header: Map<string, number>,
  ...names: string[]
): string {
  for (const name of names) {
    const index = header.get(name);
    if (index != null) return cells[index] || "";
  }
  return "";
}

function dbsNumber(value: string): number | null {
  const normalized = value.replace(/[(),\s]/g, match => match === "(" ? "-" : "");
  const parsed = Number(normalized.replace(/[^\d.+-]/g, ""));
  return normalized && Number.isFinite(parsed) ? parsed : null;
}

function dbsStatementDate(rawText: string): string | null {
  return isoDate(rawText.match(/Statement\s+as\s+of\s*:?\s*([^\n]+)/i)?.[1]);
}

/**
 * Parses DBS Portfolio Details text only when a known, column-labelled table
 * layout is present. Returning null is deliberate: partial guesses must never
 * bypass statement reconciliation.
 */
export function parseDbsPortfolioDetailsDeterministically(
  portfolioDetails: string,
  rawText = portfolioDetails,
): Record<string, unknown> | null {
  const lines = portfolioDetails.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const entityName = text(rawText.match(/(?:Customer|Client)\s+Name\s*:?\s*([^\n]+)/i)?.[1]);
  const accountId = text(rawText.match(/Portfolio\s+(?:Number|No\.)\s*:?\s*([^\n]+)/i)?.[1]);
  const reportDate = dbsStatementDate(rawText);
  const groups: ExtractedGroup[] = [];
  let section = "";
  let classification = "";

  for (let index = 0; index < lines.length; index++) {
    const heading = lines[index];
    const totalHeading = heading.match(/^Your\s+Total\s+(Cash(?:\s+and\s+Cash\s+Investments)?|Equity|Fixed\s+Income|Fund)\b/i);
    if (totalHeading) {
      section = /^cash/i.test(totalHeading[1]) ? "Cash" : totalHeading[1];
      classification = section === "Cash" ? "Cash" : section;
      continue;
    }
    if (/^(?:Mutual Fund|Alternatives Fund|Capital Protected Notes|Structured Products)$/i.test(heading)) {
      classification = heading;
      if (!section) section = /fund/i.test(heading) ? "Fund" : heading;
      continue;
    }

    const headerCells = dbsCells(heading);
    const header = dbsHeaderMap(headerCells);
    const hasName = ["security name", "description", "investment", "currency"].some(name => header.has(name));
    const hasValue = ["market value", "amount"].some(name => header.has(name));
    if (!section || !hasName || !hasValue) continue;

    const holdings: ExtractedHolding[] = [];
    for (index += 1; index < lines.length; index++) {
      const rowText = lines[index];
      if (/^(?:Your\s+Total|Total\s+|Transactional\s+Details|Additional\s+Information)/i.test(rowText)) {
        index--;
        break;
      }
      const cells = dbsCells(rowText);
      if (cells.length < Math.min(3, headerCells.length)) continue;
      const currency = dbsColumn(cells, header, "currency").toUpperCase();
      if (!DBS_CURRENCY_TOKEN.test(currency)) continue;
      const companyName = dbsColumn(cells, header, "security name", "description", "investment") ||
        (section === "Cash" ? `${currency} cash` : "");
      const currentValue = dbsNumber(dbsColumn(cells, header, "market value", "amount"));
      if (!companyName || currentValue == null) continue;
      holdings.push({
        companyName,
        entityName,
        accountId,
        currency,
        quantity: section === "Cash"
          ? 1
          : dbsNumber(dbsColumn(cells, header, "quantity", "nominal")) ?? 0,
        avgCost: dbsNumber(dbsColumn(cells, header, "cost price")),
        marketPrice: dbsNumber(dbsColumn(cells, header, "market price")),
        purchaseValue: dbsNumber(dbsColumn(cells, header, "cost value")),
        currentValue,
        gainValue: dbsNumber(dbsColumn(cells, header, "unrealized p l", "unrealised p l")),
        valuationDate: reportDate,
        securityCode: dbsColumn(cells, header, "security code") || null,
        isin: dbsColumn(cells, header, "isin") || null,
        issuer: dbsColumn(cells, header, "issuer") || null,
        couponRate: dbsColumn(cells, header, "coupon", "coupon rate") || null,
        maturityDate: dbsColumn(cells, header, "maturity date") || null,
        creditRating: dbsColumn(cells, header, "rating", "credit rating") || null,
      });
    }
    if (holdings.length) {
      groups.push({
        section,
        classification,
        subcategory: classification,
        asOfDate: reportDate,
        currency: text(holdings[0].currency),
        holdings,
      });
    }
  }
  if (!groups.length) return null;
  return {
    reportTitle: "DBS Investment Statement",
    reportDate,
    groups,
    transactions: [],
  };
}

function dbsTransactionAction(description: string, explicit: string): string | null {
  const value = `${explicit} ${description}`.toUpperCase();
  if (/\bSPLIT\b/.test(value)) return "SPLIT";
  if (/\b(?:SUBSCRIPTION|SUBSCRIBE)\b/.test(value)) return "SUBSCRIPTION";
  if (/\b(?:REDEMPTION|REDEEM)\b/.test(value)) return "REDEMPTION";
  if (/\b(?:BUY|PURCHASE)\b/.test(value)) return "BUY";
  if (/\b(?:SELL|SALE)\b/.test(value)) return "SELL";
  if (/\bDIVIDEND\b/.test(value)) return "DIVIDEND";
  if (/\b(?:INTEREST|COUPON)\b/.test(value)) return "INTEREST";
  if (/\b(?:FEE|CHARGE|COMMISSION)\b/.test(value)) return "FEE";
  if (/\bFX\b.*\b(?:IN|CREDIT)\b|\bFOREIGN EXCHANGE CREDIT\b/.test(value)) return "FX_IN";
  if (/\bFX\b.*\b(?:OUT|DEBIT)\b|\bFOREIGN EXCHANGE DEBIT\b/.test(value)) return "FX_OUT";
  if (/\b(?:TRANSFER|DEPOSIT)\b.*\b(?:IN|CREDIT)\b/.test(value)) return "CASH_TRANSFER_IN";
  if (/\b(?:TRANSFER|WITHDRAWAL)\b.*\b(?:OUT|DEBIT)\b/.test(value)) return "CASH_TRANSFER_OUT";
  return null;
}

/** Deterministically parses known DBS Transactional Details column layouts. */
export function parseDbsTransactionalDetailsDeterministically(
  transactionalDetails: string,
): DbsLrsTransactionInput[] | null {
  const lines = transactionalDetails.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const rows: DbsLrsTransactionInput[] = [];
  let tableSource = "";
  let cashAccount = "";
  let ordinal = 0;
  let recognizedTable = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^(?:Cash|Equity|Fund|Fixed Income|FX)\s+Transactions?$/i.test(line)) {
      tableSource = line;
      continue;
    }
    const account = line.match(/^Account\s+No\.\s+(.+)$/i)?.[1];
    if (account) {
      cashAccount = text(account);
      continue;
    }
    const headerCells = dbsCells(line);
    const header = dbsHeaderMap(headerCells);
    if (!header.has("transaction date") || !header.has("ref no")) continue;
    recognizedTable = true;
    for (index += 1; index < lines.length; index++) {
      const rowText = lines[index];
      if (/^(?:Account\s+No\.|Cash|Equity|Fund|Fixed Income|FX)\b/i.test(rowText) ||
          /^(?:Balance\s+|Total\s+|Additional\s+Information)/i.test(rowText)) {
        index--;
        break;
      }
      const cells = dbsCells(rowText);
      const transactionDate = dbsColumn(cells, header, "transaction date", "trade date");
      const reference = dbsColumn(cells, header, "ref no", "reference");
      if (!DBS_DATE_TOKEN.test(transactionDate) || !reference) continue;
      const description = dbsColumn(cells, header, "description", "security name", "investment");
      const explicitAction = dbsColumn(cells, header, "action", "transaction type");
      const action = dbsTransactionAction(description, explicitAction);
      const currency = dbsColumn(cells, header, "currency").toUpperCase() ||
        cashAccount.match(/-([A-Z]{3})-\d+$/i)?.[1]?.toUpperCase() || "";
      if (!action || !DBS_CURRENCY_TOKEN.test(currency)) continue;
      const isCash = /^Cash\s+Transactions?$/i.test(tableSource);
      rows.push({
        reference,
        transactionDate,
        valueDate: dbsColumn(cells, header, "value date"),
        action,
        securityCode: dbsColumn(cells, header, "security code", "isin"),
        securityName: description,
        quantity: dbsNumber(dbsColumn(cells, header, "quantity")) ?? 0,
        price: dbsNumber(dbsColumn(cells, header, "price")),
        currency,
        amount: isCash ? null : dbsNumber(dbsColumn(cells, header, "amount", "settlement amount", "acquisition value")),
        debit: isCash ? dbsNumber(dbsColumn(cells, header, "debit")) : null,
        credit: isCash ? dbsNumber(dbsColumn(cells, header, "credit")) : null,
        cashAccount: isCash ? cashAccount : null,
        rowOrdinal: ordinal++,
        legKind: /^FX/i.test(tableSource) ? "FX" : isCash ? "CASH" : "SECURITY",
        tableSource: tableSource || "Transactional Details",
        classification: isCash ? "Cash" : tableSource.replace(/\s+Transactions?$/i, ""),
        rawText: rowText,
      });
    }
  }
  return recognizedTable ? rows : null;
}

export function parseDbsStatementDeterministically(
  rawText: string,
  sections = extractDbsInvestmentSections(rawText),
): Record<string, unknown> | null {
  if (!sections) return null;
  const parsed = parseDbsPortfolioDetailsDeterministically(sections.portfolioDetails, rawText);
  if (!parsed) return null;
  if (!sections.transactionalDetails) return null;
  const transactions = parseDbsTransactionalDetailsDeterministically(sections.transactionalDetails);
  if (!transactions || !dbsExtractedCashBalancesMatch(sections.transactionalDetails, transactions)) return null;
  parsed.transactions = transactions;
  return parsed;
}

function isCompletionTimeout(error: unknown): boolean {
  if (error instanceof DbsPdfProcessingLimitError) return true;
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: unknown; code?: unknown; message?: unknown };
  return value.name === "AbortError" ||
    value.name === "APIConnectionTimeoutError" ||
    value.code === "ETIMEDOUT" ||
    value.code === "ECONNABORTED" ||
    /\b(?:timed?\s*out|timeout|deadline)\b/i.test(String(value.message || ""));
}

function parseCompletionJson(response: CompletionResult): Record<string, unknown> | null {
  const content = response.choices[0]?.message?.content || "";
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function boundedCompletionJson(
  complete: DbsCompletion,
  clock: DbsExtractionClock,
  deadline: number,
  system: string,
  user: string,
  model: string,
  maxCompletionTokens: number,
): Promise<Record<string, unknown> | null> {
  const remaining = Math.floor(deadline - clock.now());
  if (remaining <= 0) throw new DbsPdfProcessingLimitError();
  try {
    const response = await complete({
      model,
      messages: [{ role: "system", content: system }, { role: "user", content: user.slice(0, 100_000) }],
      max_completion_tokens: maxCompletionTokens,
      reasoning_effort: "low",
    }, { timeout: remaining, maxRetries: 0 });
    if (clock.now() >= deadline) throw new DbsPdfProcessingLimitError();
    return parseCompletionJson(response);
  } catch (error) {
    if (clock.now() >= deadline || isCompletionTimeout(error)) {
      throw new DbsPdfProcessingLimitError();
    }
    throw error;
  }
}

/**
 * Runs the two independent DBS extractions once and in parallel. A more
 * accurate GPT-5 transaction pass is permitted only when mini returned valid
 * JSON rows which failed the statement's printed cash-balance invariant.
 */
export async function extractDbsStatementJson(
  extractionText: string,
  transactionalDetails: string | null,
  dependencies: {
    complete: DbsCompletion;
    clock?: DbsExtractionClock;
    deadline?: number;
  },
): Promise<Record<string, unknown> | null> {
  const clock = dependencies.clock || { now: () => Date.now() };
  const deadline = dependencies.deadline ?? clock.now() + DBS_PDF_PROCESSING_LIMIT_MS;
  const holdingsPromise = boundedCompletionJson(
    dependencies.complete, clock, deadline, PROMPT,
    `Detected report kind: dbs-investment-statement\n\n${extractionText}`,
    OPENAI_DEFAULT_MODEL, 16_384,
  );
  const transactionsPromise = transactionalDetails
    ? boundedCompletionJson(
      dependencies.complete, clock, deadline, DBS_TRANSACTION_PROMPT,
      transactionalDetails, OPENAI_FAST_MODEL, 8_192,
    )
    : Promise.resolve(null);
  const [holdingsJson, transactionJson] = await Promise.all([holdingsPromise, transactionsPromise]);
  if (!holdingsJson) return null;
  if (!transactionalDetails) return holdingsJson;
  if (!transactionJson || !Array.isArray(transactionJson.transactions)) {
    throw new Error("The DBS transaction pages could not be extracted reliably. Nothing was staged; please retry the original statement.");
  }

  let transactions = transactionJson.transactions;
  if (!dbsExtractedCashBalancesMatch(transactionalDetails, transactions)) {
    const fallback = await boundedCompletionJson(
      dependencies.complete, clock, deadline, DBS_TRANSACTION_PROMPT,
      transactionalDetails, OPENAI_DEFAULT_MODEL, 12_288,
    );
    if (fallback && Array.isArray(fallback.transactions) &&
        dbsExtractedCashBalancesMatch(transactionalDetails, fallback.transactions)) {
      transactions = fallback.transactions;
    }
  }
  if (!dbsExtractedCashBalancesMatch(transactionalDetails, transactions)) {
    throw new Error("The DBS cash transactions do not reproduce the statement balances. Nothing was staged; please retry the original statement.");
  }
  holdingsJson.transactions = transactions;
  return holdingsJson;
}

export function normalizeWealthRegisterPdfExtraction(
  value: unknown,
  reportKind?: "wealth-register" | "dbs-investment-statement",
): WealthRegisterResult | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  if (!Array.isArray(input.groups)) return null;
  const errors: string[] = [];
  const groups: WealthGroup[] = [];
  const isDbsStatement = reportKind === "dbs-investment-statement" ||
    /(?:consolidated|investment)\s+statement/i.test(text(input.reportTitle));

  for (const rawGroup of input.groups as ExtractedGroup[]) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const section = text(rawGroup.section).toLowerCase();
    const suppliedSubcategory = text(rawGroup.subcategory);
    const classification = isDbsStatement
      ? dbsClassification(section, suppliedSubcategory, text(rawGroup.classification))
      : "";
    const subcategory = isDbsStatement ? (suppliedSubcategory || classification) : suppliedSubcategory;
    const assetType = isDbsStatement ? "FOREIGN_STOCKS" : classify(section, subcategory);
    if (!assetType || !subcategory || !Array.isArray(rawGroup.holdings)) continue;
    const groupCurrency = text(rawGroup.currency).toUpperCase() || "INR";
    const holdings: WealthHolding[] = [];

    for (const rawHolding of rawGroup.holdings as ExtractedHolding[]) {
      if (!rawHolding || typeof rawHolding !== "object") continue;
      const companyName = text(rawHolding.companyName);
      // The model may return report rollups as holdings. Never turn a section,
      // subtotal, or grand total into an importable instrument.
      if (!companyName || TOTAL_ROW.test(companyName)) continue;
      const quantity = finite(rawHolding.quantity);
      const currentValue = finite(rawHolding.currentValue);
      if ((quantity === null || quantity <= 0) && currentValue === null) continue;
      if (isDbsStatement && /cash/i.test(classification) && currentValue === 0) continue;
      const entityName = text(rawHolding.entityName);
      const accountId = text(rawHolding.accountId);
      const currency = text(rawHolding.currency).toUpperCase() || groupCurrency;
      const isSummary = /^lrs summary$/i.test(companyName);
      holdings.push({
        companyName,
        entityName,
        accountId,
        currency,
        quantity: quantity && quantity > 0 ? quantity : 1,
        lotSize: finite(rawHolding.lotSize),
        avgCost: finite(rawHolding.avgCost),
        allocationPct: finite(rawHolding.allocationPct),
        purchaseValue: finite(rawHolding.purchaseValue),
        marketPrice: finite(rawHolding.marketPrice),
        currentValue,
        gainValue: finite(rawHolding.gainValue),
        gainPct: finite(rawHolding.gainPct),
        valuationDate: isoDate(rawHolding.valuationDate) || isoDate(rawGroup.asOfDate),
        irrPct: finite(rawHolding.irrPct),
        needsReview: isSummary || !entityName,
        rawHoldingText: companyName,
        rawRowJson: { source: "wealth-register-pdf" },
        securityCode: text(rawHolding.securityCode) || null,
        isin: text(rawHolding.isin) || null,
        issuer: text(rawHolding.issuer) || null,
        couponRate: text(rawHolding.couponRate) || null,
        maturityDate: isoDate(rawHolding.maturityDate),
        creditRating: text(rawHolding.creditRating) || null,
      });
      if (isSummary) {
        errors.push("The PDF contains a collapsed LRS total. Review and assign this summary holding before relying on instrument-level analysis.");
      }
    }
    if (!holdings.length) continue;
    const nativeTotals = holdings.reduce<Record<string, number>>((totals, holding) => {
      const currency = holding.currency || groupCurrency;
      totals[currency] = (totals[currency] || 0) + (holding.currentValue || 0);
      return totals;
    }, {});
    groups.push({
      groupKey: `${section}::${subcategory}`,
      subcategory,
      section,
      assetType,
      asOfDate: isoDate(rawGroup.asOfDate) || isoDate(input.reportDate),
      currency: groupCurrency,
      holdings,
      ...(isDbsStatement ? {
        classification,
        destinationModule: "LRS" as const,
        nativeTotals,
      } : {}),
    });
  }

  const normalizedTransactions = isDbsStatement
    ? normalizeDbsLrsTransactions(Array.isArray(input.transactions) ? input.transactions as DbsLrsTransactionInput[] : [])
    : { rows: [], errors: [] };
  if (isDbsStatement) {
    // A fully sold position is correctly absent from closing holdings, but its
    // statement classification must remain selectable so its ledger rows can
    // reconcile the predecessor to zero and be persisted.
    for (const row of normalizedTransactions.rows) {
      const classification = text(row.classification);
      if (row.legKind !== "SECURITY" || !classification ||
          groups.some(group => text(group.classification).toLowerCase() === classification.toLowerCase())) {
        continue;
      }
      groups.push({
        groupKey: `${classification.toLowerCase()}::${classification}`,
        subcategory: classification,
        section: classification,
        assetType: "FOREIGN_STOCKS",
        asOfDate: isoDate(input.reportDate),
        currency: row.currency,
        holdings: [],
        classification,
        destinationModule: "LRS",
        nativeTotals: {},
      });
    }
    const identity = (value: unknown) => text(value).toLowerCase().replace(/[^a-z0-9]/g, "");
    const securityGroups = groups.filter(group => !/\bcash\b/i.test(group.classification || group.section));
    const cashGroups = groups.filter(group => /\bcash\b/i.test(group.classification || group.section));
    const byReference = new Map<string, {
      action: string;
      classification: string;
      securityCode: string | null;
      securityName: string;
    }>();
    for (const row of normalizedTransactions.rows) {
      if (row.legKind !== "SECURITY") continue;
      const codeMatches = row.securityCode
        ? securityGroups.filter(group => group.holdings.some(holding =>
          identity(holding.securityCode) === identity(row.securityCode) ||
          identity(holding.isin) === identity(row.securityCode)))
        : [];
      const matches = codeMatches.length
        ? codeMatches
        : securityGroups.filter(group => group.holdings.some(holding =>
          row.securityName && identity(holding.companyName) === identity(row.securityName)));
      if (matches.length === 1) {
        row.classification = matches[0].classification || null;
        row.warnings = row.warnings.filter(warning =>
          warning !== "Statement classification is unresolved." &&
          warning !== "Security identity is unresolved.");
        if (row.reference) {
          byReference.set(row.reference, {
            action: row.action,
            classification: row.classification || "",
            securityCode: row.securityCode,
            securityName: row.securityName,
          });
        }
      } else {
        // A security transaction can legitimately refer to a position sold to
        // zero and therefore absent from closing Portfolio Details. Preserve
        // the exact printed table classification so its matching cash leg is
        // still paired to the correct asset class.
        if (row.reference && row.classification) {
          byReference.set(row.reference, {
            action: row.action,
            classification: row.classification,
            securityCode: row.securityCode,
            securityName: row.securityName,
          });
        }
        row.warnings.push(matches.length ? "Security identity matches multiple statement classifications." : "Security identity does not match a Portfolio Details holding.");
      }
    }
    for (const row of normalizedTransactions.rows) {
      if (row.legKind === "SECURITY") continue;
      const paired = row.reference ? byReference.get(row.reference) : null;
      if (paired) {
        row.action = paired.action as typeof row.action;
        row.classification = paired.classification;
        row.securityCode = paired.securityCode;
        row.securityName = paired.securityName;
        row.warnings = row.warnings.filter(warning => warning !== "Statement classification is unresolved.");
      } else {
        const codeInDescription = row.securityName.match(/\(([A-Z0-9.]+ [A-Z]{2,3})\)\s*$/i)?.[1] || "";
        const describedCodes = new Set(
          [row.securityCode, codeInDescription].map(identity).filter(Boolean),
        );
        const withoutIncomePrefix = row.securityName.replace(
          /^(?:dividend\s+cash|dividend|interest(?:\s+payment)?)\s+/i,
          "",
        );
        const describedNames = new Set(
          [
            withoutIncomePrefix,
            withoutIncomePrefix.replace(/^.*?\bissuer:\s*/i, "").replace(/,\s*\([^)]+\)\s*$/i, ""),
          ].map(identity).filter(Boolean),
        );
        const issuerEvidence = identity(withoutIncomePrefix.match(/\bissuer:\s*([^,]+)/i)?.[1] || "");
        const couponEvidence = identity(withoutIncomePrefix.match(/\bcoupon(?:\s+rate)?:\s*([^,]+)/i)?.[1] || "");
        const maturityEvidenceRaw = withoutIncomePrefix.match(/\bmaturity\s+date:\s*([^,]+)/i)?.[1] || "";
        const evidenceDate = (value: unknown): string => {
          const raw = text(value);
          if (!raw) return "";
          const parsed = new Date(raw);
          return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : identity(raw);
        };
        const maturityEvidence = evidenceDate(maturityEvidenceRaw);
        const hasFixedIncomeEvidence = Boolean(issuerEvidence && couponEvidence && maturityEvidence);
        const describedMatches = (describedCodes.size || describedNames.size || hasFixedIncomeEvidence)
          ? securityGroups.flatMap(group => group.holdings
            .filter(holding => {
              const holdingCodes = [holding.securityCode, holding.isin].map(identity).filter(Boolean);
              return holdingCodes.some(code => describedCodes.has(code)) ||
                describedNames.has(identity(holding.companyName)) ||
                (issuerEvidence && identity(holding.issuer) === issuerEvidence) ||
                (hasFixedIncomeEvidence &&
                  identity(holding.issuer) === issuerEvidence &&
                  identity(holding.couponRate) === couponEvidence &&
                  evidenceDate(holding.maturityDate) === maturityEvidence);
            })
            .map(holding => ({ group, holding })))
          : [];
        if (describedMatches.length === 1) {
          row.classification = describedMatches[0].group.classification || null;
          row.securityCode = describedMatches[0].holding.securityCode || describedMatches[0].holding.isin || null;
          row.securityName = describedMatches[0].holding.companyName;
          row.warnings = row.warnings.filter(warning => warning !== "Statement classification is unresolved.");
        } else if (cashGroups.length === 1) {
        row.classification = cashGroups[0].classification || null;
        row.warnings = row.warnings.filter(warning => warning !== "Statement classification is unresolved.");
        } else {
          row.warnings.push("Cash/FX row cannot be assigned to one exact statement classification.");
        }
      }
    }
    for (const row of normalizedTransactions.rows) {
      row.confidence = row.warnings.length ? 0.65 : 0.95;
    }
  }
  if (!groups.length) return null;
  return {
    isWealthRegister: true,
    reportTitle: text(input.reportTitle) || "Wealth Register Report (PDF)",
    reportDate: isoDate(input.reportDate),
    groups,
    errors: [...errors, ...normalizedTransactions.errors],
    sourceKind: isDbsStatement ? "dbs-investment-statement" : "wealth-register",
    transactionEvents: normalizedTransactions.rows,
  };
}

function parsePrintedAmount(line: string): number | null {
  const match = line.match(/-?\d[\d,]*\.\d{2}/);
  if (!match) return null;
  const value = Number(match[0].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function printedTotalForLabel(lines: string[], label: string): number | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matcher = new RegExp(`^${escaped}\\s+`, "i");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!matcher.test(trimmed)) continue;
    const value = parsePrintedAmount(trimmed.slice(label.length));
    if (value !== null) return value;
  }
  return null;
}

export function applyDbsStatementReportingTotals(
  result: WealthRegisterResult,
  rawText: string,
  portfolioDetailsText: string,
): WealthRegisterResult {
  const rawLines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const summaryStart = rawLines.findIndex(line => /^Investment Statement\s+[A-Z]{3}\s+equivalent$/i.test(line));
  if (summaryStart < 0) {
    throw new Error("The DBS Investment Statement SGD summary could not be found. Nothing was staged.");
  }
  const summaryEndOffset = rawLines.slice(summaryStart + 1).findIndex(line => /^Total Investments?\b/i.test(line));
  const summaryLines = rawLines.slice(
    summaryStart + 1,
    summaryEndOffset < 0 ? rawLines.length : summaryStart + 1 + summaryEndOffset + 1,
  );
  const reportingCurrency = rawLines[summaryStart].match(/^Investment Statement\s+([A-Z]{3})\s+equivalent$/i)?.[1]?.toUpperCase() || "SGD";
  const grandTotal = printedTotalForLabel(summaryLines, "Total Asset")
    ?? printedTotalForLabel(summaryLines, "Total Assets");
  if (grandTotal === null) {
    throw new Error("The DBS Investment Statement total could not be read. Nothing was staged.");
  }

  const topLevelTotals = new Map<string, number>();
  for (const label of ["Cash and Cash Investments", "Equity", "Fixed Income", "Fund", "Alternatives"]) {
    const amount = printedTotalForLabel(summaryLines, label);
    if (amount !== null) topLevelTotals.set(label.toLowerCase(), amount);
  }
  // September's layout uses new labels for the same reporting-currency
  // categories. Keep these aliases exact; unknown asset classes still fail
  // the classified-subtotal/grand-total coverage check below.
  if (!topLevelTotals.has("cash and cash investments")) {
    const amount = printedTotalForLabel(summaryLines, "Cash and Cash Equivalents");
    if (amount !== null) topLevelTotals.set("cash and cash investments", amount);
  }
  if (!topLevelTotals.has("equity")) {
    const amount = printedTotalForLabel(summaryLines, "Equities");
    if (amount !== null) topLevelTotals.set("equity", amount);
  }
  const detailLines = portfolioDetailsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const detailedTotals = new Map<string, number>();
  for (const line of detailLines) {
    const amount = parsePrintedAmount(line);
    if (amount === null) continue;
    const label = line.slice(0, line.search(/-?\d[\d,]*\.\d{2}/)).trim().replace(/^Total\s+/i, "");
    if (label) detailedTotals.set(label.toLowerCase(), amount);
  }

  let coveredTotal = 0;
  for (const [label, total] of topLevelTotals) {
    if (total > 0.05 && !result.groups.some(group => {
      const classification = String(group.classification || group.subcategory).toLowerCase();
      return label.includes("cash") ? classification.includes("cash") : label === "fund" ? classification.endsWith("fund") : classification === label;
    })) throw new Error(`The nonzero printed ${label} section has no parsed holdings. Upload the complete Portfolio Details tables.`);
  }
  const groups = result.groups.map(group => {
    const classification = String(group.classification || group.subcategory).trim();
    const normalized = classification.toLowerCase();
    let reportingTotal = detailedTotals.get(normalized) ?? null;
    if (group.holdings.length === 0) {
      reportingTotal = 0;
    }
    if (/\bcash\b/i.test(classification)) {
      reportingTotal = topLevelTotals.get("cash and cash investments") ?? reportingTotal;
    } else if (normalized === "equity") {
      reportingTotal = topLevelTotals.get("equity") ?? reportingTotal;
    } else if (normalized === "fixed income") {
      reportingTotal = topLevelTotals.get("fixed income") ?? reportingTotal;
    } else if (normalized === "fund") {
      reportingTotal = topLevelTotals.get("fund") ?? reportingTotal;
    }
    if (reportingTotal === null) {
      throw new Error(`The printed SGD subtotal for ${classification} could not be read. Nothing was staged.`);
    }
    coveredTotal += reportingTotal;
    return { ...group, reportingTotal, reportingCurrency };
  });
  if (Math.abs(coveredTotal - grandTotal) > 0.05) {
    result = { ...result, reportWarnings: [...(result.reportWarnings || []),
      `DBS section totals ${reportingCurrency} ${coveredTotal.toFixed(2)}; printed Total Asset ${reportingCurrency} ${grandTotal.toFixed(2)}; difference ${reportingCurrency} ${(grandTotal - coveredTotal).toFixed(2)}. Individual printed holding values will be saved without balancing entries.`] };
  }
  return { ...result, groups, reportingTotal: grandTotal, reportingCurrency };
}

export function supportedWealthRegisterPdfKind(
  rawText: string,
): "wealth-register" | "dbs-investment-statement" | null {
  if (/wealth\s+register\s+report/i.test(rawText)) return "wealth-register";
  const isDbsStatement =
    /\bDBS\s+Bank\s+Ltd\b/i.test(rawText) &&
    /\b(?:Consolidated\s+Statement\s+Overview|Investment\s+Statement)\b/i.test(rawText) &&
    /\bPortfolio\s+Details\b/i.test(rawText) &&
    /\bYour\s+Total\s+(?:Assets?|Cash|Equity|Equities|Fixed\s+Income|Fund|Alternatives)\b/i.test(rawText) &&
    /\bStatement\s+as\s+of\b/i.test(rawText);
  return isDbsStatement ? "dbs-investment-statement" : null;
}

export async function tryParseWealthRegisterPdf(
  buffer: Buffer,
  options: { allowDbsAiReviewFallback?: boolean } = {},
): Promise<WealthRegisterResult | null> {
  const parser = new PDFParse({ data: buffer, verbosity: 0 });
  let rawText = "";
  try {
    rawText = (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
  const reportKind = supportedWealthRegisterPdfKind(rawText);
  if (!reportKind) return null;
  if (reportKind === "dbs-investment-statement") {
    const deterministic = parseDbsConsolidatedPositionedPages(
      await extractDbsPositionedPages(new Uint8Array(buffer)),
    );
    // A recognized DBS layout is never sent to AI. In particular, failures of
    // the statement's own balance/reconciliation checks are data errors, not a
    // reason to obtain a different extraction from a model.
    if (deterministic.recognized) {
      const normalized = normalizeWealthRegisterPdfExtraction(
        deterministic.extraction,
        "dbs-investment-statement",
      );
      if (!normalized || normalized.errors.length) {
        throw new Error("The DBS Portfolio Details tables could not be parsed reliably. Nothing was staged.");
      }
      normalized.reportWarnings = (deterministic.extraction.reportWarnings as string[] | undefined) || [];
      if (deterministic.transactionalText) {
        const review = dbsCashBalanceReview(deterministic.transactionalText, deterministic.extraction.transactions as unknown[]);
        if (!review.complete) throw new Error("The DBS cash table is missing an essential account, opening, closing or transaction field. Upload the complete original statement.");
        normalized.reportWarnings.push(...review.issues);
      }
      return applyDbsStatementReportingTotals(
        normalized,
        rawText,
        deterministic.portfolioText,
      );
    }
  }
  const sections = reportKind === "dbs-investment-statement"
    ? extractDbsInvestmentSections(rawText)
    : null;
  const extractionText = reportKind === "dbs-investment-statement"
    ? sections && [
      "PORTFOLIO DETAILS (holdings only):", sections.portfolioDetails,
      "INVESTMENT TRANSACTIONAL DETAILS: Not included in this holdings request.",
    ].join("\n\n")
    : rawText;
  if (!extractionText) return null;
  const complete: DbsCompletion = (request, options) =>
    openai.chat.completions.create(request, options) as Promise<CompletionResult>;
  const clock = { now: () => Date.now() };
  const deadline = clock.now() + DBS_PDF_PROCESSING_LIMIT_MS;
  let holdingsJson = reportKind === "dbs-investment-statement"
    ? parseDbsStatementDeterministically(rawText, sections)
    : await boundedCompletionJson(
      complete, clock, deadline, PROMPT,
      `Detected report kind: ${reportKind}\n\n${extractionText}`,
      OPENAI_DEFAULT_MODEL, 16_384,
    );
  if (!holdingsJson && reportKind === "dbs-investment-statement") {
    if (!options.allowDbsAiReviewFallback) throw new DbsLayoutUnrecognizedError();
    if (!sections?.transactionalDetails) {
      throw new Error("The DBS Transactional Details and cash balances could not be read. Nothing was staged.");
    }
    holdingsJson = await extractDbsStatementJson(
      extractionText,
      sections?.transactionalDetails || null,
      { complete, clock, deadline },
    );
  }
  if (!holdingsJson) return null;
  const normalized = normalizeWealthRegisterPdfExtraction(holdingsJson, reportKind);
  if (!normalized) return null;
  return reportKind === "dbs-investment-statement" && sections
    ? applyDbsStatementReportingTotals(normalized, rawText, sections.portfolioDetails)
    : normalized;
}