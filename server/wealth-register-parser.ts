import * as XLSX from "xlsx";

export interface WealthHolding {
  companyName: string;
  entityName: string;
  accountId: string;
  currency: string;
  quantity: number;
  lotSize: number | null;
  avgCost: number | null;
  allocationPct: number | null;
  purchaseValue: number | null;
  marketPrice: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  valuationDate: string | null;
  irrPct: number | null;
  needsReview: boolean;
  rawHoldingText: string;
  rawRowJson: Record<string, any>;
  securityCode?: string | null;
  isin?: string | null;
  issuer?: string | null;
  couponRate?: string | null;
  maturityDate?: string | null;
  creditRating?: string | null;
}

export interface WealthGroup {
  groupKey: string;
  subcategory: string;
  section: string;
  assetType: "FOREIGN_STOCKS" | "MUTUAL_FUND" | "DIRECT_EQUITY";
  asOfDate: string | null;
  currency: string;
  holdings: WealthHolding[];
  /** Statement classification retained for classified LRS imports. */
  classification?: string;
  destinationModule?: "LRS";
  nativeTotals?: Record<string, number>;
  /** Printed statement subtotal in the DBS reference currency. */
  reportingTotal?: number;
  reportingCurrency?: string;
  entityResolution?: {
    extractedName: string;
    entityId: string | null;
    needsReview: boolean;
  };
  reconciliation?: any;
}

export interface WealthTransactionEvent {
  canonicalRowId: string;
  rowFingerprint: string;
  reference: string | null;
  transactionDate: string;
  valueDate: string | null;
  action: string;
  securityCode: string | null;
  securityName: string;
  quantity: number;
  price: number | null;
  currency: string;
  signedCashAmount: number | null;
  settlementStatus?: "SETTLED" | "PENDING" | "UNPRICED" | "NEEDS_ACTION" | "NONCASH";
  pendingAfterClose?: boolean;
  printedAmount?: number | null;
  nativeDebit: number | null;
  nativeCredit: number | null;
  cashAccount: string | null;
  rowOrdinal: number;
  legKind: "SECURITY" | "CASH" | "FX";
  tableSource: string;
  classification: string | null;
  linkedEventId: string;
  confidence: number;
  warnings: string[];
  rawText: string | null;
}

// Classify a group into an importable portfolio type based on its section/name.
// Returns null for buckets we intentionally do not import as equity holdings
// (Private Equity, PMS, Fixed Income, Real Estate, Cash, etc.).
function classifyAssetType(
  section: string,
  name: string
): "FOREIGN_STOCKS" | "MUTUAL_FUND" | "DIRECT_EQUITY" | null {
  if (section === "lrs") return "FOREIGN_STOCKS";
  const n = name.toLowerCase();
  if (n.includes("mutual fund")) return "MUTUAL_FUND";
  if (n.includes("stock")) return "DIRECT_EQUITY";
  return null;
}

export interface WealthRegisterResult {
  isWealthRegister: true;
  reportTitle: string;
  reportDate: string | null;
  groups: WealthGroup[];
  errors: string[];
  reportWarnings?: string[];
  sourceKind?: "wealth-register" | "dbs-investment-statement";
  transactionEvents?: WealthTransactionEvent[];
  /** Printed DBS Investment Statement total, not a sum of mixed native currencies. */
  reportingTotal?: number;
  reportingCurrency?: string;
}

const TOP_LEVEL_SECTIONS = new Set([
  "all denominated assets in inr",
  "cash", "equity", "fixed income", "alternatives",
  "real estate", "lrs", "total", "short term funds",
]);

/**
 * PDF-to-spreadsheet conversion can place contract-note footers and legal
 * boilerplate in numeric columns. They are document text, never holdings.
 */
export function isLikelyNonHoldingText(value: unknown): boolean {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return true;
  const lower = text.toLowerCase();
  const legalPatterns = [
    /\bcontract note\b/,
    /\bsebi (?:registration|registered)\b/,
    /\bterms (?:and|&) conditions\b/,
    /\bsubject to (?:the )?jurisdiction\b/,
    /\binvestor grievance\b/,
    /\brisk disclosure\b/,
    /\bunauthori[sz]ed transactions?\b/,
    /\bstatutory lev(?:y|ies)\b/,
    /\bexchange transaction charges?\b/,
    /\bstamp duty\b/,
    /\bnot (?:a )?tax invoice\b/,
    /\bissued in pursuance\b/,
    /\bregistered office\b/,
    /\bmember of (?:nse|bse|mcx|stock exchange)\b/,
    /\bplease verify (?:the )?(?:above|transactions?)\b/,
    /\bcomplaints? may be (?:addressed|sent)\b/,
    /\bwithout prejudice\b/,
  ];
  if (legalPatterns.some((pattern) => pattern.test(lower))) return true;

  const words = text.split(/\s+/);
  return text.length > 180 && words.length > 24 && /[.;:]/.test(text);
}

