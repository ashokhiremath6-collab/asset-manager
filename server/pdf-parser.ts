import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";

const STANDARD_HEADERS = [
  "Holding",
  "Allocation %",
  "Quantity",
  "Lot size",
  "Average Cost Price",
  "Purchase Value (INR)",
  "Market Price on Date",
  "Value on Date",
  "Un-realized Gain/Loss INR",
  "Un-realized Gain/Loss %",
];

const HEADER_KEYWORDS: { pattern: RegExp; index: number }[] = [
  { pattern: /alloc/i, index: 1 },
  { pattern: /qty|quantity/i, index: 2 },
  { pattern: /lot/i, index: 3 },
  { pattern: /avg|average.*cost/i, index: 4 },
  { pattern: /purchase|cost.*val/i, index: 5 },
  { pattern: /market.*price|cmp|ltp/i, index: 6 },
  { pattern: /current.*val|value|mkt.*val|market.*val/i, index: 7 },
  { pattern: /gain.*loss.*inr|unreali.*inr|p.*l.*inr|gain.*inr/i, index: 8 },
  { pattern: /gain.*loss.*%|unreali.*%|p.*l.*%|return/i, index: 9 },
];

export async function convertPdfToExcelBuffer(pdfBuffer: Buffer): Promise<Buffer> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 });
  const result = await parser.getText();
  const text: string = result.text;
  await parser.destroy();

  const lines = text.split("\n");
  const cleanLines = lines.map((l: string) => l.trim()).filter((l: string) => l.length > 0);

  const tableData = extractTableFromText(cleanLines);

  if (tableData.rows.length === 0) {
    throw new Error(
      "Could not extract holdings from the PDF. Please ensure the PDF contains a tabular portfolio statement with columns like Quantity, Value, etc."
    );
  }

  const wb = XLSX.utils.book_new();
  const wsData = [tableData.headers, ...tableData.rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, "Holdings");

  const xlsxBuffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return Buffer.from(xlsxBuffer);
}

interface TableExtraction {
  headers: string[];
  rows: any[][];
}

interface ColumnMapping {
  pdfColIndex: number;
  standardIndex: number;
}

function extractTableFromText(lines: string[]): TableExtraction {
  const { headerLineIndex, columnMap, dateStr } = findHeaders(lines);

  const headers = buildStandardHeaders(dateStr);

  if (headerLineIndex === -1) {
    return tryFallbackExtraction(lines, headers);
  }

  const rows: any[][] = [];
  let pendingCompany = "";

  for (let i = headerLineIndex + 1; i < lines.length; i++) {
    const line = lines[i];

    if (isFooterOrSummary(line)) continue;
    if (isPageBreakOrMeta(line)) continue;

    const parsed = parseDataLine(line);

    if (parsed.numbers.length === 0 && parsed.text.length > 2) {
      pendingCompany = parsed.text;
      continue;
    }

    if (parsed.numbers.length >= 2) {
      let companyName = parsed.text;
      if (!companyName && pendingCompany) {
        companyName = pendingCompany;
      }
      pendingCompany = "";

      if (!companyName || companyName.length < 2) continue;

      const row = buildStandardRow(companyName, parsed.numbers, columnMap);
      if (row) rows.push(row);
    }
  }

  return { headers, rows };
}

function findHeaders(lines: string[]): {
  headerLineIndex: number;
  columnMap: ColumnMapping[];
  dateStr: string;
} {
  let dateStr = "";

  const dateRegex = /(?:as\s+(?:of|on)|date|valuation.*date|market.*price.*on|value.*on)\s*[:\-]?\s*(\d{1,2}[\/-]\w{3,9}[\/-]\d{2,4}|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i;
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const dateMatch = lines[i].match(dateRegex);
    if (dateMatch) {
      dateStr = dateMatch[1];
      break;
    }
  }

  for (let i = 0; i < Math.min(lines.length, 50); i++) {
    const line = lines[i];
    const matched: ColumnMapping[] = [];

    for (const kw of HEADER_KEYWORDS) {
      if (kw.pattern.test(line)) {
        matched.push({ pdfColIndex: matched.length, standardIndex: kw.index });
      }
    }

    if (matched.length >= 3) {
      return { headerLineIndex: i, columnMap: matched, dateStr };
    }

    if (matched.length >= 2 && i + 1 < lines.length) {
      const nextLine = lines[i + 1];
      for (const kw of HEADER_KEYWORDS) {
        if (kw.pattern.test(nextLine) && !matched.find((m) => m.standardIndex === kw.index)) {
          matched.push({ pdfColIndex: matched.length, standardIndex: kw.index });
        }
      }
      if (matched.length >= 3) {
        return { headerLineIndex: i + 1, columnMap: matched, dateStr };
      }
    }
  }

  return { headerLineIndex: -1, columnMap: [], dateStr };
}

function buildStandardHeaders(dateStr: string): string[] {
  const headers = [...STANDARD_HEADERS];
  if (dateStr) {
    headers[6] = `Market Price on ${dateStr}`;
    headers[7] = `Value on ${dateStr}`;
  } else {
    headers[6] = "Market Price on Date";
    headers[7] = "Value on Date";
  }
  return headers;
}

