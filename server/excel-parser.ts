import * as XLSX from "xlsx";

interface ParsedHolding {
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
  irr: number | null;
  purchaseDate: string | null;
  needsReview: boolean;
  rawHoldingText: string;
  rawRowJson: Record<string, any>;
}

// Lenient numeric parse for return columns — statements sometimes render
// values as strings with annotations, e.g. "260.10 *" or "24.93%".
export function parseLenientNumber(val: any): number | null {
  if (typeof val === "number") return isFinite(val) ? val : null;
  if (typeof val === "string") {
    const m = val.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    if (m) {
      const n = parseFloat(m[0]);
      return isFinite(n) ? n : null;
    }
  }
  return null;
}

function parseExcelDate(val: any): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return val.toISOString().split("T")[0];
  }
  if (typeof val === "number" && val > 1) {
    const d = XLSX.SSF.parse_date_code(val);
    if (d) return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
  }
  if (typeof val === "string" && val.trim()) {
    const cleaned = val.trim();
    const d = new Date(cleaned);
    if (!isNaN(d.getTime())) return d.toISOString().split("T")[0];
    return cleaned;
  }
  return null;
}

export interface ParseResult {
  holdings: ParsedHolding[];
  asOfDate: string | null;
  errors: string[];
}

const PMS_HEADER_KEYWORDS = [
  "Allocation",
  "Quantity",
  "Average",
  "Cost",
  "Purchase",
  "Value",
  "Un-realized",
];

const MF_HEADER_KEYWORDS = [
  "Scheme",
  "Folio",
  "Units",
  "NAV",
  "Value",
  "Cost",
  "Amount",
  "Current",
  "Market",
  "Invested",
];

function normalizeHeader(h: unknown): string {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findCol(headers: unknown[], ...patterns: string[]): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => h && normalizeHeader(h).includes(pat));
    if (idx >= 0) return idx;
  }
  return -1;
}

function findColExact(headers: unknown[], ...patterns: string[]): number {
  for (const pat of patterns) {
    const idx = headers.findIndex(
      (h) => String(h ?? "").toLowerCase().includes(pat.toLowerCase())
    );
    if (idx >= 0) return idx;
  }
  return -1;
}

function detectHeaderRow(
  rawRows: any[][],
  keywords: string[],
  minMatches: number
): { headerRowIndex: number; headers: string[] } {
  for (let i = 0; i < Math.min(rawRows.length, 50); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const matchCount = row.filter(
      (cell: any) =>
        typeof cell === "string" &&
        keywords.some((k) => cell.toLowerCase().includes(k.toLowerCase()))
    ).length;

    if (matchCount >= minMatches) {
      const headers = Array.from(
        { length: row.length },
        (_, idx) => (row[idx] != null ? String(row[idx]) : "")
      );
      return { headerRowIndex: i, headers };
    }
  }
  return { headerRowIndex: -1, headers: [] };
}