/** Detect a transaction document without depending on any broker's headings. */
export function looksLikeContractNoteSpreadsheet(buffer: Buffer): boolean {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return false;
  }
  const text = workbook.SheetNames.slice(0, 3)
    .flatMap((name) => {
      const rows: any[][] = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
        header: 1,
        defval: "",
        raw: false,
      });
      return rows.slice(0, 400).flatMap((row) => row.slice(0, 30));
    })
    .map((cell) => String(cell ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (!text) return false;
  if (/\bcontract note\b/.test(text)) return true;

  const semanticMarkers = [
    /\border (?:no|number|id)\b/,
    /\btrade (?:no|number|id)\b/,
    /\bbuy\s*\/\s*sell\b|\bb\/s\b/,
    /\bbrokerage\b/,
    /\bnet (?:amount|obligation|payable|receivable)\b/,
    /\bsettlement (?:no|number|id)\b/,
    /\bexchange transaction charges?\b/,
    /\btrade date\b/,
  ];
  return semanticMarkers.filter((pattern) => pattern.test(text)).length >= 3;
}

function extractIRR(val: any): number | null {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const n = parseFloat(val.replace(/[^0-9.\-]/g, ""));
    return isNaN(n) ? null : n;
  }
  return null;
}

function parseEntityBlock(holdingText: string): {
  companyName: string; entityName: string; accountId: string; currency: string;
} {
  const entityRegex = /\(([^)]*?:[^)]*?:[^)]*?)\)/g;
  const matches: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = entityRegex.exec(holdingText)) !== null) matches.push(m);

  let companyName = holdingText.replace(/\n/g, " ").trim();
  let entityName = "";
  let accountId = "";
  let currency = "";
  let needsReview = false;

  if (matches.length > 0) {
    const match = matches[matches.length - 1];
    const raw = match[1];
    companyName = holdingText.replace(match[0], "").replace(/\n/g, " ").trim();
    const parts = raw.split(":").map((p) => p.trim());
    if (parts.length >= 3) {
      entityName = parts[0];
      accountId = parts.slice(1, parts.length - 1).join(":");
      currency = parts[parts.length - 1];
    } else if (parts.length === 2) {
      entityName = parts[0];
      currency = parts[1];
    } else {
      needsReview = true;
    }
  } else {
    needsReview = true;
  }

  return { companyName, entityName, accountId, currency };
}

function parseValuationDate(val: any): string | null {
  if (!val) return null;
  if (typeof val === "string" && val.trim()) {
    const d = new Date(val.trim());
    if (!isNaN(d.getTime())) return d.toISOString().split("T")[0];
    return val.trim();
  }
  if (typeof val === "number" && val > 1) {
    const d = XLSX.SSF.parse_date_code(val);
    if (d) return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
  }
  return null;
}

