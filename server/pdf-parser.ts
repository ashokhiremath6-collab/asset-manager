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

export async function convertPdfToExcelBuffer(pdfBuffer: Buffer): Promise<Buffer> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 });

  let rows: any[][] = [];
  let dateStr = "";
  let rawText = "";

  try {
    const textResult = await parser.getText();
    rawText = textResult.text;
    dateStr = extractDateFromText(rawText);
    console.log("[pdf-parser] Raw text first 2000 chars:", rawText.substring(0, 2000));
  } catch (e: any) {
    console.log("[pdf-parser] getText failed:", e.message);
  }

  try {
    const tableResult = await parser.getTable();
    console.log("[pdf-parser] Tables found: mergedTables=", tableResult.mergedTables?.length, "pages=", tableResult.pages?.length);

    if (tableResult.mergedTables && tableResult.mergedTables.length > 0) {
      for (const mt of tableResult.mergedTables) {
        console.log("[pdf-parser] Merged table rows:", mt.length, "sample:", JSON.stringify(mt.slice(0, 3)));
      }
      rows = extractFromMergedTables(tableResult.mergedTables);
    }

    if (rows.length === 0) {
      for (const page of tableResult.pages) {
        for (const table of page.tables) {
          console.log("[pdf-parser] Page", page.num, "table rows:", table.length, "sample:", JSON.stringify(table.slice(0, 3)));
          const pageRows = extractFromTable(table);
          rows.push(...pageRows);
        }
      }
    }
    console.log("[pdf-parser] Table extraction produced", rows.length, "rows");
  } catch (tableErr: any) {
    console.log("[pdf-parser] getTable failed:", tableErr.message);
  }

  if (rows.length === 0 && rawText) {
    console.log("[pdf-parser] Falling back to text extraction");
    rows = extractFromText(rawText);
    console.log("[pdf-parser] Text extraction produced", rows.length, "rows");
  }

  await parser.destroy();

  if (rows.length === 0) {
    throw new Error(
      "Could not extract any holdings from the PDF. Please ensure the PDF contains a tabular portfolio statement."
    );
  }

  console.log("[pdf-parser] Final rows:", rows.length, "sample:", JSON.stringify(rows.slice(0, 2)));

  const headers = buildHeaders(dateStr);
  const wb = XLSX.utils.book_new();
  const wsData = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, "Holdings");

  const xlsxBuffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return Buffer.from(xlsxBuffer);
}

function buildHeaders(dateStr: string): string[] {
  const headers = [...STANDARD_HEADERS];
  if (dateStr) {
    headers[6] = `Market Price on ${dateStr}`;
    headers[7] = `Value on ${dateStr}`;
  }
  return headers;
}

function extractDateFromText(text: string): string {
  const dateNum = String.raw`\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}`;
  const dateAlpha = String.raw`\d{1,2}[\/\-]\w{3,9}[\/\-]\d{2,4}`;
  const patterns = [
    new RegExp(`as\\s+o[fn][:\\s]*(${dateNum})`, "i"),
    new RegExp(`as\\s+o[fn][:\\s]*(${dateAlpha})`, "i"),
    new RegExp(`valuation\\s+date[:\\s]*(${dateNum})`, "i"),
    new RegExp(`market\\s+price\\s+on[:\\s]*(${dateNum})`, "i"),
    new RegExp(`value\\s+on[:\\s]*(${dateNum})`, "i"),
    new RegExp(`portfolio\\s+value\\s*\\((${dateNum})\\)`, "i"),
    new RegExp(`as\\s+on\\s+date[:\\s]*(${dateNum})`, "i"),
    new RegExp(`(?:date|dated)[:\\s]+(${dateNum})`, "i"),
    new RegExp(`(${dateNum})`, "i"),
  ];

  for (const p of patterns) {
    const match = text.match(p);
    if (match) return match[1];
  }
  return "";
}

interface ColumnMapping {
  colIndex: number;
  standardIndex: number;
}