function parsePmsFormat(
  rawRows: any[][],
  headerRowIndex: number,
  headers: string[]
): ParseResult {
  const errors: string[] = [];

  const colMap = {
    holdingText: 0,
    allocation: headers.findIndex((h) => h && h.includes("Allocation")),
    quantity: headers.findIndex((h) => h && h.includes("Quantity")),
    lotSize: headers.findIndex((h) => h && h.includes("Lot size")),
    avgCost: headers.findIndex(
      (h) => h && h.includes("Average") && h.includes("Cost")
    ),
    marketPrice: headers.findIndex(
      (h) => h && h.startsWith("Market Price on")
    ),
    purchaseValue: headers.findIndex(
      (h) => h && h.includes("Purchase") && h.includes("Value")
    ),
    currentValue: headers.findIndex(
      (h) => h && h.startsWith("Value") && h.includes("on")
    ),
    unrealizedGainVal: headers.findIndex(
      (h) => h && h.includes("Un-realized") && h.includes("INR")
    ),
    unrealizedGainPct: headers.findIndex(
      (h) => h && h.includes("Un-realized") && h.includes("%")
    ),
    purchaseDate: headers.findIndex(
      (h) => h && /purchase\s*date|investment\s*date|buy\s*date|date\s*of\s*(purchase|investment|buy)/i.test(h)
    ),
    irr: headers.findIndex((h) => h && /^\s*x?irr\b/i.test(h.trim())),
  };

  let asOfDate: string | null = null;
  if (colMap.marketPrice >= 0) {
    const match = headers[colMap.marketPrice].match(
      /Market Price on\s+(.+)/i
    );
    if (match) {
      asOfDate = match[1].trim();
    }
  }

  const holdings: ParsedHolding[] = [];

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;

    const qty = row[colMap.quantity];
    if (typeof qty !== "number" || qty <= 0) continue;

    const holdingText = row[colMap.holdingText];
    if (!holdingText || typeof holdingText !== "string") continue;

    const entityRegex = /\(([^)]*?:[^)]*?:[^)]*?)\)/g;
    const matches: RegExpExecArray[] = [];
    let m: RegExpExecArray | null;
    while ((m = entityRegex.exec(holdingText)) !== null) {
      matches.push(m);
    }

    let companyName = holdingText;
    let entityName = "";
    let accountId = "";
    let currency = "";
    let needsReview = false;

    if (matches.length > 0) {
      const match = matches[matches.length - 1];
      const rawEntityBlock = match[1];
      companyName = holdingText.replace(match[0], "").trim();
      const parts = rawEntityBlock.split(":");
      if (parts.length >= 3) {
        entityName = parts[0].trim();
        accountId = parts[1].trim();
        currency = parts[2].trim();
      } else {
        needsReview = true;
      }
    } else {
      const lines = holdingText.split(/\n/);
      if (lines.length >= 2) {
        const lastLine = lines[lines.length - 1].trim();
        const colonParts = lastLine.split(":");
        if (colonParts.length >= 3) {
          entityName = colonParts[0].trim();
          accountId = colonParts[1].trim();
          currency = colonParts[2].trim();
          companyName = lines.slice(0, -1).join(" ").trim();
        } else if (colonParts.length === 2) {
          entityName = colonParts[0].trim();
          accountId = colonParts[1].trim();
          companyName = lines.slice(0, -1).join(" ").trim();
          needsReview = true;
        } else {
          needsReview = true;
        }
      } else {
        needsReview = true;
      }
    }

    companyName = companyName.replace(/\n/g, " ").trim();

    const getNum = (idx: number): number | null => {
      if (idx < 0) return null;
      const val = row[idx];
      return typeof val === "number" ? val : null;
    };

    let allocationPct = getNum(colMap.allocation);
    if (allocationPct !== null && allocationPct < 1) {
      allocationPct = allocationPct * 100;
    }

    let gainPct = getNum(colMap.unrealizedGainPct);
    if (gainPct !== null && Math.abs(gainPct) < 1) {
      gainPct = gainPct * 100;
    }

    const purchaseValue = getNum(colMap.purchaseValue);
    const currentValue = getNum(colMap.currentValue);
    let gainValue = getNum(colMap.unrealizedGainVal);

    if (
      gainValue === null &&
      purchaseValue !== null &&
      currentValue !== null
    ) {
      gainValue = currentValue - purchaseValue;
    }
    if (
      gainPct === null &&
      gainValue !== null &&
      purchaseValue !== null &&
      purchaseValue > 0
    ) {
      gainPct = (gainValue / purchaseValue) * 100;
    }

    const rawRowJson: Record<string, any> = {};
    headers.forEach((h, idx) => {
      if (h && row[idx] != null) rawRowJson[h] = row[idx];
    });

    holdings.push({
      companyName,
      entityName,
      accountId,
      currency,
      quantity: qty,
      lotSize: getNum(colMap.lotSize),
      avgCost: getNum(colMap.avgCost),
      allocationPct,
      purchaseValue,
      marketPrice: getNum(colMap.marketPrice),
      currentValue,
      gainValue,
      gainPct,
      irr: colMap.irr >= 0 ? parseLenientNumber(row[colMap.irr]) : null,
      purchaseDate: colMap.purchaseDate >= 0 ? parseExcelDate(row[colMap.purchaseDate]) : null,
      needsReview,
      rawHoldingText: holdingText,
      rawRowJson,
    });
  }

  return { holdings, asOfDate, errors };
}