export function tryParseWealthRegister(buffer: Buffer): WealthRegisterResult | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return null;
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const ws = wb.Sheets[sheetName];
  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  // Detect format: look for "Wealth Register Report" in first 3 rows
  const isWealthRegister = rawRows.slice(0, 4).some((row) =>
    (row || []).some((cell: any) =>
      typeof cell === "string" && cell.includes("Wealth Register Report")
    )
  );
  if (!isWealthRegister) return null;

  // Extract report date from row 1 text: "... as on DD-MMM-YYYY ..."
  let reportDate: string | null = null;
  let reportTitle = "Wealth Register Report";
  const row1 = (rawRows[1] || []).find((c: any) => typeof c === "string" && c.includes("as on"));
  if (row1) {
    reportTitle = row1;
    const dm = row1.match(/as on (\d{2}-\w{3}-\d{4})/i);
    if (dm) {
      reportDate = dm[1];
    }
  }

  // Find header row: col 1 = "IRR %" (or contains IRR), col 3 = "Quantity"
  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const col1 = String(row[1] || "").trim().toLowerCase();
    const col3 = String(row[3] || "").trim().toLowerCase();
    if (col1.includes("irr") && col3.includes("quantity")) {
      headerRowIndex = i;
      break;
    }
  }
  if (headerRowIndex < 0) return null;

  // Column indices (0-based)
  const COL_NAME = 0;
  const COL_IRR = 1;
  const COL_ALLOC = 2;
  const COL_QTY = 3;
  const COL_LOT = 4;
  const COL_AVGCOST = 5;
  const COL_MKTPRICE = 6;
  const COL_VALDATE = 7;
  const COL_PURCHVAL = 8;
  const COL_CURVAL = 9;
  const COL_GAINVAL = 10;
  const COL_GAINPCT = 11;

  const groups: WealthGroup[] = [];
  let currentSection = "";
  let currentGroup: WealthGroup | null = null;
  let collapsedLrsSummary: WealthHolding | null = null;
  const errors: string[] = [];

  const openGroup = (
    displayName: string,
    section: string,
    assetType: "FOREIGN_STOCKS" | "MUTUAL_FUND" | "DIRECT_EQUITY"
  ): WealthGroup => {
    const g: WealthGroup = {
      groupKey: `${section}::${displayName}`,
      subcategory: displayName,
      section,
      assetType,
      asOfDate: reportDate,
      currency: assetType === "FOREIGN_STOCKS" ? "USD" : "INR",
      holdings: [],
    };
    groups.push(g);
    return g;
  };

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;

    const nameRaw = row[COL_NAME];
    if (!nameRaw || String(nameRaw).trim() === "") continue;

    const nameStr = String(nameRaw).trim();
    const nameLower = nameStr.replace(/\n/g, " ").trim().toLowerCase();

    // Skip totals, notes, contract-note footers and legal boilerplate.
    if (nameLower === "total" || nameLower.startsWith("*-note") || isLikelyNonHoldingText(nameStr)) continue;

    const qty = row[COL_QTY];
    const hasQty = typeof qty === "number" && qty > 0;

    if (!hasQty) {
      // Some Wealth Register exports collapse the complete LRS section into
      // one total row. Preserve that total as a visibly reviewable summary
      // holding only when no detailed LRS rows appear later in the workbook.
      if (nameLower === "lrs") {
        const purchaseValue = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
        const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
        if (currentValue != null && currentValue > 0) {
          const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
          collapsedLrsSummary = {
            companyName: "LRS Summary",
            entityName: "",
            accountId: "",
            currency: "INR",
            quantity: 1,
            lotSize: null,
            avgCost: purchaseValue,
            allocationPct: typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null,
            purchaseValue,
            marketPrice: currentValue,
            currentValue,
            gainValue,
            gainPct: typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null,
            valuationDate: reportDate,
            irrPct: extractIRR(row[COL_IRR]),
            needsReview: true,
            rawHoldingText: nameStr.replace(/\n/g, " "),
            rawRowJson: { summaryOnly: true, sourceSection: "LRS" },
          };
        }
      }
      // Top-level section header — reset the active group and remember the section.
      if (TOP_LEVEL_SECTIONS.has(nameLower)) {
        currentSection = nameLower;
        currentGroup = null;
        continue;
      }
      // Subcategory header — open a group only if it maps to an importable type
      // (LRS overseas holdings, domestic mutual funds, or direct stocks).
      const displayName = nameStr.replace(/\n/g, " ").trim();
      const assetType = classifyAssetType(currentSection, displayName);
      if (!assetType) {
        currentGroup = null;
        continue;
      }
      currentGroup = openGroup(displayName, currentSection, assetType);
      continue;
    }

    // It's a holding row. If it sits directly under an importable top-level
    // section (Equity/LRS) with no subcategory header, open a section-level
    // group so the holding is not silently dropped.
    if (!currentGroup) {
      const fallbackType =
        currentSection === "lrs" ? "FOREIGN_STOCKS"
        : currentSection === "equity" ? "DIRECT_EQUITY"
        : null;
      if (!fallbackType) continue;
      const fallbackName = currentSection === "lrs" ? "LRS" : "Equity";
      currentGroup = openGroup(fallbackName, currentSection, fallbackType);
    }

    const defaultCurrency = currentGroup.assetType === "FOREIGN_STOCKS" ? "USD" : "INR";
    const { companyName, entityName, accountId, currency } = parseEntityBlock(nameStr);
    const irrRaw = row[COL_IRR];
    const irrPct = extractIRR(irrRaw);
    const alloc = typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null;
    const lotSize = typeof row[COL_LOT] === "number" ? row[COL_LOT] : null;
    const avgCost = typeof row[COL_AVGCOST] === "number" ? row[COL_AVGCOST] : null;
    const marketPrice = typeof row[COL_MKTPRICE] === "number" ? row[COL_MKTPRICE] : null;
    const valuationDate = parseValuationDate(row[COL_VALDATE]);
    const purchaseValue = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
    const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
    const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
    let gainPct = typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null;
    if (gainPct === null && gainValue !== null && purchaseValue && purchaseValue > 0) {
      gainPct = (gainValue / purchaseValue) * 100;
    }

    const rawRowJson: Record<string, any> = {
      irr: irrPct,
      valuationDate,
      accountId,
    };

    currentGroup.holdings.push({
      companyName,
      entityName,
      accountId,
      currency: currency || defaultCurrency,
      quantity: qty,
      lotSize,
      avgCost,
      allocationPct: alloc != null ? alloc * 100 : null,
      purchaseValue,
      marketPrice,
      currentValue,
      gainValue,
      gainPct,
      valuationDate,
      irrPct,
      needsReview: !entityName,
      rawHoldingText: nameStr.replace(/\n/g, " "),
      rawRowJson,
    });
  }

  if (!groups.some((group) => group.section === "lrs" && group.holdings.length > 0) && collapsedLrsSummary) {
    const summaryGroup = openGroup("LRS", "lrs", "FOREIGN_STOCKS");
    summaryGroup.currency = "INR";
    summaryGroup.holdings.push(collapsedLrsSummary);
    errors.push("The LRS section is collapsed in this report, so only its INR summary total can be imported.");
  }

  // Set dominant currency per group
  for (const g of groups) {
    const freq: Record<string, number> = {};
    for (const h of g.holdings) {
      freq[h.currency] = (freq[h.currency] || 0) + 1;
    }
    const dominant = Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || "USD";
    g.currency = dominant;
  }

  return {
    isWealthRegister: true,
    reportTitle,
    reportDate,
    groups: groups.filter((g) => g.holdings.length > 0),
    errors,
  };
}

