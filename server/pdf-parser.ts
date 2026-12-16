import { PDFParse } from "pdf-parse";
import { STATEMENT_RECOGNITION_GUIDANCE } from "@shared/statement-recognition-guidance";
import * as XLSX from "xlsx";
import { openai } from "./replit_integrations/image/client";
import { OPENAI_DEFAULT_MODEL } from "./ai-models";
import { runStatementReadWithDeadline, isStatementReadingTimeout, type StatementReadBudget } from "./statement-reading-deadline";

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

export interface PdfParseResult {
  excelBuffer: Buffer;
  entityName?: string;
  accountId?: string;
}

export async function convertPdfToExcelBuffer(pdfBuffer: Buffer, password?: string, options?: { budgetMs?: number }): Promise<PdfParseResult> {
  return runStatementReadWithDeadline(budget => convertPdfWithinDeadline(pdfBuffer, password, budget), options?.budgetMs);
}

async function convertPdfWithinDeadline(pdfBuffer: Buffer, password: string | undefined, budget: StatementReadBudget): Promise<PdfParseResult> {
  let rawText = "";
  let isPasswordError = false;

  const tryWithPassword = async (pw?: string): Promise<string> => {
    const opts: any = { data: pdfBuffer, verbosity: 0 };
    if (pw) opts.password = pw;
    const parser = new PDFParse(opts);
    try {
      const textResult = await parser.getText();
      return textResult.text;
    } catch (e: any) {
      const msg = (e.message || "").toLowerCase();
      if (msg.includes("password") || msg.includes("encrypted") || msg.includes("no password given")) {
        isPasswordError = true;
        return "";
      }
      console.log("[pdf-parser] getText failed:", e.message);
      return "";
    } finally {
      await parser.destroy();
    }
  };

  if (password) {
    rawText = await tryWithPassword(password);
    if (!rawText && isPasswordError) {
      throw Object.assign(new Error("Incorrect password. Please try again."), { code: "PASSWORD_REQUIRED" });
    }
  } else {
    rawText = await tryWithPassword();
  }

  if (!rawText && isPasswordError) {
    throw Object.assign(new Error("This PDF is password-protected. Please provide the password."), { code: "PASSWORD_REQUIRED" });
  }

  if (!rawText) {
    throw new Error("Could not extract text from the PDF.");
  }

  let dateStr = extractDateFromText(rawText);
  const accountInfo = extractAccountInfo(rawText);
  let rows = extractHoldingsFromText(rawText);

  const pageCount = rawText.split(/-- \d+ of \d+ --|\f/).length;
  const badQuality = rows.length === 0 || checkBadQuality(rows, rawText.length, pageCount);

  if (badQuality) {
    console.log("[pdf-parser] Text parser produced bad results (" + rows.length + " rows, pages=" + pageCount + ", textLen=" + rawText.length + "). Trying AI fallback...");
    try {
      budget.check();
      const aiResult = await parseWithAI(rawText, budget);
      budget.check();
      if (aiResult.rows.length > rows.length && !checkBadQuality(aiResult.rows, rawText.length, pageCount)) {
        console.log("[pdf-parser] AI fallback extracted", aiResult.rows.length, "holdings");
        rows = aiResult.rows;
        if (aiResult.entityName && !accountInfo.entityName) {
          accountInfo.entityName = aiResult.entityName;
        }
        if (aiResult.accountId && !accountInfo.accountId) {
          accountInfo.accountId = aiResult.accountId;
        }
        if (aiResult.dateStr && !dateStr) {
          dateStr = aiResult.dateStr;
        }
      }
    } catch (aiErr: any) {
      if (isStatementReadingTimeout(aiErr) || budget.signal.aborted) throw aiErr;
      budget.check();
      console.log("[pdf-parser] AI fallback failed:", aiErr.message);
    }
  }

  if (rows.length === 0) {
    throw new Error(
      "Could not extract any holdings from the PDF. Please ensure the PDF contains a tabular portfolio statement."
    );
  }

  console.log("[pdf-parser] Extracted", rows.length, "holdings. Entity:", accountInfo.entityName || "none");

  const headers = buildHeaders(dateStr);
  const wb = XLSX.utils.book_new();
  const wsData = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, "Holdings");

  const xlsxBuffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return {
    excelBuffer: Buffer.from(xlsxBuffer),
    entityName: accountInfo.entityName || undefined,
    accountId: accountInfo.accountId || undefined,
  };
}