function identifyColumns(headerRow: string[]): ColumnMapping[] {
  const mappings: ColumnMapping[] = [];
  const patterns: { pattern: RegExp; standardIndex: number; priority: number }[] = [
    { pattern: /^sr\.?\s*$|^s\.?\s*no|^no\.?\s*$/i, standardIndex: -1, priority: 0 },
    { pattern: /security|stock|scrip|company|name|instrument/i, standardIndex: 0, priority: 1 },
    { pattern: /qty|quantity|units|shares/i, standardIndex: 2, priority: 2 },
    { pattern: /avg.*cost|average.*cost|buy.*price|avg.*price|cost\s*price/i, standardIndex: 4, priority: 3 },
    { pattern: /^cost$|cost\s*val|purchase|invest.*val|total\s*cost/i, standardIndex: 5, priority: 4 },
    { pattern: /mkt\s*val|market\s*val|current\s*val|present\s*val|val\s*at\s*mkt/i, standardIndex: 7, priority: 5 },
    { pattern: /mkt\s*price|market\s*price|cmp|ltp|current\s*price/i, standardIndex: 6, priority: 6 },
    { pattern: /alloc|weight|%\s*asset|asset\s*%|%\s*of|portfolio\s*%/i, standardIndex: 1, priority: 7 },
    { pattern: /gain|loss|p\s*(&|and)\s*l|profit|return\s*inr|unreali/i, standardIndex: 8, priority: 8 },
    { pattern: /return\s*%|gain\s*%|loss\s*%|%\s*return|%\s*gain/i, standardIndex: 9, priority: 9 },
    { pattern: /lot\s*size/i, standardIndex: 3, priority: 10 },
  ];

  for (let ci = 0; ci < headerRow.length; ci++) {
    const cell = (headerRow[ci] || "").trim();
    if (!cell) continue;

    for (const p of patterns) {
      if (p.pattern.test(cell)) {
        if (p.standardIndex >= 0) {
          if (!mappings.find((m) => m.standardIndex === p.standardIndex)) {
            mappings.push({ colIndex: ci, standardIndex: p.standardIndex });
          }
        }
        break;
      }
    }
  }

  return mappings;
}

function extractFromMergedTables(mergedTables: string[][][]): any[][] {
  const rows: any[][] = [];

  for (const table of mergedTables) {
    const tableRows = extractFromTable(table);
    rows.push(...tableRows);
  }

  return rows;
}

function extractFromTable(table: string[][]): any[][] {
  if (!table || table.length < 2) return [];

  let headerRowIdx = -1;
  let columnMap: ColumnMapping[] = [];

  for (let i = 0; i < Math.min(table.length, 10); i++) {
    const row = table[i];
    const mapping = identifyColumns(row);
    if (mapping.length >= 2) {
      headerRowIdx = i;
      columnMap = mapping;
      break;
    }
  }

  if (headerRowIdx === -1) {
    return extractFromTableByPosition(table);
  }

  const hasSecurityCol = columnMap.find((m) => m.standardIndex === 0);
  const hasQtyCol = columnMap.find((m) => m.standardIndex === 2);

  const rows: any[][] = [];

  for (let i = headerRowIdx + 1; i < table.length; i++) {
    const tableRow = table[i];
    if (!tableRow || tableRow.length === 0) continue;

    const joinedRow = tableRow.join(" ").trim().toLowerCase();
    if (isFooterLine(joinedRow)) continue;

    const stdRow: any[] = new Array(STANDARD_HEADERS.length).fill(null);

    for (const mapping of columnMap) {
      const cellVal = (tableRow[mapping.colIndex] || "").trim();
      if (!cellVal) continue;

      if (mapping.standardIndex === 0) {
        stdRow[0] = cleanCompanyName(cellVal);
      } else {
        const num = parseNumber(cellVal);
        if (num !== null) {
          stdRow[mapping.standardIndex] = num;
        }
      }
    }

    if (!hasSecurityCol && tableRow.length > 0) {
      const firstCell = (tableRow[0] || "").trim();
      const secondCell = tableRow.length > 1 ? (tableRow[1] || "").trim() : "";
      if (firstCell && !/^\d+$/.test(firstCell) && firstCell.length > 2) {
        stdRow[0] = cleanCompanyName(firstCell);
      } else if (secondCell && secondCell.length > 2 && !/^\d/.test(secondCell)) {
        stdRow[0] = cleanCompanyName(secondCell);
      }
    }

    if (!stdRow[0] || stdRow[0].length < 2) continue;

    if (hasQtyCol) {
      if (stdRow[2] === null || stdRow[2] <= 0) continue;
    } else {
      const numericCount = stdRow.filter((v: any, idx: number) => idx > 0 && typeof v === "number").length;
      if (numericCount < 2) continue;
    }

    if (stdRow[5] === null && stdRow[2] !== null && stdRow[4] !== null) {
      stdRow[5] = stdRow[2] * stdRow[4];
    }
    if (stdRow[8] === null && stdRow[5] !== null && stdRow[7] !== null) {
      stdRow[8] = stdRow[7] - stdRow[5];
    }
    if (stdRow[9] === null && stdRow[8] !== null && stdRow[5] !== null && stdRow[5] > 0) {
      stdRow[9] = (stdRow[8] / stdRow[5]) * 100;
    }

    rows.push(stdRow);
  }

  return rows;
}