// ─── PMS-specific extraction ────────────────────────────────────────────────
// The Wealth Register report lists each PMS mandate as a single line under the
// "Equity PMS" subcategory (quantity = 1), with the investing entity encoded in
// the name as "Fund Name\n(Entity:account:currency)". These are intentionally
// excluded from the equity-holding importer above; this function extracts them
// so they can be imported as PMS portfolios (one per mandate).

export interface WealthPmsMandate {
  name: string;
  entityName: string;
  accountId: string;
  currency: string;
  invested: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  irrPct: number | null;
  allocationPct: number | null;
  valuationDate: string | null;
  rawText: string;
}

export interface WealthPmsResult {
  isWealthRegister: true;
  reportTitle: string;
  reportDate: string | null;
  mandates: WealthPmsMandate[];
}

export function parseWealthRegisterPms(buffer: Buffer): WealthPmsResult | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return null;
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const ws = wb.Sheets[sheetName];
  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  const isWealthRegister = rawRows.slice(0, 4).some((row) =>
    (row || []).some((cell: any) =>
      typeof cell === "string" && cell.includes("Wealth Register Report")
    )
  );
  if (!isWealthRegister) return null;

  let reportDate: string | null = null;
  let reportTitle = "Wealth Register Report";
  const row1 = (rawRows[1] || []).find((c: any) => typeof c === "string" && c.includes("as on"));
  if (row1) {
    reportTitle = row1;
    const dm = row1.match(/as on (\d{2}-\w{3}-\d{4})/i);
    // Normalize to ISO (YYYY-MM-DD) so it is safe to persist as a snapshot asOfDate.
    if (dm) reportDate = parseValuationDate(dm[1]) || dm[1];
  }

  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const col1 = String(row[1] || "").trim().toLowerCase();
    const col3 = String(row[3] || "").trim().toLowerCase();
    if (col1.includes("irr") && col3.includes("quantity")) { headerRowIndex = i; break; }
  }
  if (headerRowIndex < 0) return null;

  const COL_NAME = 0, COL_IRR = 1, COL_ALLOC = 2, COL_QTY = 3;
  const COL_VALDATE = 7, COL_PURCHVAL = 8, COL_CURVAL = 9, COL_GAINVAL = 10, COL_GAINPCT = 11;

  const mandates: WealthPmsMandate[] = [];
  let inPms = false;

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;
    const nameRaw = row[COL_NAME];
    if (!nameRaw || String(nameRaw).trim() === "") continue;

    const nameStr = String(nameRaw).trim();
    const nameLower = nameStr.replace(/\n/g, " ").trim().toLowerCase();
    if (nameLower === "total" || nameLower.startsWith("*-note") || isLikelyNonHoldingText(nameStr)) continue;

    const qty = row[COL_QTY];
    const hasQty = typeof qty === "number" && qty > 0;

    if (!hasQty) {
      // Header row: enter PMS block on the "Equity PMS" subcategory, exit on any other header.
      if (TOP_LEVEL_SECTIONS.has(nameLower)) inPms = false;
      else inPms = nameLower === "equity pms";
      continue;
    }

    if (!inPms) continue;

    const { companyName, entityName, accountId, currency } = parseEntityBlock(nameStr);
    const irrPct = extractIRR(row[COL_IRR]);
    const alloc = typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null;
    const invested = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
    const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
    const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
    let gainPct = typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null;
    if (gainPct === null && gainValue !== null && invested && invested > 0) {
      gainPct = (gainValue / invested) * 100;
    }

    mandates.push({
      name: companyName,
      entityName,
      accountId,
      currency: currency || "INR",
      invested,
      currentValue,
      gainValue,
      gainPct,
      irrPct,
      allocationPct: alloc != null ? alloc * 100 : null,
      valuationDate: parseValuationDate(row[COL_VALDATE]),
      rawText: nameStr.replace(/\n/g, " "),
    });
  }

  return { isWealthRegister: true, reportTitle, reportDate, mandates };
}