function parseMfFormat(
  rawRows: any[][],
  headerRowIndex: number,
  headers: string[]
): ParseResult {
  const errors: string[] = [];

  const colScheme = findColExact(headers, "Scheme Name", "Scheme", "Fund Name", "Fund", "Mutual Fund");
  const colFolio = findColExact(headers, "Folio", "Folio No", "Folio Number", "Account");
  const colUnits = findColExact(headers, "Units", "Quantity", "Balance Units", "Bal. Units", "Unit Balance");
  const colNav = findColExact(headers, "NAV", "Nav", "Market Price", "Current NAV", "Latest NAV");
  const colCurrentValue = findColExact(
    headers,
    "Current Value",
    "Market Value",
    "Present Value",
    "Value at NAV",
    "Valuation"
  );
  const colCostValue = findColExact(
    headers,
    "Cost Value",
    "Invested Value",
    "Invested Amount",
    "Purchase Value",
    "Amount Invested",
    "Total Cost",
    "Cost"
  );
  const colAvgCost = findColExact(headers, "Avg. Cost", "Average Cost", "Avg Cost", "Cost/Unit", "Avg NAV", "Purchase NAV");
  const colGainValue = findColExact(headers, "Gain", "Profit", "Unrealized", "P&L", "Returns", "Abs. Return", "Gain/Loss");
  const colGainPct = findColExact(headers, "Return %", "Returns %", "Gain %", "Abs. Return %", "XIRR", "Abs Return");
  const colInvestor = findColExact(headers, "Investor", "Investor Name", "Holder", "Name", "Applicant");
  const colAllocation = findColExact(headers, "Allocation", "Weight", "% of Portfolio");
  const colCurrency = findColExact(headers, "Currency", "Ccy");
  const colPurchaseDate = headers.findIndex(
    (h) => h && /purchase\s*date|investment\s*date|buy\s*date|date\s*of\s*(purchase|investment|buy)/i.test(h)
  );
  const colIrr = headers.findIndex((h) => h && /^\s*x?irr\b/i.test(String(h).trim()));

  if (colScheme < 0) {
    return {
      holdings: [],
      asOfDate: null,
      errors: ["Could not find 'Scheme Name' column in the uploaded file."],
    };
  }
  if (colUnits < 0 && colCurrentValue < 0) {
    return {
      holdings: [],
      asOfDate: null,
      errors: ["Could not find 'Units/Quantity' or 'Current Value' column in the uploaded file."],
    };
  }

  if (colCurrentValue < 0 && colCostValue < 0) {
    errors.push("Warning: Neither 'Current Value' nor 'Cost Value' column detected. Values may be incomplete.");
  }

  let asOfDate: string | null = null;
  if (colNav >= 0) {
    const navHeader = headers[colNav];
    const dateMatch = navHeader.match(
      /(?:on|as\s+(?:on|of))\s+(.+)/i
    );
    if (dateMatch) {
      asOfDate = dateMatch[1].trim();
    }
  }
  if (!asOfDate && colCurrentValue >= 0) {
    const valHeader = headers[colCurrentValue];
    const dateMatch = valHeader.match(
      /(?:on|as\s+(?:on|of))\s+(.+)/i
    );
    if (dateMatch) {
      asOfDate = dateMatch[1].trim();
    }
  }

  const holdings: ParsedHolding[] = [];

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;

    const getNum = (idx: number): number | null => {
      if (idx < 0) return null;
      const val = row[idx];
      if (typeof val === "number") return val;
      if (typeof val === "string") {
        let cleaned = val.replace(/[₹$€£,\s]/g, "");
        let negative = false;
        if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
          cleaned = cleaned.slice(1, -1);
          negative = true;
        }
        if (cleaned.startsWith("-")) {
          cleaned = cleaned.slice(1);
          negative = true;
        }
        const n = parseFloat(cleaned);
        if (isNaN(n)) return null;
        return negative ? -n : n;
      }
      return null;
    };

    const getString = (idx: number): string => {
      if (idx < 0) return "";
      const val = row[idx];
      return val != null ? String(val).trim() : "";
    };

    let qty = getNum(colUnits);
    if (qty === null || qty <= 0) {
      if (colCurrentValue >= 0 && getNum(colCurrentValue) !== null && getNum(colCurrentValue)! > 0) {
        qty = 1;
      } else {
        continue;
      }
    }

    const schemeName = getString(colScheme);
    if (!schemeName) continue;

    const folio = getString(colFolio);
    const investorName = getString(colInvestor);
    const rowCurrency = getString(colCurrency) || "INR";

    const nav = getNum(colNav);
    const currentValue = getNum(colCurrentValue);
    const costValue = getNum(colCostValue);
    const avgCost = getNum(colAvgCost);
    let gainValue = getNum(colGainValue);
    let gainPct = getNum(colGainPct);

    if (gainValue === null && currentValue !== null && costValue !== null) {
      gainValue = currentValue - costValue;
    }
    if (gainPct === null && gainValue !== null && costValue !== null && costValue > 0) {
      gainPct = (gainValue / costValue) * 100;
    }
    if (gainPct !== null && Math.abs(gainPct) > 0 && Math.abs(gainPct) < 1) {
      gainPct = gainPct * 100;
    }

    let allocationPct = getNum(colAllocation);
    if (allocationPct !== null && allocationPct > 0 && allocationPct < 1) {
      allocationPct = allocationPct * 100;
    }

    const rawRowJson: Record<string, any> = {};
    headers.forEach((h, idx) => {
      if (h && row[idx] != null) rawRowJson[h] = row[idx];
    });

    holdings.push({
      companyName: schemeName,
      entityName: investorName,
      accountId: folio,
      currency: rowCurrency,
      quantity: qty,
      lotSize: null,
      avgCost: avgCost,
      allocationPct,
      purchaseValue: costValue,
      marketPrice: nav,
      currentValue,
      gainValue,
      gainPct,
      irr: colIrr >= 0 ? parseLenientNumber(row[colIrr]) : null,
      purchaseDate: colPurchaseDate >= 0 ? parseExcelDate(row[colPurchaseDate]) : null,
      needsReview: !investorName,
      rawHoldingText: schemeName,
      rawRowJson,
    });
  }

  return { holdings, asOfDate, errors };
}

