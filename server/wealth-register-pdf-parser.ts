import { PDFParse } from "pdf-parse";
import { openai } from "./replit_integrations/image/client";
import type {
  WealthGroup,
  WealthHolding,
  WealthRegisterResult,
} from "./wealth-register-parser";

type ExtractedHolding = Partial<WealthHolding> & {
  companyName?: unknown;
  entityName?: unknown;
  accountId?: unknown;
  currency?: unknown;
};

type ExtractedGroup = {
  section?: unknown;
  subcategory?: unknown;
  asOfDate?: unknown;
  currency?: unknown;
  holdings?: unknown;
};

const PROMPT = `Extract this supported DBS investment holdings report into JSON.

The input is either:
- a DBS Wealth Register Report, or
- a DBS Consolidated/Investment Statement containing a "Portfolio Details" section and a "Your Total Equity" table.

Return only valid JSON with this shape:
{
  "reportTitle": "string",
  "reportDate": "YYYY-MM-DD or null",
  "groups": [{
    "section": "lrs, equity, or another report section",
    "subcategory": "the portfolio/sub-category heading",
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
    }]
  }]
}

Rules:
1. Extract only LRS, Mutual Fund, and direct Stock groups. Do not extract PMS, private equity, real estate, insurance, fixed income, or cash.
2. Preserve each LRS sub-category as its own group.
3. A holding identity often appears as "Company (Entity:Account:Currency)"; split those fields.
4. Numbers must be plain numbers, not formatted strings. Use null when absent.
5. Skip subtotal and total rows when detailed holdings exist.
6. If LRS is collapsed and only its aggregate value is available, return one lrs group containing one holding named "LRS Summary", quantity 1, currency INR, and the aggregate purchase/current/gain values. Do not add this summary when detailed LRS holdings exist.
7. For a DBS Consolidated/Investment Statement, extract every detailed position under "Your Total Equity" into one group with section "lrs" and subcategory "DBS Singapore Equity". This includes ordinary shares, equity-linked notes, and participation certificates, but not the table's total rows.
8. For that statement format, use each row's native currency values: Cost Value as purchaseValue, Market Value as currentValue, Cost Price as avgCost, Market Price as marketPrice, and Unrealized P/L as gainValue. Do not use the SGD-equivalent "Value in SGD" as currentValue.
9. For that statement format, use the customer name as entityName and the Portfolio Number as accountId.
10. Never invent missing holdings or values.`;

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

export function normalizeWealthRegisterPdfExtraction(
  value: unknown,
): WealthRegisterResult | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  if (!Array.isArray(input.groups)) return null;
  const errors: string[] = [];
  const groups: WealthGroup[] = [];

  for (const rawGroup of input.groups as ExtractedGroup[]) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const section = text(rawGroup.section).toLowerCase();
    const subcategory = text(rawGroup.subcategory);
    const assetType = classify(section, subcategory);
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
      });
      if (isSummary) {
        errors.push("The PDF contains a collapsed LRS total. Review and assign this summary holding before relying on instrument-level analysis.");
      }
    }
    if (!holdings.length) continue;
    groups.push({
      groupKey: `${section}::${subcategory}`,
      subcategory,
      section,
      assetType,
      asOfDate: isoDate(rawGroup.asOfDate) || isoDate(input.reportDate),
      currency: groupCurrency,
      holdings,
    });
  }

  if (!groups.length) return null;
  return {
    isWealthRegister: true,
    reportTitle: text(input.reportTitle) || "Wealth Register Report (PDF)",
    reportDate: isoDate(input.reportDate),
    groups,
    errors,
  };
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
  const response = await openai.chat.completions.create({
    model: "gpt-5",
    messages: [
      { role: "system", content: PROMPT },
      { role: "user", content: `Detected report kind: ${reportKind}\n\n${rawText.slice(0, 100_000)}` },
    ],
    max_completion_tokens: 16_384,
  });
  const content = response.choices[0]?.message?.content || "";
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return null;
  return normalizeWealthRegisterPdfExtraction(JSON.parse(match[0]));
}