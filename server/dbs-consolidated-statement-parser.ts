import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeDbsIsin, normalizeDbsSecurityCode } from "./dbs-statement-identifiers";

// Keep this in step with cas-parser: the worker is emitted beside the server
// bundle, while development uses the installed pdfjs worker.
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
  process.env.NODE_ENV === "production"
    ? path.resolve(process.cwd(), "dist/pdf.worker.mjs")
    : path.resolve(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"),
).href;

export type DbsPositionedItem = { x: number; text: string };
export type DbsPositionedLine = { page: number; y: number; items: DbsPositionedItem[]; line: string };
export type DbsPositionedPage = { page: number; lines: DbsPositionedLine[] };
export type DbsDeterministicResult =
  | { recognized: false }
  | { recognized: true; extraction: Record<string, unknown>; rawText: string; portfolioText: string; transactionalText: string | null };

const number = (value: string | undefined): number | null => {
  if (!value) return null;
  const trimmed = value.trim();
  const negative = /^\(.*\)$/.test(trimmed);
  const parsed = Number(trimmed.replace(/[$,()]/g, ""));
  return Number.isFinite(parsed) ? (negative ? -Math.abs(parsed) : parsed) : null;
};
const date = (value: string | undefined): string | null => {
  const found = value?.match(/(\d{1,2})[-/ ]([A-Z]{3}|\d{1,2})[-/ ](\d{4})/i);
  if (!found) return null;
  const months: Record<string, string> = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
  const month = months[found[2].toUpperCase()] || String(found[2]).padStart(2, "0");
  return `${found[3]}-${month}-${found[1].padStart(2, "0")}`;
};
const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const currencies = /\b(USD|SGD|EUR|GBP|AUD|HKD|JPY|CHF|CAD|NZD)\b/g;
const dates = /\b\d{1,2}[-/][A-Z]{3}[-/]\d{4}\b/ig;
const amounts = /(?:\([\d,]+(?:\.\d+)?\)|-?[\d,]+(?:\.\d+)?)/g;
const currencyFrom = (value: string) =>
  value.match(/\b(USD|SGD|EUR|GBP|AUD|HKD|JPY|CHF|CAD|NZD)\b/i)?.[1]?.toUpperCase();