// ─── Alternatives extraction ────────────────────────────────────────────────
// The Wealth Register report lists alternative investments under the
// "Alternatives" top-level section, grouped by subcategory (Commodity,
// Debentures, Insurance/Pension, Invits, Jewellery, …). Each line carries the
// investing entity encoded as "Name\n(Entity:account:currency)" and shares the
// PMS column layout. These are extracted so they can be imported as
// ALTERNATIVES portfolios (one per line), tagged with entity + subcategory.

export interface WealthAlternativeItem {
  name: string;
  subcategory: string;
  /** True when the line is a collapsed subcategory summary row (no per-investment detail in the export). */
  isSummary?: boolean;
  entityName: string;
  accountId: string;
  currency: string;
  invested: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  irrPct: number | null;
  allocationPct: number | null;
  valuationDate: string | null;
  rawText: string;
}

export interface WealthAlternativesResult {
  isWealthRegister: true;
  reportTitle: string;
  reportDate: string | null;
  items: WealthAlternativeItem[];
}

export function parseWealthRegisterAlternatives(buffer: Buffer): WealthAlternativesResult | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return null;
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const ws = wb.Sheets[sheetName];
  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  const isWealthRegister = rawRows.slice(0, 4).some((row) =>
    (row || []).some((cell: any) =>
      typeof cell === "string" && cell.includes("Wealth Register Report")
    )
  );
  if (!isWealthRegister) return null;

  let reportDate: string | null = null;
  let reportTitle = "Wealth Register Report";
  const row1 = (rawRows[1] || []).find((c: any) => typeof c === "string" && c.includes("as on"));
  if (row1) {
    reportTitle = row1;
    const dm = row1.match(/as on (\d{2}-\w{3}-\d{4})/i);
    if (dm) reportDate = parseValuationDate(dm[1]) || dm[1];
  }

  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const col1 = String(row[1] || "").trim().toLowerCase();
    const col3 = String(row[3] || "").trim().toLowerCase();
    if (col1.includes("irr") && col3.includes("quantity")) { headerRowIndex = i; break; }
  }
  if (headerRowIndex < 0) return null;

  const COL_NAME = 0, COL_IRR = 1, COL_ALLOC = 2, COL_QTY = 3;
  const COL_VALDATE = 7, COL_PURCHVAL = 8, COL_CURVAL = 9, COL_GAINVAL = 10, COL_GAINPCT = 11;

  const items: WealthAlternativeItem[] = [];
  let inAlternatives = false;
  let subcategory = "";
  // Collapsed exports carry values on the subcategory header row itself with no
  // detail lines beneath. Track the header row and emit a summary item when the
  // subcategory closes without any detail rows (mirrors equity-bucket behavior).
  let pendingSummary: WealthAlternativeItem | null = null;
  let subcatHadDetail = false;

  const flushPendingSummary = () => {
    if (pendingSummary && !subcatHadDetail &&
        (pendingSummary.currentValue !== null || pendingSummary.invested !== null)) {
      items.push(pendingSummary);
    }
    pendingSummary = null;
    subcatHadDetail = false;
  };

  const makeSummary = (name: string, row: any[]): WealthAlternativeItem => {
    const invested = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
    const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
    const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
    let gainPct = typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null;
    if (gainPct === null && gainValue !== null && invested && invested > 0) {
      gainPct = (gainValue / invested) * 100;
    }
    const alloc = typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null;
    return {
      name,
      subcategory: name,
      isSummary: true,
      entityName: "",
      accountId: "",
      currency: "INR",
      invested,
      currentValue,
      gainValue,
      gainPct,
      irrPct: extractIRR(row[COL_IRR]),
      allocationPct: alloc != null ? alloc * 100 : null,
      valuationDate: parseValuationDate(row[COL_VALDATE]),
      rawText: name,
    };
  };

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;
    const nameRaw = row[COL_NAME];
    if (!nameRaw || String(nameRaw).trim() === "") continue;

    const nameStr = String(nameRaw).trim();
    const nameLower = nameStr.replace(/\n/g, " ").trim().toLowerCase();
    if (nameLower === "total" || nameLower.startsWith("*-note") || isLikelyNonHoldingText(nameStr)) continue;

    const qty = row[COL_QTY];
    const hasQty = typeof qty === "number" && qty > 0;

    if (!hasQty) {
      // Header row: enter/exit the Alternatives section; inside it, plain
      // header rows are subcategory headers (Commodity, Debentures, …).
      if (TOP_LEVEL_SECTIONS.has(nameLower)) {
        flushPendingSummary();
        inAlternatives = nameLower === "alternatives";
        subcategory = "";
      } else if (inAlternatives) {
        flushPendingSummary();
        subcategory = nameStr.replace(/\n/g, " ").trim();
        pendingSummary = makeSummary(subcategory, row);
      }
      continue;
    }

    if (!inAlternatives) continue;
    subcatHadDetail = true;

    const { companyName, entityName, accountId, currency } = parseEntityBlock(nameStr);
    const irrPct = extractIRR(row[COL_IRR]);
    const alloc = typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null;
    const invested = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
    const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
    const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
    let gainPct = typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null;
    if (gainPct === null && gainValue !== null && invested && invested > 0) {
      gainPct = (gainValue / invested) * 100;
    }

    items.push({
      name: companyName,
      subcategory,
      entityName,
      accountId,
      currency: currency || "INR",
      invested,
      currentValue,
      gainValue,
      gainPct,
      irrPct,
      allocationPct: alloc != null ? alloc * 100 : null,
      valuationDate: parseValuationDate(row[COL_VALDATE]),
      rawText: nameStr.replace(/\n/g, " "),
    });
  }
  flushPendingSummary();

  return { isWealthRegister: true, reportTitle, reportDate, items };
}

