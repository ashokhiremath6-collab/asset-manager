import { PDFParse } from "pdf-parse";
import { openai } from "./replit_integrations/image/client";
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

export class DbsPdfProcessingLimitError extends Error {
  readonly code = DBS_PDF_PROCESSING_LIMIT_CODE;

  constructor() {
    super(DBS_PDF_PROCESSING_LIMIT_MESSAGE);
    this.name = "DbsPdfProcessingLimitError";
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

const PROMPT = `Extract this supported DBS investment holdings report into JSON.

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
  const startMatch = [...rawText.matchAll(/Your\s+Total\s+Asset\b/ig)].at(-1);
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
  const actualHoldingsStart = [...afterPortfolioHeading.matchAll(/\bYour\s+Total\s+Asset\b/ig)].at(-1);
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
  const accountPattern = /Account\s+No\.\s+(MCSA\s+[A-Z0-9-]+-[A-Z]{3}-\d+)/gi;
  const matches = [...transactionalDetails.matchAll(accountPattern)];
  if (!matches.length) return true;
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
    const closing = parseAmount(block.match(/Balance\s+in\s+your\s+favour\s+([\d,]+(?:\.\d+)?)/i)?.[1]);
    if (closing != null) entry.closing = closing;
    balances.set(account, entry);
  }
  const complete = [...balances.entries()].filter(([, value]) =>
    value.opening != null && value.closing != null);
  if (!complete.length) return true;
  const normalized = normalizeDbsLrsTransactions(transactions as DbsLrsTransactionInput[]);
  const sums = new Map<string, number>();
  for (const row of normalized.rows) {
    if (row.legKind === "SECURITY" || !row.cashAccount) continue;
    const key = `${row.cashAccount}|${row.currency}`;
    sums.set(key, (sums.get(key) || 0) + row.signedCashAmount);
  }
  return complete.every(([account, value]) => {
    const movement = sums.get(`${account}|${value.currency}`);
    return movement != null &&
      Math.abs((value.opening! + movement) - value.closing!) <= 0.02;
  });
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
    "gpt-5", 16_384,
  );
  const transactionsPromise = transactionalDetails
    ? boundedCompletionJson(
      dependencies.complete, clock, deadline, DBS_TRANSACTION_PROMPT,
      transactionalDetails, "gpt-5-mini", 8_192,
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
      transactionalDetails, "gpt-5", 12_288,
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

  if (!groups.length) return null;
  const normalizedTransactions = isDbsStatement
    ? normalizeDbsLrsTransactions(Array.isArray(input.transactions) ? input.transactions as DbsLrsTransactionInput[] : [])
    : { rows: [], errors: [] };
  if (isDbsStatement) {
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
  const summaryEndOffset = rawLines.slice(summaryStart + 1).findIndex(line => /^Total Investment\b/i.test(line));
  const summaryLines = rawLines.slice(
    summaryStart + 1,
    summaryEndOffset < 0 ? rawLines.length : summaryStart + 1 + summaryEndOffset + 1,
  );
  const reportingCurrency = rawLines[summaryStart].match(/^Investment Statement\s+([A-Z]{3})\s+equivalent$/i)?.[1]?.toUpperCase() || "SGD";
  const grandTotal = printedTotalForLabel(summaryLines, "Total Asset");
  if (grandTotal === null) {
    throw new Error("The DBS Investment Statement total could not be read. Nothing was staged.");
  }

  const topLevelTotals = new Map<string, number>();
  for (const label of ["Cash and Cash Investments", "Equity", "Fixed Income", "Fund"]) {
    const amount = printedTotalForLabel(summaryLines, label);
    if (amount !== null) topLevelTotals.set(label.toLowerCase(), amount);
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
  const groups = result.groups.map(group => {
    const classification = String(group.classification || group.subcategory).trim();
    const normalized = classification.toLowerCase();
    let reportingTotal = detailedTotals.get(normalized) ?? null;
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
    throw new Error(
      `The DBS section totals (${reportingCurrency} ${coveredTotal.toFixed(2)}) do not match Total Asset (${reportingCurrency} ${grandTotal.toFixed(2)}). Nothing was staged.`,
    );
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
    /\bYour\s+Total\s+Equity\b/i.test(rawText) &&
    /\bStatement\s+as\s+of\b/i.test(rawText);
  return isDbsStatement ? "dbs-investment-statement" : null;
}

export async function tryParseWealthRegisterPdf(
  buffer: Buffer,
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
      if (!normalized) {
        throw new Error("The DBS Portfolio Details tables could not be parsed reliably. Nothing was staged.");
      }
      if (deterministic.transactionalText &&
          !dbsExtractedCashBalancesMatch(deterministic.transactionalText, deterministic.extraction.transactions as unknown[])) {
        throw new Error("The DBS cash transactions do not reproduce the statement balances. Nothing was staged; please retry the original statement.");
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
  const holdingsJson = reportKind === "dbs-investment-statement"
    ? await extractDbsStatementJson(extractionText, sections?.transactionalDetails || null, {
      complete, clock, deadline,
    })
    : await boundedCompletionJson(
      complete, clock, deadline, PROMPT,
      `Detected report kind: ${reportKind}\n\n${extractionText}`,
      "gpt-5", 16_384,
    );
  if (!holdingsJson) return null;
  const normalized = normalizeWealthRegisterPdfExtraction(holdingsJson, reportKind);
  if (!normalized) return null;
  return reportKind === "dbs-investment-statement" && sections
    ? applyDbsStatementReportingTotals(normalized, rawText, sections.portfolioDetails)
    : normalized;
}