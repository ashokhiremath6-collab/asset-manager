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

  let rawText = "";

  try {
    const textResult = await parser.getText();
    rawText = textResult.text;
  } catch (e: any) {
    console.log("[pdf-parser] getText failed:", e.message);
  }

  await parser.destroy();

  if (!rawText) {
    throw new Error("Could not extract text from the PDF.");
  }

  const dateStr = extractDateFromText(rawText);
  const rows = extractHoldingsFromText(rawText);

  if (rows.length === 0) {
    throw new Error(
      "Could not extract any holdings from the PDF. Please ensure the PDF contains a tabular portfolio statement."
    );
  }

  console.log("[pdf-parser] Extracted", rows.length, "holdings. Sample:", JSON.stringify(rows.slice(0, 2)));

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
  const patterns = [
    /as\s+o[fn][:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /as\s+o[fn][:\s]*(\d{1,2}[\/\-]\w{3,9}[\/\-]\d{2,4})/i,
    /valuation\s+date[:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /portfolio\s+value\s*\((\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\)/i,
    /(?:date|dated)[:\s]+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
  ];

  for (const p of patterns) {
    const match = text.match(p);
    if (match) return match[1];
  }
  return "";
}

function extractHoldingsFromText(text: string): any[][] {
  const lines = text.split("\n");

  let holdingsStartIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/portfolio\s+holdings/i.test(line)) {
      holdingsStartIdx = i;
      break;
    }
    if (/sr\.?\s+(security|stock|scrip)/i.test(line)) {
      holdingsStartIdx = i;
      break;
    }
  }

  let headerLineIdx = -1;
  const searchStart = holdingsStartIdx >= 0 ? holdingsStartIdx : 0;
  for (let i = searchStart; i < Math.min(lines.length, searchStart + 10); i++) {
    const line = lines[i].trim();
    if (/sr\.?\s/i.test(line) && (/security|quantity|cost|value/i.test(line))) {
      headerLineIdx = i;
      break;
    }
  }

  const dataStartIdx = headerLineIdx >= 0 ? headerLineIdx + 1 : (holdingsStartIdx >= 0 ? holdingsStartIdx + 1 : -1);

  if (dataStartIdx < 0) {
    return extractByNumberedLines(lines);
  }

  return parseNumberedHoldings(lines, dataStartIdx);
}

function isSerialNumberLine(line: string): RegExpMatchArray | null {
  const match = line.match(/^(\d{1,3})\s+([A-Za-z].+)/);
  return match;
}

function parseNumberedHoldings(lines: string[], startIdx: number): any[][] {
  const rows: any[][] = [];

  const entries: { lineIdx: number; restOfLine: string }[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i].trim();
    if (isEndOfHoldings(line)) break;
    const match = isSerialNumberLine(line);
    if (match) {
      entries.push({ lineIdx: i, restOfLine: match[2] });
    }
  }

  for (let e = 0; e < entries.length; e++) {
    const entry = entries[e];
    const nextEntryLineIdx = e + 1 < entries.length ? entries[e + 1].lineIdx : lines.length;

    let fullText = entry.restOfLine;
    for (let j = entry.lineIdx + 1; j < nextEntryLineIdx; j++) {
      const continuation = lines[j].trim();
      if (!continuation || isEndOfHoldings(continuation)) break;
      fullText += " " + continuation;
    }

    const { companyName, numbers } = extractCompanyAndNumbers(fullText);

    if (numbers.length >= 3 && companyName && companyName.length > 1) {
      const row = buildRow(companyName, numbers);
      if (row) rows.push(row);
    }
  }

  if (rows.length === 0) {
    return extractByNumberedLines(lines);
  }

  const totalLineIdx = entries.length > 0 ? entries[entries.length - 1].lineIdx + 1 : startIdx;
  for (let i = totalLineIdx; i < lines.length; i++) {
    const line = lines[i].trim().toLowerCase();
    if (line.startsWith("total")) break;
    if (/^cash\b/i.test(lines[i].trim())) {
      const { numbers } = extractCompanyAndNumbers(lines[i].trim());
      if (numbers.length >= 1) {
        const cashRow: any[] = new Array(STANDARD_HEADERS.length).fill(null);
        cashRow[0] = "Cash";
        cashRow[7] = numbers.length >= 3 ? numbers[2] : numbers[numbers.length - 1];
        rows.push(cashRow);
      }
      break;
    }
  }

  return rows;
}