// The Wealth Register report lists each property as a single line under the
// "Real Estate Direct Property" subcategory, with the owning entity encoded in
// the name as "Property Name\n(Entity:account:currency)". These share the exact
// column layout as PMS mandates. This function extracts them so they can be
// imported into the Real Estate module.

export interface WealthRealEstateProperty {
  propertyName: string;
  entityName: string;
  accountId: string;
  currency: string;
  purchasePrice: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  irrPct: number | null;
  allocationPct: number | null;
  valuationDate: string | null;
  rawText: string;
}

export interface WealthRealEstateResult {
  isWealthRegister: true;
  reportTitle: string;
  reportDate: string | null;
  properties: WealthRealEstateProperty[];
}

export function parseWealthRegisterRealEstate(buffer: Buffer): WealthRealEstateResult | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return null;
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const ws = wb.Sheets[sheetName];
  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  const isWealthRegister = rawRows.slice(0, 4).some((row) =>
    (row || []).some((cell: any) =>
      typeof cell === "string" && cell.includes("Wealth Register Report")
    )
  );
  if (!isWealthRegister) return null;

  let reportDate: string | null = null;
  let reportTitle = "Wealth Register Report";
  const row1 = (rawRows[1] || []).find((c: any) => typeof c === "string" && c.includes("as on"));
  if (row1) {
    reportTitle = row1;
    const dm = row1.match(/as on (\d{2}-\w{3}-\d{4})/i);
    if (dm) reportDate = parseValuationDate(dm[1]) || dm[1];
  }

  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const col1 = String(row[1] || "").trim().toLowerCase();
    const col3 = String(row[3] || "").trim().toLowerCase();
    if (col1.includes("irr") && col3.includes("quantity")) { headerRowIndex = i; break; }
  }
  if (headerRowIndex < 0) return null;

  const COL_NAME = 0, COL_IRR = 1, COL_ALLOC = 2, COL_QTY = 3;
  const COL_VALDATE = 7, COL_PURCHVAL = 8, COL_CURVAL = 9, COL_GAINVAL = 10, COL_GAINPCT = 11;

  const properties: WealthRealEstateProperty[] = [];
  let inRealEstate = false;

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;
    const nameRaw = row[COL_NAME];
    if (!nameRaw || String(nameRaw).trim() === "") continue;

    const nameStr = String(nameRaw).trim();
    const nameLower = nameStr.replace(/\n/g, " ").trim().toLowerCase();
    if (nameLower === "total" || nameLower.startsWith("*-note") || isLikelyNonHoldingText(nameStr)) continue;

    const qty = row[COL_QTY];
    const hasQty = typeof qty === "number" && qty > 0;

    if (!hasQty) {
      // Header row: enter the Real Estate block on any "Real Estate ..." subcategory
      // (e.g. "Real Estate Direct Property"), exit on the top-level "Real Estate"
      // header and on any other section.
      if (TOP_LEVEL_SECTIONS.has(nameLower)) inRealEstate = false;
      else inRealEstate = nameLower.startsWith("real estate");
      continue;
    }

    if (!inRealEstate) continue;

    const { companyName, entityName, accountId, currency } = parseEntityBlock(nameStr);
    const irrPct = extractIRR(row[COL_IRR]);
    const alloc = typeof row[COL_ALLOC] === "number" ? row[COL_ALLOC] : null;
    const purchasePrice = typeof row[COL_PURCHVAL] === "number" ? row[COL_PURCHVAL] : null;
    const currentValue = typeof row[COL_CURVAL] === "number" ? row[COL_CURVAL] : null;
    const gainValue = typeof row[COL_GAINVAL] === "number" ? row[COL_GAINVAL] : null;
    let gainPct = typeof row[COL_GAINPCT] === "number" ? row[COL_GAINPCT] : null;
    if (gainPct === null && gainValue !== null && purchasePrice && purchasePrice > 0) {
      gainPct = (gainValue / purchasePrice) * 100;
    }

    properties.push({
      propertyName: companyName,
      entityName,
      accountId,
      currency: currency || "INR",
      purchasePrice,
      currentValue,
      gainValue,
      gainPct,
      irrPct,
      allocationPct: alloc != null ? alloc * 100 : null,
      valuationDate: parseValuationDate(row[COL_VALDATE]),
      rawText: nameStr.replace(/\n/g, " "),
    });
  }

  return { isWealthRegister: true, reportTitle, reportDate, properties };
}