function extractFromTableByPosition(table: string[][]): any[][] {
  const rows: any[][] = [];

  for (const tableRow of table) {
    if (!tableRow || tableRow.length < 3) continue;

    const joinedRow = tableRow.join(" ").trim().toLowerCase();
    if (isFooterLine(joinedRow)) continue;
    if (isHeaderLine(joinedRow)) continue;

    let companyName = "";
    const numbers: number[] = [];

    for (const cell of tableRow) {
      const trimmed = (cell || "").trim();
      if (!trimmed) continue;

      const num = parseNumber(trimmed);
      if (num !== null) {
        numbers.push(num);
      } else if (!companyName && trimmed.length > 2 && !/^\d+$/.test(trimmed)) {
        companyName = cleanCompanyName(trimmed);
      }
    }

    if (!companyName || numbers.length < 2) continue;

    const stdRow: any[] = new Array(STANDARD_HEADERS.length).fill(null);
    stdRow[0] = companyName;
    assignNumbersByHeuristic(stdRow, numbers);

    if (stdRow[2] !== null && stdRow[2] > 0) {
      rows.push(stdRow);
    }
  }

  return rows;
}

function extractFromText(text: string): any[][] {
  const lines = text.split("\n").map((l: string) => l.trim()).filter((l: string) => l.length > 0);
  const rows: any[][] = [];
  let pendingCompany = "";

  for (const line of lines) {
    if (isFooterLine(line.toLowerCase())) continue;
    if (isMetaLine(line)) continue;

    const parsed = parseDataLine(line);

    if (parsed.numbers.length === 0 && parsed.text.length > 2) {
      if (!isHeaderLine(parsed.text.toLowerCase())) {
        pendingCompany = parsed.text;
      }
      continue;
    }

    if (parsed.numbers.length >= 2) {
      let companyName = parsed.text;
      if (!companyName && pendingCompany) {
        companyName = pendingCompany;
      }
      pendingCompany = "";

      if (!companyName || companyName.length < 2) continue;

      const stdRow: any[] = new Array(STANDARD_HEADERS.length).fill(null);
      stdRow[0] = cleanCompanyName(companyName);
      assignNumbersByHeuristic(stdRow, parsed.numbers);

      if (stdRow[2] !== null && stdRow[2] > 0) {
        rows.push(stdRow);
      }
    }
  }

  return rows;
}