function buildStandardRow(
  companyName: string,
  numbers: number[],
  columnMap: ColumnMapping[]
): any[] | null {
  const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
  row[0] = companyName;

  if (columnMap.length > 0 && numbers.length > 0) {
    for (let ni = 0; ni < numbers.length && ni < columnMap.length; ni++) {
      const mapping = columnMap[ni];
      if (mapping && mapping.standardIndex < row.length) {
        row[mapping.standardIndex] = numbers[ni];
      }
    }
  } else {
    assignNumbersByHeuristic(row, numbers);
  }

  if (row[2] === null || row[2] === 0) return null;

  return row;
}

function assignNumbersByHeuristic(row: any[], numbers: number[]): void {
  if (numbers.length === 0) return;

  const sorted = numbers.map((n, i) => ({ n, i }));

  if (numbers.length >= 7) {
    row[1] = numbers[0]; // Allocation %
    row[2] = numbers[1]; // Quantity
    row[3] = numbers[2]; // Lot size
    row[4] = numbers[3]; // Avg Cost
    row[5] = numbers[4]; // Purchase Value
    row[6] = numbers[5]; // Market Price
    row[7] = numbers[6]; // Current Value
    if (numbers.length >= 8) row[8] = numbers[7]; // Gain INR
    if (numbers.length >= 9) row[9] = numbers[8]; // Gain %
  } else if (numbers.length >= 5) {
    row[2] = numbers[0]; // Quantity
    row[4] = numbers[1]; // Avg Cost
    row[5] = numbers[2]; // Purchase Value
    row[6] = numbers[3]; // Market Price
    row[7] = numbers[4]; // Current Value
    if (numbers.length >= 6) row[8] = numbers[5]; // Gain INR
    if (numbers.length >= 7) row[9] = numbers[6]; // Gain %
  } else if (numbers.length >= 3) {
    row[2] = numbers[0]; // Quantity
    row[6] = numbers[1]; // Market Price or Avg Cost
    row[7] = numbers[2]; // Current Value
    if (numbers.length >= 4) row[8] = numbers[3]; // Gain
  } else if (numbers.length === 2) {
    row[2] = numbers[0]; // Quantity
    row[7] = numbers[1]; // Value
  }
}

interface ParsedLine {
  text: string;
  numbers: number[];
}

function parseDataLine(line: string): ParsedLine {
  const numRegex = /-?[\d,]+\.?\d*/g;
  const numbers: number[] = [];
  let match;
  let firstNumPos = -1;

  while ((match = numRegex.exec(line)) !== null) {
    const raw = match[0].replace(/,/g, "");
    if (raw === "" || raw === "." || raw === "-") continue;
    const num = parseFloat(raw);
    if (!isNaN(num)) {
      if (firstNumPos === -1) firstNumPos = match.index;
      numbers.push(num);
    }
  }

  let text = "";
  if (firstNumPos > 0) {
    text = line.substring(0, firstNumPos).trim();
  } else if (numbers.length === 0) {
    text = line.trim();
  }

  text = text.replace(/\s+/g, " ").trim();

  return { text, numbers };
}

function isFooterOrSummary(line: string): boolean {
  const footerPatterns = [
    /^total\b/i,
    /^grand\s+total/i,
    /^sub\s*-?\s*total/i,
    /^note\s*:/i,
    /^disclaimer/i,
    /^\*\s/,
    /^this\s+is\s+a\s+computer/i,
    /^the\s+above/i,
    /^portfolio\s+total/i,
    /^asset\s+class\s+total/i,
  ];
  return footerPatterns.some((p) => p.test(line.trim()));
}

function isPageBreakOrMeta(line: string): boolean {
  const metaPatterns = [
    /^page\s+\d/i,
    /^page\s+of/i,
    /^confidential/i,
    /^generated\s+on/i,
    /^report\s+date/i,
    /^client\s*:/i,
    /^pan\s*:/i,
    /^folio\s*:/i,
    /^address\s*:/i,
    /^portfolio\s+manager/i,
    /^depository/i,
    /^dp\s+id/i,
  ];
  return metaPatterns.some((p) => p.test(line.trim()));
}

function tryFallbackExtraction(lines: string[], headers: string[]): TableExtraction {
  const rows: any[][] = [];
  let pendingCompany = "";

  for (const line of lines) {
    if (isFooterOrSummary(line) || isPageBreakOrMeta(line)) continue;

    const parsed = parseDataLine(line);

    if (parsed.numbers.length === 0 && parsed.text.length > 2) {
      if (!/^(equity|debt|fixed|mutual|scheme|category|asset|sr|sno|s\.no)/i.test(parsed.text)) {
        pendingCompany = parsed.text;
      }
      continue;
    }

    if (parsed.numbers.length >= 3) {
      let companyName = parsed.text;
      if (!companyName && pendingCompany) {
        companyName = pendingCompany;
      }
      pendingCompany = "";

      if (!companyName || companyName.length < 2) continue;

      const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
      row[0] = companyName;
      assignNumbersByHeuristic(row, parsed.numbers);

      if (row[2] !== null && row[2] > 0) {
        rows.push(row);
      }
    }
  }

  return { headers, rows };
}
