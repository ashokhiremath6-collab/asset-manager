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
  needsReview: boolean;
  rawHoldingText: string;
  rawRowJson: Record<string, any>;
}

export interface ParseResult {
  holdings: ParsedHolding[];
  asOfDate: string | null;
  errors: string[];
}

const HEADER_KEYWORDS = [
  "Allocation",
  "Quantity",
  "Average",
  "Cost",
  "Purchase",
  "Value",
  "Un-realized",
];

export function parseExcelBuffer(buffer: Buffer): ParseResult {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];

  const rawRows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });

  const errors: string[] = [];
  let headerRowIndex = -1;
  let headers: string[] = [];

  for (let i = 0; i < Math.min(rawRows.length, 30); i++) {
    const row = rawRows[i];
    if (!row) continue;
    const matchCount = row.filter(
      (cell: any) =>
        typeof cell === "string" &&
        HEADER_KEYWORDS.some((k) => cell.includes(k))
    ).length;

    if (matchCount >= 3) {
      headerRowIndex = i;
      headers = Array.from({ length: row.length }, (_, idx) => row[idx] != null ? String(row[idx]) : "");
      break;
    }
  }

  if (headerRowIndex === -1) {
    return { holdings: [], asOfDate: null, errors: ["Could not detect header row in the uploaded file."] };
  }

  // Column mapping
  const colMap = {
    holdingText: 0,
    allocation: headers.findIndex((h) => h && h.includes("Allocation")),
    quantity: headers.findIndex((h) => h && h.includes("Quantity")),
    lotSize: headers.findIndex((h) => h && h.includes("Lot size")),
    avgCost: headers.findIndex(
      (h) => h && h.includes("Average") && h.includes("Cost")
    ),
    marketPrice: headers.findIndex((h) => h && h.startsWith("Market Price on")),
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
  };

  // Infer as_of_date from "Market Price on <DATE>" header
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

    // Parse holding text
    // Try multiple patterns for entity block:
    // Pattern 1: Parenthesized (Entity:Account:Currency)
    // Pattern 2: Newline-separated Entity\nAccount\nCurrency or Entity:Account:Currency on new line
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
      // Try newline-separated format: "Company Name\nEntity:Account:Currency"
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
          // Maybe entity:account on one line, check second-to-last for more
          entityName = colonParts[0].trim();
          accountId = colonParts[1].trim();
          companyName = lines.slice(0, -1).join(" ").trim();
          needsReview = true;
        } else {
          needsReview = true;
          console.log("[excel-parser] No entity pattern found:", JSON.stringify(holdingText));
        }
      } else {
        needsReview = true;
        console.log("[excel-parser] Single line, no entity:", JSON.stringify(holdingText));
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

    if (gainValue === null && purchaseValue !== null && currentValue !== null) {
      gainValue = currentValue - purchaseValue;
    }
    if (gainPct === null && gainValue !== null && purchaseValue !== null && purchaseValue > 0) {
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
      needsReview,
      rawHoldingText: holdingText,
      rawRowJson,
    });
  }

  return { holdings, asOfDate, errors };
}
