import type { Express } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import { createHash } from "node:crypto";
import { workbookProfile } from "@shared/import-workbook-review";
import type { RecognitionIssue } from "@shared/import-recognition-review";
import { assetDateToIso } from "@shared/asset-date";

const numeric = new Set(["investedAmount", "currentValue", "quantity", "units", "nav", "faceValuePerUnit", "purchasePrice",
  "avgCost", "marketPrice", "amountInvested", "currentValuation", "committedCapital", "calledCapital", "distributions", "couponRate"]);
const dateFields = new Set(["purchaseDate", "maturityDate", "investmentDate", "statementDate"]);
const moneyFields = new Set([...numeric].filter(field => !["quantity", "units", "couponRate"].includes(field)));
const multipliers = ["1", "1000", "100000", "10000000", "1000000", "1000000000"];
const label = (field: string) => field.replace(/([A-Z])/g, " $1").replace(/^./, value => value.toUpperCase());

export function mapImportWorkbook(buffer: Buffer, path: string, choices?: Record<string, string>) {
  const profile = workbookProfile(path);
  if (!profile) throw new Error("This reader has its own protected review. Use its original preview.");
  const workbook = XLSX.read(Buffer.from(buffer), { type: "buffer", cellDates: true });
  if (workbook.SheetNames.length > 1 && !choices?.__sheet) return { issues: [{
    key: "__sheet", field: "Worksheet", source: "Multiple worksheets", context: "Original uploaded workbook",
    message: "Which worksheet should be reviewed? No other worksheets will be imported by this selection.",
    allowKeep: false, choices: workbook.SheetNames.map((name, index) => ({ id: String(index), label: name })),
  }] as RecognitionIssue[] };
  const sheetIndex = choices?.__sheet == null ? 0 : Number(choices.__sheet);
  if (!Number.isInteger(sheetIndex) || !workbook.SheetNames[sheetIndex]) throw new Error("Select an existing source worksheet.");
  const sheetName = workbook.SheetNames[sheetIndex];
  const matrix = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets[sheetName], { header: 1, defval: null, blankrows: false });
  const displayed = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets[sheetName], { header: 1, defval: null, blankrows: false, raw: false });
  if (matrix.length > 10_001) throw new Error("Column review supports up to 10,000 rows. No rows have been saved.");
  const headerIndex = matrix.findIndex(row => row.filter(cell => cell != null && String(cell).trim()).length >= 2);
  if (headerIndex < 0 || !matrix[headerIndex + 1]) throw new Error("No readable column headings and data rows were found. The original file has not been changed.");
  const headers = matrix[headerIndex].map((value, index) => String(value ?? `Column ${index + 1}`));
  const sourceDates = new Set<string>();
  for (const row of matrix.slice(0, 30)) for (const cell of row) {
    if (!(cell instanceof Date) && !(typeof cell === "string" && /(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}[- ]+[A-Za-z]{3,9}[- ]+\d{4})/.test(cell.trim()))) continue;
    const date = cell instanceof Date ? cell.toISOString().slice(0, 10) : assetDateToIso(String(cell));
    if (date) sourceDates.add(date);
  }
  if (headers.length > 200) throw new Error("This worksheet has more than 200 columns. Choose a worksheet containing the investment table.");
  if (!choices || !(profile.fields as readonly string[]).some(field => field in choices)) {
    const issues: RecognitionIssue[] = profile.fields.filter(field => field !== "currency").map(field => ({
      key: field, field: label(field), source: "Unfamiliar workbook columns", context: `Worksheet: ${sheetName}`,
      message: `Which source column contains ${label(field).toLowerCase()}? The mapped rows will be shown in the usual preview before any save.`,
      allowKeep: false,
      choices: [
        ...headers.map((header, index) => ({ id: String(index), label: `${header} (${XLSX.utils.encode_col(index)})`,
          detail: `Sample: ${matrix.slice(headerIndex + 1, headerIndex + 4).map(row => String(row[index] ?? "—")).join(" · ")}` })),
        ...(!(profile.required as readonly string[]).includes(field) ? [{ id: "__skip", label: "Not present in this document" }] : []),
      ],
    }));
    issues.push({
      key: "__currency", field: "Currency of these figures", source: "Document denomination",
      context: `Worksheet: ${sheetName}`, message: "Confirm the denomination of the selected amounts. This review does not convert currencies.",
      allowKeep: false, choices: ((profile.fields as readonly string[]).includes("currency") ? ["INR", "USD", "EUR", "GBP", "SGD", "AED", "AUD", "CAD", "CHF", "JPY", "HKD"] : ["INR"])
        .map(code => ({ id: code, label: code })),
    });
    issues.push({
      key: "__valuationDate", field: "Valuation date", source: "Date applying to these values",
      context: `Worksheet: ${sheetName}`, message: "Choose the document's valuation date, or explicitly confirm that you are entering a current valuation. Source dates can include purchase dates, so check the original.",
      allowKeep: false, choices: [...sourceDates].map(date => ({ id: date, label: date, detail: "Date found in source; check its meaning" }))
        .concat([{ id: "__today", label: "Current valuation entered today", detail: "User-confirmed current date, not an extracted statement date" }]),
    });
    return { issues };
  }
  const permitted = new Set<string>([...profile.fields, "__sheet", "__currency", "__valuationDate", ...[...moneyFields].map(field => `__scale.${field}`)]);
  if (Object.keys(choices).some(key => !permitted.has(key))) throw new Error("Choose only the displayed source fields.");
  const currency = choices.__currency;
  const currencies = (profile.fields as readonly string[]).includes("currency") ? ["INR", "USD", "EUR", "GBP", "SGD", "AED", "AUD", "CAD", "CHF", "JPY", "HKD"] : ["INR"];
  if (!currencies.includes(currency)) throw new Error("Confirm the source currency. This importer does not convert currencies.");
  if (choices.__valuationDate !== "__today" && !sourceDates.has(choices.__valuationDate)) throw new Error("Choose the reviewed valuation date before continuing.");
  const asOfDate = choices.__valuationDate === "__today"
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
    : choices.__valuationDate;
  for (const field of profile.fields) {
    if (field === "currency") continue;
    const selected = choices[field];
    if (selected === "__skip" && !(profile.required as readonly string[]).includes(field)) continue;
    if (!/^\d+$/.test(selected || "") || Number(selected) >= headers.length) throw new Error(`Choose a source column for ${label(field)}.`);
  }
  const amountFields = profile.fields.filter(field => moneyFields.has(field) && choices[field] !== "__skip");
  const unitsIssues: RecognitionIssue[] = [];
  for (const field of amountFields) {
    const heading = headers[Number(choices[field])];
    const statedCurrency = heading?.match(/\b(INR|USD|EUR|GBP|SGD|AED|AUD|CAD|CHF|JPY|HKD)\b/i)?.[1]?.toUpperCase();
    if (statedCurrency && statedCurrency !== currency) throw new Error(`${label(field)} is labelled ${statedCurrency}, not ${currency}. Select the correct source column or use the importer for that currency; no currency conversion has been applied.`);
    if (choices[`__scale.${field}`] == null) unitsIssues.push({
      key: `__scale.${field}`, field: `${label(field)} units`, source: heading,
      context: `${currency} · worksheet ${sheetName}`, message: "Confirm the source amount units. Counts, dates and coupon percentages are not scaled.",
      allowKeep: false, choices: [
        { id: "1", label: "Full currency amounts" }, { id: "1000", label: "Amounts in thousands" },
        { id: "100000", label: "Amounts in lakhs" }, { id: "10000000", label: "Amounts in crores" },
        { id: "1000000", label: "Amounts in millions" }, { id: "1000000000", label: "Amounts in billions" },
      ],
    });
    else if (!multipliers.includes(choices[`__scale.${field}`])) throw new Error(`Choose the displayed amount units for ${label(field)}.`);
  }
  if (unitsIssues.length) return { issues: unitsIssues };
  const rows: Record<string, any>[] = [];
  const excluded: Array<{ sourceRow: number; reason: string }> = [];
  for (const [ordinal, row] of matrix.slice(headerIndex + 1).entries()) {
    if (row.every(cell => cell == null || String(cell).trim() === "")) continue;
    if (path === "/api/debt-funds/import-excel" && row.some(cell => typeof cell === "string" && /^INE[A-Z0-9]{9}$/i.test(cell.trim()))) {
      excluded.push({ sourceRow: headerIndex + ordinal + 2, reason: "Non-fund ISIN: review in the appropriate stock or fixed-income importer, not Debt Funds." });
      continue;
    }
    const mapped: Record<string, any> = {};
    for (const field of profile.fields) {
      if (field === "currency") { mapped.currency = currency; continue; }
      if (choices[field] === "__skip") continue;
      let value: any = row[Number(choices[field])];
      if (value == null || typeof value === "string" && /^(?:\s*|—|-|N\/A)$/i.test(value.trim())) value = null;
      else if (numeric.has(field)) {
        if (field === "couponRate") value = displayed[headerIndex + ordinal + 1]?.[Number(choices[field])] ?? value;
        const cleaned = typeof value === "number" ? value : Number(String(value).replace(field === "couponRate" ? /[₹$,%\s*]/g : /[₹$,\s*]/g, ""));
        if (!Number.isFinite(cleaned)) throw new Error(`Row ${headerIndex + ordinal + 2}: ${label(field)} is not a readable amount. Correct the source column selection.`);
        value = cleaned * (moneyFields.has(field) ? Number(choices[`__scale.${field}`]) : 1);
        if (!Number.isFinite(value)) throw new Error(`Row ${headerIndex + ordinal + 2}: ${label(field)} exceeds supported amounts.`);
      } else if (dateFields.has(field)) {
        value = value instanceof Date ? value.toISOString().slice(0, 10) : assetDateToIso(String(value)) || String(value);
      } else value = String(value).trim();
      mapped[field] = value;
    }
    if (/^(?:grand\s+total|sub\s*total|total)$/i.test(String(mapped[profile.name] || ""))) continue;
    for (const field of profile.required) {
      if (mapped[field] == null || mapped[field] === "") throw new Error(`Row ${headerIndex + ordinal + 2}: ${label(field)} is missing. Check the selected columns before continuing.`);
    }
    rows.push(mapped);
  }
  if (!rows.length) throw new Error("No complete investment rows were mapped.");
  const warnings = ["Columns mapped by the user. Review every row and its investor before saving; this is not automatic financial verification.",
    ...excluded.map(row => `Row ${row.sourceRow}: ${row.reason}`)];
  return { [profile.collection]: rows, count: rows.length, total: rows.length, totalFunds: rows.length, asOfDate, errors: warnings,
    sourceReview: { method: "USER_MAPPED_COLUMNS", sourceHash: createHash("sha256").update(buffer).digest("hex"),
      excludedRows: excluded, asOfDate, dateProvenance: choices.__valuationDate === "__today" ? "USER_CONFIRMED_CURRENT" : "USER_SELECTED_SOURCE_DATE",
      sheetName, mapping: choices, columns: Object.fromEntries(Object.entries(choices).map(([field, index]) => [field,
        index === "__skip" ? "Not present" : field === "__sheet" ? sheetName :
          field === "__currency" ? "Source currency selection" : field === "__valuationDate" ? "Valuation date selection" :
            field.startsWith("__scale.") ? headers[Number(choices[field.slice("__scale.".length)])] : headers[Number(index)]])), automaticVerification: false },
    warnings };
}