function extractByNumberedLines(lines: string[]): any[][] {
  const rows: any[][] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const numberedMatch = line.match(/^(\d{1,3})\s+(.+)/);
    if (!numberedMatch) continue;

    const restOfLine = numberedMatch[2];
    let { companyName, numbers } = extractCompanyAndNumbers(restOfLine);

    if (numbers.length < 3) {
      let fullName = companyName || restOfLine;
      let allNums = [...numbers];
      let j = i + 1;
      while (j < lines.length && allNums.length < 3) {
        const nextLine = lines[j].trim();
        if (!nextLine || /^(\d{1,3})\s+/.test(nextLine)) break;
        const next = extractCompanyAndNumbers(nextLine);
        if (next.companyName && allNums.length === 0) {
          fullName = fullName + " " + next.companyName;
        }
        allNums.push(...next.numbers);
        j++;
      }
      companyName = fullName;
      numbers = allNums;
    }

    if (numbers.length >= 3 && companyName && companyName.length > 1) {
      const row = buildRow(companyName, numbers);
      if (row) rows.push(row);
    }
  }

  return rows;
}

interface ExtractResult {
  companyName: string;
  numbers: number[];
}

function extractCompanyAndNumbers(text: string): ExtractResult {
  const numRegex = /(-?[\d,]+\.?\d*)\s*(%)?/g;
  const numbers: number[] = [];
  let match;
  let firstNumPos = -1;

  const testText = text;
  const numPositions: { start: number; end: number; value: number }[] = [];

  while ((match = numRegex.exec(testText)) !== null) {
    const raw = match[1].replace(/,/g, "");
    if (raw === "" || raw === "." || raw === "-") continue;
    const num = parseFloat(raw);
    if (isNaN(num)) continue;

    if (firstNumPos === -1) firstNumPos = match.index;
    numPositions.push({ start: match.index, end: match.index + match[0].length, value: num });
    numbers.push(num);
  }

  let companyName = "";
  if (firstNumPos > 0) {
    companyName = text.substring(0, firstNumPos).trim();
  } else if (numbers.length === 0) {
    companyName = text.trim();
  }

  companyName = companyName.replace(/\s+/g, " ").trim();

  return { companyName, numbers };
}

function buildRow(companyName: string, numbers: number[]): any[] | null {
  if (!companyName || companyName.length < 2) return null;

  companyName = companyName.replace(/\s+/g, " ").trim();

  if (/^(cash|total|grand total|sub total|portfolio total)/i.test(companyName)) {
    if (/^cash$/i.test(companyName)) {
      const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
      row[0] = "Cash";
      row[7] = numbers.length > 0 ? numbers[numbers.length - 2] || numbers[0] : null;
      return row;
    }
    return null;
  }

  const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
  row[0] = companyName;

  if (numbers.length >= 4) {
    row[2] = numbers[0];
    row[5] = numbers[1];
    row[7] = numbers[2];
    row[1] = numbers[3];
    if (row[2] > 0 && row[5] > 0) row[4] = row[5] / row[2];
    if (row[2] > 0 && row[7] > 0) row[6] = row[7] / row[2];
    if (row[5] > 0 && row[7] > 0) {
      row[8] = row[7] - row[5];
      row[9] = (row[8] / row[5]) * 100;
    }
  } else if (numbers.length === 3) {
    row[2] = numbers[0];
    row[5] = numbers[1];
    row[7] = numbers[2];
    if (row[2] > 0 && row[5] > 0) row[4] = row[5] / row[2];
    if (row[2] > 0 && row[7] > 0) row[6] = row[7] / row[2];
    if (row[5] > 0 && row[7] > 0) {
      row[8] = row[7] - row[5];
      row[9] = (row[8] / row[5]) * 100;
    }
  }

  if (row[2] === null || row[2] <= 0) return null;

  return row;
}

function isEndOfHoldings(line: string): boolean {
  const trimmed = line.trim().toLowerCase();
  return (
    /^total\b/.test(trimmed) ||
    /^grand\s+total/.test(trimmed) ||
    /^portfolio\s+summary/.test(trimmed) ||
    /^portfolio\s+value/.test(trimmed) ||
    /^performance/.test(trimmed) ||
    /^disclaimer/.test(trimmed) ||
    /^note\s*:/.test(trimmed) ||
    /^this\s+is\s+a\s+computer/.test(trimmed)
  );
}