function assignNumbersByHeuristic(row: any[], numbers: number[]): void {
  if (numbers.length >= 7) {
    row[1] = numbers[0];
    row[2] = numbers[1];
    row[4] = numbers[2];
    row[5] = numbers[3];
    row[6] = numbers[4];
    row[7] = numbers[5];
    row[9] = numbers[6];
    if (numbers.length >= 8) row[8] = numbers[7];
  } else if (numbers.length >= 5) {
    row[2] = numbers[0];
    row[5] = numbers[1];
    row[7] = numbers[2];
    if (numbers.length >= 4) row[8] = numbers[3];
    if (numbers.length >= 5) row[9] = numbers[4];
    if (row[2] > 0 && row[5] > 0) row[4] = row[5] / row[2];
    if (row[2] > 0 && row[7] > 0) row[6] = row[7] / row[2];
  } else if (numbers.length === 4) {
    row[2] = numbers[0];
    row[5] = numbers[1];
    row[7] = numbers[2];
    row[9] = numbers[3];
    if (row[2] > 0 && row[5] > 0) row[4] = row[5] / row[2];
    if (row[2] > 0 && row[7] > 0) row[6] = row[7] / row[2];
  } else if (numbers.length === 3) {
    row[2] = numbers[0];
    row[5] = numbers[1];
    row[7] = numbers[2];
    if (row[2] > 0 && row[5] > 0) row[4] = row[5] / row[2];
    if (row[2] > 0 && row[7] > 0) row[6] = row[7] / row[2];
  } else if (numbers.length === 2) {
    row[2] = numbers[0];
    row[7] = numbers[1];
  }
}

function parseNumber(s: string): number | null {
  const cleaned = s.replace(/,/g, "").replace(/\s/g, "").trim();
  if (!cleaned || cleaned === "-" || cleaned === "--" || cleaned === "." || cleaned === "N/A") return null;

  const pctMatch = cleaned.match(/^(-?[\d.]+)\s*%$/);
  if (pctMatch) {
    const num = parseFloat(pctMatch[1]);
    return isNaN(num) ? null : num;
  }

  const num = parseFloat(cleaned);
  if (isNaN(num)) return null;
  return num;
}

function cleanCompanyName(name: string): string {
  return name
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\d+[\.\)\s]+/, "")
    .trim();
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

  return { text: text.replace(/\s+/g, " ").trim(), numbers };
}

function isFooterLine(line: string): boolean {
  const patterns = [
    /^total\b/, /^grand\s+total/, /^sub\s*-?\s*total/, /^portfolio\s+total/,
    /^asset\s+class\s+total/, /^note\s*:/, /^disclaimer/, /^\*\s/,
    /^this\s+is\s+a\s+computer/, /^the\s+above/, /^portfolio\s+returns/,
    /^capital\s+invested/, /^withdrawal/, /^net\s+capital/, /^total\s+gain/,
    /^total\s+income/, /^total\s+expenses/, /^portfolio\s+value/,
    /^portfolio\s+summary/, /^performance/,
  ];
  return patterns.some((p) => p.test(line.trim().toLowerCase()));
}

function isHeaderLine(line: string): boolean {
  const patterns = [
    /^sr\.?\s+security/, /^s\.?\s*no/, /^security\s+quantity/,
    /^portfolio\s+holdings/, /^stock\s+name/,
  ];
  return patterns.some((p) => p.test(line.trim().toLowerCase()));
}

function isMetaLine(line: string): boolean {
  const patterns = [
    /^page\s+\d/i, /^confidential/i, /^generated\s+on/i,
    /^report\s+date/i, /^client\s*:/i, /^pan\s*:/i,
    /^folio\s*:/i, /^address\s*:/i, /^portfolio\s+manager/i,
    /^depository/i, /^dp\s+id/i, /^strategy\s*:/i,
    /^account\s*:/i, /^inception\s+date/i, /^investment\s+objective/i,
    /^sector\s+allocation/i, /^since\s+\d/i,
  ];
  return patterns.some((p) => p.test(line.trim()));
}