/** Extracts real positioned text rather than relying on PDF reading order. */
export async function extractDbsPositionedPages(data: Uint8Array, password?: string): Promise<DbsPositionedPage[]> {
  const task = pdfjs.getDocument({ data, password });
  const doc = await task.promise;
  try {
    const pages: DbsPositionedPage[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const content = await (await doc.getPage(pageNumber)).getTextContent();
      const buckets: Array<{ y: number; items: DbsPositionedItem[] }> = [];
      for (const item of content.items as Array<{ str?: string; transform: number[] }>) {
        if (!item.str?.trim()) continue;
        const y = item.transform[5];
        let bucket = buckets.find(candidate => Math.abs(candidate.y - y) <= 2);
        if (!bucket) { bucket = { y, items: [] }; buckets.push(bucket); }
        bucket.items.push({ x: Math.round(item.transform[4]), text: item.str.trim() });
      }
      pages.push({ page: pageNumber, lines: buckets
        .map(bucket => ({ page: pageNumber, y: bucket.y, items: bucket.items.sort((a, b) => a.x - b.x), line: clean(bucket.items.sort((a, b) => a.x - b.x).map(item => item.text).join(" ")) }))
        .sort((a, b) => b.y - a.y) });
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}

function sectionFor(line: string): "Cash" | "Equity" | "Fixed Income" | "Fund" | "Alternatives" | null {
  if (/^(?:your\s+)?total\s+cash|cash\s+and\s+cash\s+(?:investments|equivalents)/i.test(line)) return "Cash";
  if (/^(?:your\s+)?total\s+(?:equity|equities)\b/i.test(line)) return "Equity";
  if (/^(?:your\s+)?total\s+fixed\s+income/i.test(line)) return "Fixed Income";
  if (/^(?:your\s+)?total\s+fund/i.test(line)) return "Fund";
  if (/^(?:your\s+)?total\s+alternatives\b/i.test(line)) return "Alternatives";
  return null;
}

function isFundClassificationLine(row: DbsPositionedLine): boolean {
  return row.items.some(item =>
    item.x < 250 && /^(?:Mutual Fund|Alternatives Fund)$/i.test(clean(item.text)),
  );
}

function fundClassification(row: DbsPositionedLine): string {
  return clean(row.items.find(item =>
    item.x < 250 && /^(?:Mutual Fund|Alternatives Fund)$/i.test(clean(item.text)),
  )?.text || "");
}

function action(line: string): string | null {
  // Knock-in may deliver shares; knockout may pay principal plus coupon.
  // Both terminate the note, but neither proves a cash settlement amount.
  if (/\bknock(?:ed)?[\s-]*(?:in|out)\b/i.test(line)) return "REDEMPTION";
  if (/\bsell|sale|redemption\b/i.test(line)) return /\bredemption\b/i.test(line) ? "REDEMPTION" : "SELL";
  if (/\bbuy|purchase\b/i.test(line)) return "BUY";
  if (/\bsubscription\b/i.test(line)) return "SUBSCRIPTION";
  if (/\bdividend\b/i.test(line)) return "DIVIDEND";
  if (/\binterest\b/i.test(line)) return "INTEREST";
  if (/\bfee|charge\b/i.test(line)) return "FEE";
  if (/\bsplit\b/i.test(line)) return "SPLIT";
  if (/\bfx|foreign exchange\b/i.test(line)) return /\b(?:out|sell)\b/i.test(line) ? "FX_OUT" : "FX_IN";
  if (/\b(?:debit|withdrawal|transfer out)\b/i.test(line)) return "CASH_TRANSFER_OUT";
  if (/\b(?:credit|deposit|transfer in)\b/i.test(line)) return "CASH_TRANSFER_IN";
  return null;
}

function transactionClassification(table: string): string | null {
  if (/^Alternatives\s+Transactions?\b/i.test(table)) return "Alternatives";
  if (/^Alternatives Fund\b/i.test(table)) return "Alternatives Fund";
  if (/^Mutual Fund\b/i.test(table)) return "Mutual Fund";
  if (/^Equity\b/i.test(table)) return "Equity";
  if (/^Fixed Income\b/i.test(table)) return "Fixed Income";
  // "Fund Transaction" alone is not precise enough to distinguish the
  // statement's Mutual Fund and Alternatives Fund classifications.
  return null;
}

/**
 * Deterministic parser for the DBS Consolidated Investment Statement's
 * positioned tables. It deliberately reports false only for an unrecognised
 * layout; callers must surface validation failures, never fall back to AI.
 */
export function parseDbsConsolidatedPositionedPages(pages: DbsPositionedPage[]): DbsDeterministicResult {
  const all = pages.flatMap(page => page.lines);
  const rawText = all.map(row => row.line).join("\n");
  // Contents pages repeat the headings. Anchor on the last actual Total Asset
  // whose page is a Portfolio Details page, rather than on a later repeated
  // page header (which can appear after the table has begun).
  const portfolioAsset = all.map((row, index) => ({ row, index })).filter(({ row }) =>
    /\bYour Total (?:Assets?|Cash and Cash Equivalents)\b/i.test(row.line) &&
    all.some(candidate => candidate.page === row.page && /\bPortfolio Details\b/i.test(candidate.line)),
  ).at(-1)?.index ?? -1;
  const portfolioStart = portfolioAsset;
  // Portfolio/account marks and the actual tables identify this layout.
  // Equity is not a mandatory heading (cash/fund-only statements are valid).
  if (portfolioAsset < 0 || !/DBS Bank Ltd/i.test(rawText)) return { recognized: false };
  const transactionalStart = all.findIndex((row, index) => index > portfolioAsset && /\b(?:Your |Investment )?Transactional Details\b/i.test(row.line));
  if (transactionalStart < 0) {
    throw new Error(
      "The recognized DBS statement layout has no Transactional Details section. Nothing was staged.",
    );
  }
  let portfolioLines = all.slice(portfolioAsset, transactionalStart < 0 ? all.length : transactionalStart);
  const transactionalEnd = transactionalStart < 0
    ? -1
    : all.findIndex((row, index) => index > transactionalStart && /\bAdditional Information\b/i.test(row.line));
  const transactionLines = transactionalStart < 0
    ? []
    : all.slice(transactionalStart, transactionalEnd < 0 ? all.length : transactionalEnd);
  const statementDate = date(rawText.match(/Statement as of\s*:?\s*([^\n]+)/i)?.[1]);
  const explicitCustomer = clean(rawText.match(
    /(?:Customer Name|Name)\s*:?\s*([A-Za-z][A-Za-z .'-]+)/i,
  )?.[1] || "");
  const firstPageCustomer = clean(pages[0]?.lines.find(row =>
    row.y > 450 &&
    row.items[0]?.x < 100 &&
    /^[A-Z][A-Z .'-]{5,}$/.test(row.line) &&
    !/\b(?:DBS|PAGE|STATEMENT|RELATIONSHIP|REFERENCE)\b/i.test(row.line),
  )?.line || "");
  const customer = explicitCustomer || firstPageCustomer;
  const portfolio = clean(rawText.match(/Portfolio (?:No\.?|Number)\s*:?\s*([A-Z0-9-]+)/i)?.[1] || "");
  const printedPortfolios = all.flatMap(row => {
    const match = row.line.match(/Portfolio (?:No\.?|Number)\s*:?\s*([A-Z0-9-]+)/i);
    return match ? [match[1].toUpperCase()] : [];
  });
  if (new Set(printedPortfolios).size > 1) {
    throw new Error("DBS pages identify different portfolio numbers. Nothing was staged.");
  }
  const groups = new Map<string, { section: string; classification: string; subcategory: string; asOfDate: string | null; currency: string; holdings: unknown[] }>();
  const expectedReportingTotals = new Map<string, number>();
  const parsedReportingTotals = new Map<string, number>();
  const validationErrors: string[] = [];
  const reportWarnings: string[] = [];
  const consumedIsins = new Map<string, number>();
  let section: ReturnType<typeof sectionFor> = null;
  let classification = "";
  const inBand = (items: DbsPositionedItem[], min: number, max: number) =>
    items.filter(item => item.x >= min && item.x < max).map(item => item.text);
  // The newer cash-equivalents statement widens Quantity/Description and
  // shifts the native value columns. Recognize its actual printed header,
  // rather than widening the legacy bands and mixing adjacent columns.
  const descriptionHeader = /^(?:Description|Security Description|Investment Description)$/i;
  const securityHeader = /^(?:Security Code|Security Identifier|ISIN\/Security Code)$/i;
  const costHeader = /^(?:Cost Value|Book Cost|Purchase Cost)$/i;
  const pageOffsets = new Map<number, number>();
  for (const page of pages) {
    const offsets = page.lines.flatMap(row => {
      const description = row.items.find(item => descriptionHeader.test(clean(item.text)));
      const code = row.items.find(item => securityHeader.test(clean(item.text)));
      const cost = row.items.find(item => costHeader.test(clean(item.text)));
      if (!description || !code || !cost) return [];
      const offset = description.x - 168;
      return Math.abs(offset) <= 100 &&
        Math.abs(code.x - 386 - offset) <= 8 && Math.abs(cost.x - 450 - offset) <= 8 ? [offset] : [];
    });
    if (offsets.length && offsets.every(offset => Math.abs(offset - offsets[0]) <= 2)) {
      pageOffsets.set(page.page, offsets[0]);
    }
  }
  const wideHoldingPages = new Set(pageOffsets.keys());
  // Translate only Portfolio Details coordinates. Original text, PDFs and
  // independently validated transaction coordinates remain untouched.
  portfolioLines = portfolioLines.map(row => ({
    ...row, items: row.items.map(item => ({ ...item, x: item.x - (pageOffsets.get(row.page) || 0) })),
  }));
  const quantityEnd = (row: DbsPositionedLine) => wideHoldingPages.has(row.page) ? 168 : 136;
  const isCurrency = (value: string | undefined) => !!value && /^(USD|SGD|EUR|GBP|AUD|HKD|JPY|CHF|CAD|NZD)$/i.test(value);
  const isHoldingStart = (row: DbsPositionedLine) =>
    isCurrency(row.items.find(item => item.x >= 25 && item.x < 85)?.text) &&
    row.items.some(item => item.x >= 85 && item.x < quantityEnd(row) && number(item.text) !== null);
  const reportingKey = (groupSection: string, groupClassification: string) =>
    `${groupSection}|${groupClassification}`;
  const rowLabel = (row: DbsPositionedLine) =>
    clean(row.items.find(item => item.x < 250)?.text || "");
  const rowTotal = (row: DbsPositionedLine) => {
    const values = row.items
      .filter(item => item.x >= 640 && item.x < 780)
      .map(item => number(item.text))
      .filter((value): value is number => value !== null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  let eligibleHoldingRows = 0;
  let parsedHoldingRows = 0;
  for (let index = 0; index < portfolioLines.length; index++) {
    const row = portfolioLines[index];
    const printedLabel = rowLabel(row);
    if (/^(?:Cash(?: and Cash Equivalents)?|Equity|Total Equities|Fixed Income|Total Alternatives)$/i.test(printedLabel)) {
      const total = rowTotal(row);
      if (total !== null) {
        const canonical = /^fixed income$/i.test(printedLabel)
          ? "Fixed Income"
          : /^total alternatives$/i.test(printedLabel) ? "Alternatives"
          : /^(?:equity|total equities)$/i.test(printedLabel) ? "Equity" : "Cash";
        expectedReportingTotals.set(reportingKey(canonical, canonical), total);
      }
    }
    if (/^(?:Mutual Fund|Alternatives Fund)$/i.test(printedLabel)) {
      const total = rowTotal(row);
      if (total !== null) {
        const canonical = /^mutual fund$/i.test(printedLabel) ? "Mutual Fund" : "Alternatives Fund";
        expectedReportingTotals.set(reportingKey("Fund", canonical), total);
      }
    }
    const foundSection = sectionFor(row.line);
    if (foundSection) { section = foundSection; classification = foundSection; continue; }
    if (!section || /(?:quantity|cost value|market value|unrealized|allocation|security code|isin)/i.test(row.line)) continue;
    // Fund sub-totals carry numeric values but their label is the exact
    // classification which must be retained for following row blocks.
    if (section === "Fund" && isFundClassificationLine(row)) {
      classification = fundClassification(row);
      continue;
    }
    if (/\b(?:total|sub total)\b/i.test(row.line)) continue;
    if (!isHoldingStart(row)) continue;
    eligibleHoldingRows++;
    const end = portfolioLines.findIndex((candidate, candidateIndex) => candidateIndex > index &&
      (sectionFor(candidate.line) || isHoldingStart(candidate) ||
        (section === "Fund" && isFundClassificationLine(candidate)) ||
        /\b(?:Your )?Transactional Details\b/i.test(candidate.line)));
    const block = portfolioLines.slice(index, end < 0 ? portfolioLines.length : end);
    const items = block.filter(candidate => !candidate.items.some(item => descriptionHeader.test(clean(item.text))))
      .flatMap(candidate => candidate.items);
    const wide = wideHoldingPages.has(row.page);
    const currency = inBand(row.items, 25, 85).find(isCurrency)?.toUpperCase() || currencyFrom(row.line);
    if (!currency) {
      validationErrors.push("A Portfolio Details row has no unambiguous currency.");
      continue;
    }
    const codeValues = inBand(items, wide ? 364 : 315, wide ? 435 : 410).map(clean).filter(Boolean);
    const labeledIsin = (value: string) => /^ISIN(?:\s*[:#]\s*|\s+)[A-Z]{2}/i.test(value) && !!normalizeDbsIsin(value);
    const labeledCode = (value: string) => /^(?:Security Code|Ticker|Bloomberg Code)\s*[:#]\s*\S+/i.test(value);
    const isin = [...codeValues, ...items.filter(item => labeledIsin(item.text)).map(item => item.text)]
      .find(value => !!normalizeDbsIsin(value)) || null;
    // Prefer the printed market/security code and retain ISIN separately.
    // Some DBS fund codes contain a currency suffix such as "ID(USD)", which
    // is not shaped like an ordinary two-letter exchange suffix.
    const code = codeValues.find(value =>
      value !== isin &&
      /[A-Z]/i.test(value) &&
      !/^(?:Average|Leader|Laggard|Not Rated)\b/i.test(value)
    ) || normalizeDbsSecurityCode(items.find(item => labeledCode(item.text))?.text) || normalizeDbsIsin(isin);
    const name = clean(items.filter(item => !labeledIsin(item.text) && !labeledCode(item.text))
      .filter(item => item.x >= (wide ? 168 : 135) && item.x < (wide ? 364 : 335)).map(item => item.text).join(" "));
    if (!name) {
      validationErrors.push("A Portfolio Details row has no unambiguous instrument description.");
      continue;
    }
    if (section === "Fund" && classification === "Fund") {
      validationErrors.push("A fund holding is not under an exact printed fund classification.");
      continue;
    }
    const key = `${section}|${classification}`;
    if (!groups.has(key)) groups.set(key, { section, classification, subcategory: classification, asOfDate: statementDate, currency, holdings: [] });
    const at = (min: number, max: number, which = 0) => number(inBand(items, min, max).filter(value => number(value) !== null)[which]);
    const quantity = number(inBand(row.items, 85, quantityEnd(row)).find(value => number(value) !== null));
    const fund = section === "Fund";
    // The modern Alternatives table adds commitment/contribution columns.
    // Its printed header, not the surrounding Equity table, owns the bands.
    const alternatives = section === "Alternatives";
    if (alternatives && (!wide || !portfolioLines.filter(candidate => candidate.page === row.page).some(candidate =>
      candidate.items.some(item => item.text === "Net Capital Contribution" && item.x >= 490 && item.x < 530)))) {
      validationErrors.push("An Alternatives table has unsupported positioned columns.");
      continue;
    }
    const marketMin = wide ? alternatives ? 580 : 510 : fund ? 550 : 460;
    const marketMax = wide ? alternatives ? 642 : 580 : fund ? 640 : 535;
    const valueMin = wide ? alternatives ? 642 : 580 : fund ? 640 : 535;
    const valueMax = wide ? alternatives ? 720 : 642 : fund ? 720 : 647;
    const marketValues = inBand(items, marketMin, marketMax);
    const valueValues = inBand(items, valueMin, valueMax);
    const nativeCurrentValue = section === "Cash"
      ? quantity
      : number(valueValues.find(value => number(value) !== null));
    const reportingValue = at(720, 780);
    const reportingAccrued = section === "Fixed Income" ? at(640, 720) : 0;
    if (nativeCurrentValue === null || reportingValue === null) {
      validationErrors.push("A Portfolio Details row has unresolved native or reporting value columns.");
      continue;
    }
    if (section !== "Cash" && (!(quantity && quantity > 0) || !code)) {
      validationErrors.push(`A ${classification} Portfolio Details row on page ${row.page} has unresolved quantity or identity.`);
      continue;
    }
    const holding: Record<string, unknown> = {
      companyName: name, entityName: customer, accountId: portfolio, currency, quantity: section === "Cash" ? 1 : quantity,
      purchaseValue: section === "Cash" ? null : at(wide ? 435 : 410, wide ? alternatives ? 490 : 510 : 460, 0),
      avgCost: section === "Cash" ? null : at(wide ? 435 : 410, wide ? alternatives ? 490 : 510 : 460, 1),
      marketPrice: section === "Cash" ? null : number(marketValues.find(value => number(value) !== null)),
      currentValue: nativeCurrentValue,
      gainValue: section === "Cash" ? null : number(valueValues.filter(value => number(value) !== null)[1]),
      allocationPct: section === "Cash" ? null : at(780, 900),
      valuationDate: section === "Cash"
        ? statementDate
        : date(marketValues.find(value => date(value))) || statementDate,
      securityCode: code,
      isin,
    };
    const evidence = block.map(line => line.line).join(" ");
    holding.issuer = clean(evidence.match(
      /Issuer\s*:?\s*(.+?)(?=;\s*Custodian|,\s*Maturity|\s+Coupon(?: Rate)?\s*:|$)/i,
    )?.[1] || "") || null;
    holding.couponRate = clean(evidence.match(/Coupon(?: Rate)?\s*:?\s*([\d.]+%?)/i)?.[1] || "") || null;
    holding.maturityDate = date(evidence.match(
      /Maturity(?: Date)?\s*:?\s*(\d{1,2}[-/][A-Z]{3}[-/]\d{4})/i,
    )?.[1]);
    const ratingText = clean(inBand(items, 335, 410).join(" "));
    holding.creditRating =
      ratingText.match(/\(([A-Z+-]{1,5})\)/i)?.[1]?.toUpperCase() ||
      (/\bNot Rated\b/i.test(ratingText) ? "Not Rated" : null);
    groups.get(key)!.holdings.push(holding);
    if (isin) {
      const identity = normalizeDbsIsin(isin)!;
      consumedIsins.set(identity, (consumedIsins.get(identity) || 0) + 1);
    }
    parsedHoldingRows++;
    parsedReportingTotals.set(
      reportingKey(section, classification),
      (parsedReportingTotals.get(reportingKey(section, classification)) || 0) +
        reportingValue + (reportingAccrued || 0),
    );
    index += block.length - 1;
  }
  const printedIsins = new Map<string, number>();
  for (const row of portfolioLines) for (const item of row.items.filter(item => item.x >= 335 && item.x < 450)) {
    const identity = normalizeDbsIsin(item.text);
    if (identity) printedIsins.set(identity, (printedIsins.get(identity) || 0) + 1);
  }
  if ([...printedIsins].some(([identity, count]) => count > (consumedIsins.get(identity) || 0))) {
    validationErrors.push("A printed security identity has no complete parsed holding row. Upload all Portfolio Details rows.");
  }
  if (eligibleHoldingRows !== parsedHoldingRows) {
    validationErrors.push("Not every Portfolio Details instrument row was consumed.");
  }
  for (const [key, expected] of expectedReportingTotals) {
    const parsed = parsedReportingTotals.get(key);
    if (expected > 0 && parsed === undefined) {
      validationErrors.push("A nonzero printed Portfolio Details classification has no parsed holdings.");
      continue;
    }
    if (parsed !== undefined && Math.abs(parsed - expected) > 0.05) {
      reportWarnings.push(`Portfolio Details ${key}: sum of parsed holding values SGD ${parsed.toFixed(2)}; printed subtotal SGD ${expected.toFixed(2)}; difference SGD ${(expected - parsed).toFixed(2)}. Save the individual printed holding values, not a balancing adjustment.`);
    }
  }
  // A DBS "Fund Transaction" header does not name its fund subcategory.
  // Use the exact security code and currency from this same statement's
  // classified Portfolio Details, but never guess for exited/unknown funds.
  const fundClassifications = new Map<string, Set<string>>();
  for (const group of groups.values()) {
    if (group.section !== "Fund" && group.section !== "Alternatives") continue;
    for (const holding of group.holdings) {
      const values = holding as Record<string, unknown>;
      const code = clean(String(values.securityCode || "")).toUpperCase();
      const currency = String(values.currency || "").toUpperCase();
      if (!code || !currency) continue;
      const key = `${code}|${currency}`;
      if (!fundClassifications.has(key)) fundClassifications.set(key, new Set());
      fundClassifications.get(key)!.add(group.classification);
    }
  }
  const transactions: Record<string, unknown>[] = [];
  let table = "";
  let ordinal = 0;
  let cashAccount: string | null = null;
  let afterClosingBalance = false;
  let pendingSection = false;
  let eligibleTransactionRows = 0;
  let parsedTransactionRows = 0;
  const isTransactionStart = (row: DbsPositionedLine) =>
    row.items.some(item => item.x >= 25 && item.x < 90 && date(item.text));
  const isTransactionTable = (row: DbsPositionedLine) =>
    /(?:Cash|Equity|Fixed Income|Fund|Alternatives)\s+Transaction/i.test(row.line);
  const isAccountLine = (row: DbsPositionedLine) => /\bAccount\s+No\./i.test(row.line);
  const isPendingHeading = (row: DbsPositionedLine) =>
    /^\s*Pending\s+settlement\s+transactions\s*:?\s*$/i.test(row.line);
  const isTransactionSummary = (row: DbsPositionedLine) =>
    /\b(?:balance carried|balance in your favour|total)\b/i.test(row.line) ||
    /^\d{1,2}[-/][A-Z]{3}[-/]\d{4}\s+Balance\b/i.test(row.line);
  const isTransactionNoise = (row: DbsPositionedLine) =>
    /\b(?:Statement as of|Portfolio Number|Relationship Manager|Reference Currency|Transaction Date|Value Date|Transaction Ref|Transaction Type|Details|Security Code|Quantity|Price|Settlement Amount|Page:|DBS Bank Ltd|Co\. Reg\. No\.)\b/i.test(row.line);
  const isPotentialTransactionStart = (row: DbsPositionedLine) =>
    isTransactionStart(row) || (
      !isTransactionNoise(row) &&
      row.items.some(item => item.x < 250 && !!date(item.text))
    );
  const hasUnattachedReference = (row: DbsPositionedLine) =>
    row.items.some(item => item.x < 250 && /^\d{5,}$/.test(clean(item.text)));
  for (let index = 0; index < transactionLines.length; index++) {
    const row = transactionLines[index];
    if (isTransactionTable(row)) {
      const nextTable = clean(row.line);
      // A page break repeats the same table header and account, including
      // between a pending heading and the rows that follow it.
      if (nextTable !== table) { afterClosingBalance = false; pendingSection = false; }
      table = nextTable;
      continue;
    }
    const account = row.line.match(/Account\s+No\.?\s+(MCSA\s+[A-Z0-9 -]+-[A-Z]{3}-\d+)/i)?.[1];
    if (account) {
      const nextAccount = clean(account);
      if (nextAccount !== cashAccount) { afterClosingBalance = false; pendingSection = false; }
      cashAccount = nextAccount;
      continue;
    }
    if (/Balance\s+in\s+your\s+favour/i.test(row.line)) { afterClosingBalance = true; continue; }
    if (/^\d{1,2}[-/][A-Z]{3}[-/]\d{4}\s+Balance\s+[\d,.]+\s*$/i.test(row.line)) {
      afterClosingBalance = true;
      continue;
    }
    if (isPendingHeading(row)) {
      if (/cash\s+transaction/i.test(table) && !afterClosingBalance) {
        validationErrors.push("Pending cash settlement activity is not after a printed cash closing balance.");
      }
      pendingSection = true;
      continue;
    }
    if (!table || isTransactionSummary(row)) continue;
    if (!isTransactionStart(row)) {
      if (isPotentialTransactionStart(row) || hasUnattachedReference(row)) {
        validationErrors.push(
          "A Transactional Details activity row moved outside the supported positioned columns.",
        );
      }
      continue;
    }
    eligibleTransactionRows++;
    const end = transactionLines.findIndex((candidate, candidateIndex) => candidateIndex > index &&
      (isPotentialTransactionStart(candidate) || isTransactionTable(candidate) ||
        isAccountLine(candidate) || isTransactionSummary(candidate) || isPendingHeading(candidate)));
    const block = transactionLines.slice(index, end < 0 ? transactionLines.length : end);
    const items = block.flatMap(candidate => candidate.items);
    const transactionDate = date(inBand(row.items, 25, 112).join(" "));
    const cash = /cash\s+transaction/i.test(table);
    if (cash && afterClosingBalance && !pendingSection) {
      validationErrors.push("Cash activity after the closing balance is not identified as pending settlement.");
      continue;
    }
    const reference = clean(inBand(items, cash ? 170 : 25, cash ? 221 : 112)
      .find(value => /^\d{5,}$/.test(clean(value))) || "");
    if (!reference || !transactionDate) {
      validationErrors.push(`A Transactional Details activity row on page ${row.page} has unresolved ${!reference ? "reference" : "date"}.`);
      continue;
    }
    const currency = (cash ? cashAccount?.match(/-([A-Z]{3})-\d+$/)?.[1] : inBand(items, 770, 900).find(isCurrency))?.toUpperCase() || "";
    if (!currency) {
      validationErrors.push("A Transactional Details activity row has unresolved currency.");
      continue;
    }
    const actionText = clean(inBand(items, cash ? 221 : 112, cash ? 336 : 246).join(" "));
    const debit = cash ? number(inBand(items, 610, 690).filter(value => number(value) !== null)[0]) : null;
    const credit = cash ? number(inBand(items, 690, 750).filter(value => number(value) !== null)[0]) : null;
    if (cash && ((debit === null) === (credit === null))) {
      validationErrors.push("A cash activity row does not map to exactly one debit or credit column.");
      continue;
    }
    // DBS prints the same Forex / Client Money Transfer type on both sides of
    // the cash ledger. The printed debit or credit column, not the label,
    // establishes direction. Do not infer direction for security activity.
    const rowAction = cash && /^Forex\s*\((?:Quoted|Board) Rate\)$/i.test(actionText)
      ? (credit !== null ? "FX_IN" : "FX_OUT")
      : cash && /^Client Money Transfer$/i.test(actionText)
        ? (credit !== null ? "CASH_TRANSFER_IN" : "CASH_TRANSFER_OUT")
        : action(actionText);
    const reviewedAction = rowAction || "REVIEW";
    const securityCode = cash ? null : clean(inBand(items, 246, 349).join(" ")) || null;
    const fundMatches = securityCode ? fundClassifications.get(`${securityCode.toUpperCase()}|${currency}`) : null;
    const classification = cash ? null : transactionClassification(table) ||
      (/^Fund\s+Transaction/i.test(table) && fundMatches?.size === 1 ? [...fundMatches][0] : null);
    const securityName = clean(inBand(items, 336, 642).join(" "));
    const quantity = cash ? 0 : number(inBand(items, 642, 730).find(value => number(value) !== null)) || 0;
    const amount = cash ? null : number(inBand(items, 749, 900).filter(value => number(value) !== null).at(-1));
    // A printed stock split changes share count without a settlement amount.
    // A redemption can print a security quantity before its settlement is
    // priced. Preserve its quantity but never turn its missing amount into zero.
    // An unfamiliar movement can refer to an exited code absent from closing
    // holdings. Preserve it for the existing interactive review rather than
    // rejecting a fully readable statement or guessing its classification.
    if (!cash && ((!classification && reviewedAction !== "REVIEW") || !securityCode || !securityName || !(quantity > 0) ||
      (amount === null && reviewedAction !== "SPLIT" && reviewedAction !== "REDEMPTION" && reviewedAction !== "REVIEW"))) {
      const missing = [
        !classification && reviewedAction !== "REVIEW" && "classification", !securityCode && "security code",
        !securityName && "security name", !(quantity > 0) && "quantity",
        amount === null && reviewedAction !== "SPLIT" && reviewedAction !== "REDEMPTION" && reviewedAction !== "REVIEW" && "settlement amount",
      ].filter(Boolean).join(", ");
      const printedAction = actionText.replace(/[^A-Za-z ()/-]/g, "").slice(0, 80) || "activity";
      validationErrors.push(`A security ${printedAction} row on page ${row.page} has unresolved ${missing}.`);
      continue;
    }
    transactions.push({ reference, transactionDate, valueDate: date(inBand(items, 112, cash ? 177 : 246).join(" ")), action: reviewedAction,
      securityCode,
      securityName,
      quantity,
      price: cash ? null : number(inBand(items, 642, 730).filter(value => number(value) !== null)[1]), currency,
      amount,
      debit,
      credit,
       cashAccount: cash ? cashAccount : null, rowOrdinal: ++ordinal, legKind: cash ? "CASH" : "SECURITY",
       settlementStatus: reviewedAction === "REVIEW" ? "NEEDS_ACTION" : pendingSection ? "PENDING" : amount === null && reviewedAction !== "SPLIT" && !cash ? "UNPRICED" : "SETTLED",
       pendingAfterClose: pendingSection,
       tableSource: table, classification, rawText: block.map(value => value.line).join(" ") });
    parsedTransactionRows++;
    index += block.length - 1;
  }
  if (eligibleTransactionRows !== parsedTransactionRows) {
    validationErrors.push("Not every Transactional Details activity row was consumed.");
  }
  // A security redemption often omits Settlement Amt. while the cash table
  // prints its payment under the *same reference, currency and value date*.
  // Use that explicit second leg only when it is one-to-one and settled.
  // Pending credits must not price the security leg in the current statement.
  for (const security of transactions) {
    if (security.legKind !== "SECURITY" || security.action !== "REDEMPTION" ||
        security.settlementStatus !== "UNPRICED" || !security.reference) continue;
    const matchingSecurity = transactions.filter(row =>
      row.legKind === "SECURITY" && row.action === "REDEMPTION" &&
      row.reference === security.reference && row.currency === security.currency);
    const matchingCash = transactions.filter(row =>
      row.legKind === "CASH" && row.action === "REDEMPTION" &&
      row.settlementStatus === "SETTLED" && row.reference === security.reference &&
      row.currency === security.currency && row.valueDate === security.valueDate &&
      typeof row.credit === "number" && row.credit > 0);
    if (matchingSecurity.length !== 1 || matchingCash.length !== 1) continue;
    security.amount = matchingCash[0].credit;
    security.settlementStatus = "SETTLED";
    security.settlementEvidence = "PAIRED_CASH";
  }
  if (!statementDate || !portfolio || !groups.size) {
    validationErrors.push("Required DBS statement identity or Portfolio Details data is missing.");
  }
  if (validationErrors.length) {
    throw new Error(
      `The recognized DBS statement layout could not be parsed completely (${validationErrors[0]}). Nothing was staged.`,
    );
  }
  return { recognized: true, extraction: { reportTitle: "DBS Investment Statement", reportDate: statementDate, groups: Array.from(groups.values()), transactions, reportWarnings }, rawText, portfolioText: portfolioLines.map(row => row.line).join("\n"), transactionalText: transactionLines.length ? transactionLines.map(row => row.line).join("\n") : null };
}