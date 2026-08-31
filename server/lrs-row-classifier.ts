/**
 * Pure, deliberately conservative classification for rows in LRS statements.
 * It is kept independent of routes, persistence, and pricing providers so a
 * caller must explicitly decide what to do with REVIEW rows.
 */
export type LrsRowKind =
  | "LISTED_SECURITY"
  | "INTERNATIONAL_FUND"
  | "NON_PRICEABLE"
  | "REVIEW";

export interface LrsRowClassification {
  kind: LrsRowKind;
  reason: string;
}

export type LrsRawRow = Record<string, unknown> & {
  companyName?: string | null;
  name?: string | null;
  isin?: string | null;
  accountId?: string | null;
  currency?: string | null;
  rawRowJson?: unknown;
};

const NON_PRICEABLE = /\b(?:structured (?:note|product)|equity[ -]?linked|equity linked note|fixed[ -]?coupon|coupon note|deposit|fixed deposit|term deposit|bank balance|cash(?: balance)?|private (?:equity|fund|company|placement)|venture capital|vcc|unlisted|non[ -]?priceable|no[ -]?price|not (?:priced|priceable)|unsupported|unavailable|false)\b/i;
const KNOWN_UNSUPPORTED = /(?:DBS(?: BANK)?(?:-| ).*(?:BANK|SAVINGS|INVESTMENT)|EXPORT IMPORT BANK.*\d+(?:\.\d+)?\s*%|VANGUARD FTSE ALL-WORLD UCITS ETF|AZURE POWER GLOBAL|SELAN EXPLORATION|K US EQUITIES FUND-II)/i;
const KNOWN_AMBIGUOUS = /(?:INVESCO NASDAQ 100 ETF|OPPORTUNITIES FUND)$/i;
const LISTED = /\b(?:ordinary shares?|common shares?|equity shares?|listed (?:share|stock|equity)|adr|american depositary receipt|gdr|global depositary receipt|etf|exchange[ -]?traded fund)\b/i;
const FUND = /\b(?:mutual fund|ucits|sicav|oeic|unit trust|open[ -]?ended fund|collective investment scheme)\b/i;
const COMPANY_SUFFIX = /\b(?:inc\.?|incorporated|corp\.?|corporation|ltd\.?|limited|plc|p\.?l\.?c\.?|llc|co\.?|company|ag|nv|n\.?v\.?|sa|s\.?a\.?|spa|gmbh|ab|asa|oyj|bhd|berhad|sdn|tbk)\b/i;
const ETF = /\b(?:etf|exchange[ -]?traded fund)\b/i;
const AMBIGUOUS_FUND = /\b(?:fund\s*(?:ii|iii|iv|v|2|3|4|5)|vintage|series\s*[a-z0-9]+)\b/i;
const PUBLIC_FUND = /\b(?:mutual fund|ucits|sicav|oeic|unit trust|open[ -]?ended|index fund|bond fund|equity fund|income fund|growth fund)\b/i;
const EXPLICIT_FUND = /\bfund\b/i;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value).trim()
    : "";
}

function valueFor(row: LrsRawRow, names: string[]): string {
  const raw = asRecord(row.rawRowJson);
  const wanted = new Set(names.map((name) => name.replace(/[^a-z0-9]/gi, "").toLowerCase()));
  for (const source of [row, raw]) {
    for (const [key, value] of Object.entries(source)) {
      if (wanted.has(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) {
        const found = text(value);
        if (found) return found;
      }
    }
  }
  return "";
}

function instrumentEvidence(row: LrsRawRow): string {
  return [
    valueFor(row, ["instrumentType", "instrumentClass", "assetType", "assetClass", "securityType", "productType", "productCategory", "investmentType", "category", "subCategory"]),
    valueFor(row, ["priceStatus", "pricingStatus", "priceAvailability", "isPriceable", "supported"]),
  ].filter(Boolean).join(" ");
}

function rowName(row: LrsRawRow): string {
  return valueFor(row, ["companyName", "instrumentName", "securityName", "description", "name"]);
}

/** Uses explicit statement fields before applying intentionally narrow name rules. */
export function classifyLrsRow(row: LrsRawRow): LrsRowClassification {
  const evidence = instrumentEvidence(row);
  if (NON_PRICEABLE.test(evidence)) return { kind: "NON_PRICEABLE", reason: "Explicit instrument field is not priceable." };
  if (FUND.test(evidence) || EXPLICIT_FUND.test(evidence)) return { kind: "INTERNATIONAL_FUND", reason: "Explicit instrument field identifies a public fund." };
  if (LISTED.test(evidence)) return { kind: "LISTED_SECURITY", reason: "Explicit instrument field identifies a listed security." };

  const name = rowName(row);
  if (KNOWN_UNSUPPORTED.test(name)) return { kind: "NON_PRICEABLE", reason: "This is not a currently supported NASDAQ, NYSE, or SGX instrument." };
  if (NON_PRICEABLE.test(name)) return { kind: "NON_PRICEABLE", reason: "Name identifies a deposit, structured product, private vehicle, or other non-priceable instrument." };
  if (KNOWN_AMBIGUOUS.test(name)) return { kind: "REVIEW", reason: "The name can refer to more than one public share class or instrument." };
  if (ETF.test(name)) return { kind: "LISTED_SECURITY", reason: "Name identifies an ETF." };
  // Fund-II/vintage names are frequently private vehicles; never infer a priceable fund.
  if (AMBIGUOUS_FUND.test(name)) return { kind: "REVIEW", reason: "Fund name may describe a private or vintage vehicle." };
  if (PUBLIC_FUND.test(name) || EXPLICIT_FUND.test(name)) return { kind: "INTERNATIONAL_FUND", reason: "Name identifies a public mutual fund." };
  if (COMPANY_SUFFIX.test(name)) return { kind: "LISTED_SECURITY", reason: "Name has a public-company suffix." };
  return { kind: "REVIEW", reason: "Insufficient evidence to price this instrument safely." };
}

export interface LrsReviewCandidate extends LrsRawRow {
  id?: string | null;
  holdingId?: string | null;
  portfolioId?: string | null;
}

function normalized(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

/** Stable key for one review item; underlying statement rows remain untouched. */
export function lrsReviewCandidateKey(candidate: LrsReviewCandidate): string {
  const portfolio = normalized(text(candidate.portfolioId)) || "NO_PORTFOLIO";
  const isin = normalized(valueFor(candidate, ["isin", "ISIN"]));
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `${portfolio}:isin:${isin}`;
  const name = normalized(rowName(candidate));
  const currency = normalized(valueFor(candidate, ["currency"])) || "UNKNOWN";
  if (name) return `${portfolio}:name:${name}:${currency}`;
  const id = normalized(text(candidate.holdingId) || text(candidate.id));
  return `${portfolio}:row:${id || "UNKNOWN"}`;
}

/** Preserves statement order and retains the first occurrence of each durable candidate identity. */
export function deduplicateLrsReviewCandidates<T extends LrsReviewCandidate>(candidates: T[]): T[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = lrsReviewCandidateKey(candidate);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Descriptive aliases for import callers.
export const classifyLrsInstrumentRow = classifyLrsRow;
export const dedupeLrsReviewCandidates = deduplicateLrsReviewCandidates;