export function registerImportWorkbookReview(app: Express, dependencies: {
  tenant(req: any, res: any): Promise<string | null>;
  role(req: any, res: any, tenantId: string, role: "analyst"): Promise<boolean>;
  record(req: any, tenantId: string, source: any): Promise<void>;
}) {
  app.post("/api/imports/workbook-review", async (req, res, next) => {
    try {
      const tenantId = await dependencies.tenant(req, res);
      if (!tenantId || !await dependencies.role(req, res, tenantId, "analyst")) return;
      res.locals.workbookReviewTenant = tenantId;
      next();
    } catch (error) { next(error); }
  }, multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } }).single("file"), async (req, res) => {
    try {
      const tenantId = res.locals.workbookReviewTenant as string;
      if (!req.file || !/\.(?:csv|xls|xlsx)$/i.test(req.file.originalname)) return res.status(400).json({ message: "Choose the original CSV, XLS or XLSX file." });
      const choices = req.body.mapping ? JSON.parse(req.body.mapping) : undefined;
      const result = mapImportWorkbook(req.file.buffer, String(req.body.reader || ""), choices);
      if (result.sourceReview) {
        try { await dependencies.record(req, tenantId, result.sourceReview); }
        catch {
          return res.status(503).json({ message: "Unable to record the column review right now. No financial rows have been saved. Please retry the preview." });
        }
      }
      res.json(result);
    } catch (error) {
      res.status(422).json({ message: error instanceof Error ? error.message : "Could not map the source columns." });
    }
  });
}