// ─── Equity buckets: Promoter Investment & IIFL Investments ────────────────
// These are subsections under the top-level "Equity" section. Each line item
// carries the standard column layout (quantity, average cost, market price,
// purchase value, current value). When the report is exported collapsed (the
// common case), the subsection appears as a single summary row with no detail
// children — in that case we fall back to importing the summary row itself so
// the group total still lands in the module.

export interface WealthEquityBucketHolding {
  name: string;
  entityName: string;
  accountId: string;
  currency: string;
  quantity: number | null;
  avgCost: number | null;
  marketPrice: number | null;
  purchaseValue: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  irrPct: number | null;
  allocationPct: number | null;
  valuationDate: string | null;
  isSummary: boolean;
  rawText: string;
}

export type WealthEquityBucketKey = "PROMOTER" | "IIFL" | "CASH" | "STF";

export interface WealthEquityBucketResult {
  isWealthRegister: true;
  reportTitle: string;
  reportDate: string | null;
  bucket: WealthEquityBucketKey;
  holdings: WealthEquityBucketHolding[];
}

const EQUITY_BUCKET_MATCHERS: Record<WealthEquityBucketKey, { test: (nameLower: string) => boolean; label: string }> = {
  PROMOTER: { test: (n) => n.startsWith("promoter investment"), label: "Promoter Investment" },
  IIFL: { test: (n) => n.startsWith("iifl"), label: "IIFL Investments" },
  CASH: { test: (n) => n === "cash" || n.startsWith("cash ") || n.startsWith("bank cash"), label: "Bank Cash" },
  STF: { test: (n) => n.includes("short term"), label: "Short Term Funds" },
};