function parseGenericFormat(rawRows: any[][]): ParseResult {
  for (let i = 0; i < Math.min(rawRows.length, 50); i++) {
    const row = rawRows[i];
    if (!row || row.length < 3) continue;
    const headers = Array.from(
      { length: row.length },
      (_, idx) => (row[idx] != null ? String(row[idx]).trim() : "")
    );
    const headerLower = headers.map((h) => h.toLowerCase());
    const hasScheme = headerLower.some((h) => h.includes("scheme") || h.includes("fund"));
    const hasUnits = headerLower.some((h) => h.includes("unit") || h.includes("quantity") || h.includes("qty"));
    const hasValue = headerLower.some((h) => h.includes("value") || h.includes("amount") || h.includes("nav"));

    if (hasScheme && (hasUnits || hasValue)) {
      return parseMfFormat(rawRows, i, headers);
    }
  }

  return {
    holdings: [],
    asOfDate: null,
    errors: [
      "Could not detect header row in the uploaded file. Expected columns like 'Scheme Name', 'Units/Quantity', 'NAV', 'Current Value', etc.",
    ],
  };
}

export function parseExcelBuffer(buffer: Buffer): ParseResult {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];

  const rawRows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });

  const pms = detectHeaderRow(rawRows, PMS_HEADER_KEYWORDS, 3);
  if (pms.headerRowIndex >= 0) {
    const result = parsePmsFormat(rawRows, pms.headerRowIndex, pms.headers);
    if (result.holdings.length > 0) return result;
  }

  const mf = detectHeaderRow(rawRows, MF_HEADER_KEYWORDS, 3);
  if (mf.headerRowIndex >= 0) {
    const result = parseMfFormat(rawRows, mf.headerRowIndex, mf.headers);
    if (result.holdings.length > 0) return result;
  }

  return parseGenericFormat(rawRows);
}