function buildHeaders(dateStr: string): string[] {
  const headers = [...STANDARD_HEADERS];
  if (dateStr) {
    headers[6] = `Market Price on ${dateStr}`;
    headers[7] = `Value on ${dateStr}`;
  }
  return headers;
}

function extractAccountInfo(text: string): { entityName: string; accountId: string; currency: string } {
  const accountMatch = text.match(/Account[:\s]+(\d+)\s*[-–]\s*(.+?)(?:\s*[-–]\s*\w+)?\s*\n/i);
  if (accountMatch) {
    return {
      entityName: accountMatch[2].trim(),
      accountId: accountMatch[1].trim(),
      currency: "INR",
    };
  }

  const clientMatch = text.match(/Client[:\s]+(.+?)(?:\s*[-–]\s*(\d+))?\s*\n/i);
  if (clientMatch) {
    return {
      entityName: clientMatch[1].trim(),
      accountId: clientMatch[2]?.trim() || "xxxx",
      currency: "INR",
    };
  }

  return { entityName: "", accountId: "", currency: "" };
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

  if (/^(total|grand total|sub total|portfolio total)/i.test(companyName)) {
    return null;
  }

  if (/^cash$/i.test(companyName)) {
    const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
    row[0] = "Cash";
    const cashValue = numbers.length >= 3 ? numbers[2] : (numbers.length > 0 ? numbers[numbers.length - 1] : null);
    row[2] = 1;
    row[4] = cashValue;
    row[5] = cashValue;
    row[6] = cashValue;
    row[7] = cashValue;
    if (numbers.length >= 4) row[1] = numbers[3];
    return row;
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

function checkBadQuality(rows: any[][], textLength?: number, pageCount?: number): boolean {
  if (rows.length === 0) return true;
  let badNameCount = 0;
  for (const row of rows) {
    const name = String(row[0] || "").trim();
    if (/^[\d.,\-\s%]+$/.test(name) || name.length <= 2) {
      badNameCount++;
    }
    if (/^(years?|dividend|interest|receivable|accrued)/i.test(name)) {
      badNameCount++;
    }
  }
  if (badNameCount > rows.length * 0.3) return true;
  if (textLength && textLength > 10000 && rows.length < 5) return true;
  if (pageCount && pageCount > 5 && rows.length < 10) return true;
  return false;
}

function extractHoldingsSection(text: string): string {
  const markers = [
    /PORTFOLIO\s+APPRAISAL/i,
    /By\s+Asset\s+Class/i,
    /portfolio\s+holdings/i,
    /security\s+quantity\s+unit\s*cost/i,
  ];
  let startIdx = -1;
  for (const m of markers) {
    const match = text.search(m);
    if (match >= 0 && (startIdx < 0 || match < startIdx)) {
      startIdx = match;
      break;
    }
  }
  if (startIdx < 0) return "";
  const headerContext = text.substring(0, Math.min(500, startIdx));
  return headerContext + "\n...\n" + text.substring(startIdx);
}

const AI_PDF_PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
You are a financial data extraction expert. Analyze this raw text extracted from a PDF portfolio/holdings statement and extract all holdings data into structured JSON.

Extract EVERY stock/company holding. For each holding, extract:
- companyName: The company/stock name (clean it up, use proper casing)
- quantity: Number of shares/units
- avgCost: Average purchase cost per share (null if not found)
- purchaseValue: Total cost/investment value (null if not found)
- marketPrice: Current market price per share (null if not found)
- currentValue: Current market value (null if not found)
- allocationPct: Portfolio allocation percentage (null if not found)
- gainValue: Unrealized gain/loss amount (null if not found)
- gainPct: Unrealized gain/loss percentage (null if not found)

Also extract:
- asOfDate: The valuation/statement date (format as shown in document)
- entityName: Account holder / entity / client name if visible
- accountId: Account/client number if visible

CRITICAL RULES:
1. Company names must be actual company/stock names (e.g. "HDFC Bank Ltd", "Reliance Industries"), NOT numbers or codes
2. Extract ALL holdings rows, not just a sample - there may be dozens across multiple pages
3. Numbers should be plain numbers without commas or currency symbols
4. Negative gains should be negative numbers
5. If a field is not visible, use null
6. For "Cash" or "Cash and Cash Equivalents" entries, use companyName "Cash"
7. Skip total/summary rows
8. For percentage fields, use the number (e.g. 5.2 not "5.2%")
9. IMPORTANT: PDF text extraction often merges adjacent columns. Numbers like "602,2371,404" may be TWO values merged together (e.g. gain=602,237 and quantity=1,404). Use context and column headers to separate them correctly.
10. Look for column headers like "Security Quantity Unit Cost Cost Price Market Value Gain/Loss" to understand the data layout
11. If text appears across multiple pages with repeated headers, extract holdings from ALL pages

Respond with ONLY valid JSON:
{
  "asOfDate": "string or null",
  "entityName": "string or null",
  "accountId": "string or null",
  "holdings": [
    {
      "companyName": "string",
      "quantity": number,
      "avgCost": number or null,
      "purchaseValue": number or null,
      "marketPrice": number or null,
      "currentValue": number or null,
      "allocationPct": number or null,
      "gainValue": number or null,
      "gainPct": number or null
    }
  ]
}`;

async function parseWithAI(rawText: string, budget: StatementReadBudget): Promise<{ rows: any[][]; entityName: string; accountId: string; dateStr: string }> {
  const holdingsSection = extractHoldingsSection(rawText);
  const textToSend = holdingsSection || rawText;
  const truncated = textToSend.length > 60000 ? textToSend.slice(0, 60000) : textToSend;

  const response = await openai.chat.completions.create({
    model: OPENAI_DEFAULT_MODEL,
    messages: [
      { role: "system", content: AI_PDF_PROMPT },
      { role: "user", content: "Here is the raw text from the PDF:\n\n" + truncated },
    ],
    max_completion_tokens: 8192,
  }, budget.requestOptions());

  const responseText = response.choices[0]?.message?.content || "";
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("No JSON in AI response");

  const parsed = JSON.parse(jsonMatch[0]);
  const holdings = parsed.holdings || [];
  const rows: any[][] = [];

  for (const h of holdings) {
    const name = String(h.companyName || "").trim();
    if (!name || /^(total|grand total|sub total)/i.test(name)) continue;

    const qty = typeof h.quantity === "number" ? h.quantity : parseFloat(h.quantity) || 0;
    if (qty <= 0 && !/^cash$/i.test(name)) continue;

    const row: any[] = new Array(STANDARD_HEADERS.length).fill(null);
    row[0] = name;
    row[1] = h.allocationPct != null ? Number(h.allocationPct) : null;
    row[2] = /^cash$/i.test(name) ? 1 : qty;
    row[4] = h.avgCost != null ? Number(h.avgCost) : null;
    row[5] = h.purchaseValue != null ? Number(h.purchaseValue) : null;
    row[6] = h.marketPrice != null ? Number(h.marketPrice) : null;
    row[7] = h.currentValue != null ? Number(h.currentValue) : null;
    row[8] = h.gainValue != null ? Number(h.gainValue) : null;
    row[9] = h.gainPct != null ? Number(h.gainPct) : null;

    if (row[4] === null && row[2] > 0 && row[5] != null) row[4] = row[5] / row[2];
    if (row[6] === null && row[2] > 0 && row[7] != null) row[6] = row[7] / row[2];
    if (row[8] === null && row[5] != null && row[7] != null) row[8] = row[7] - row[5];
    if (row[9] === null && row[8] != null && row[5] != null && row[5] > 0) row[9] = (row[8] / row[5]) * 100;

    rows.push(row);
  }

  return {
    rows,
    entityName: parsed.entityName || "",
    accountId: parsed.accountId || "",
    dateStr: parsed.asOfDate || "",
  };
}