export function parseWealthRegisterEquityBucket(
  buffer: Buffer,
  bucket: WealthEquityBucketKey,
): WealthEquityBucketResult | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return null;
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  const ws = wb.Sheets[sheetName];
  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  const isWealthRegister = rawRows.slice(0, 4).some((row) =>
    (row || []).some((cell: any) =>
      typeof cell === "string" && cell.includes("Wealth Register Report")
    )
  );
  if (!isWealthRegister) return null;

  let reportDate: string | null = null;
  let reportTitle = "Wealth Register Report";
  const row1 = (rawRows[1] || []).find((c: any) => typeof c === "string" && c.includes("as on"));
  if (row1) {
    reportTitle = row1;
    const dm = row1.match(/as on (\d{2}-\w{3}-\d{4})/i);
    if (dm) reportDate = parseValuationDate(dm[1]) || dm[1];
  }

  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const col1 = String(row[1] || "").trim().toLowerCase();
    const col3 = String(row[3] || "").trim().toLowerCase();
    if (col1.includes("irr") && col3.includes("quantity")) { headerRowIndex = i; break; }
  }
  if (headerRowIndex < 0) return null;

  const COL_NAME = 0, COL_IRR = 1, COL_ALLOC = 2, COL_QTY = 3;
  const COL_AVGCOST = 5, COL_MKTPRICE = 6, COL_VALDATE = 7, COL_PURCHVAL = 8, COL_CURVAL = 9, COL_GAINVAL = 10, COL_GAINPCT = 11;

  const matcher = EQUITY_BUCKET_MATCHERS[bucket];
  const num = (v: any): number | null => (typeof v === "number" ? v : null);
  const mapRow = (row: any[], isSummary: boolean): WealthEquityBucketHolding => {
    const nameStr = String(row[COL_NAME]).trim();
    const parsed = parseEntityBlock(nameStr);
    const purchaseValue = num(row[COL_PURCHVAL]);
    const currentValue = num(row[COL_CURVAL]);
    const gainValue = num(row[COL_GAINVAL]);
    let gainPct = num(row[COL_GAINPCT]);
    if (gainPct === null && gainValue !== null && purchaseValue && purchaseValue > 0) {
      gainPct = (gainValue / purchaseValue) * 100;
    }
    const alloc = num(row[COL_ALLOC]);
    return {
      name: isSummary ? matcher.label : parsed.companyName,
      entityName: isSummary ? "" : parsed.entityName,
      accountId: isSummary ? "" : parsed.accountId,
      currency: parsed.currency || "INR",
      quantity: isSummary ? null : num(row[COL_QTY]),
      avgCost: isSummary ? null : num(row[COL_AVGCOST]),
      marketPrice: isSummary ? null : num(row[COL_MKTPRICE]),
      purchaseValue,
      currentValue,
      gainValue,
      gainPct,
      irrPct: extractIRR(row[COL_IRR]),
      allocationPct: alloc != null ? alloc * 100 : null,
      valuationDate: isSummary ? null : parseValuationDate(row[COL_VALDATE]),
      isSummary,
      rawText: nameStr.replace(/\n/g, " "),
    };
  };

  const holdings: WealthEquityBucketHolding[] = [];
  let capturing = false;
  let summaryRow: any[] | null = null;
  // Buckets like STF match a top-level section header ("Short term funds")
  // rather than an Equity subsection; their expanded exports can contain
  // interior subgroup headers that must not terminate capture.
  const bucketIsTopLevel = bucket === "STF";

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;
    const nameRaw = row[COL_NAME];
    if (!nameRaw || String(nameRaw).trim() === "") continue;

    const nameStr = String(nameRaw).trim();
    const nameLower = nameStr.replace(/\n/g, " ").trim().toLowerCase();
    if (nameLower === "total" || nameLower.startsWith("*-note") || isLikelyNonHoldingText(nameStr)) continue;

    const qty = row[COL_QTY];
    const hasQty = typeof qty === "number" && qty > 0;
    // Cash/bank rows often carry no quantity; an entity block in the name
    // ("(Owner:Account:CCY)") still marks them as detail rows, not headers.
    const hasEntityBlock = /\([^)]*:[^)]*:[^)]*\)/.test(nameStr);

    if (!hasQty && !(capturing && hasEntityBlock)) {
      // Header/summary row. Enter capture on the matched subsection; any other
      // header ends the block — except that for buckets whose matched header is
      // itself a top-level section (e.g. "Short term funds"), interior subgroup
      // headers (like "Liquid Funds") must NOT end capture; only another
      // top-level section header does.
      if (matcher.test(nameLower)) { capturing = true; summaryRow = row; }
      else if (capturing && bucketIsTopLevel && !TOP_LEVEL_SECTIONS.has(nameLower)) {
        // Subgroup header inside the captured top-level section — keep capturing.
      }
      else capturing = false;
      continue;
    }

    if (!capturing) continue;
    holdings.push(mapRow(row, false));
  }

  // Collapsed export: no detail children — import the group summary row.
  if (holdings.length === 0 && summaryRow) {
    holdings.push(mapRow(summaryRow, true));
  }

  return { isWealthRegister: true, reportTitle, reportDate, bucket, holdings };
}
