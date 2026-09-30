import * as XLSX from "xlsx";
import crypto from "node:crypto";
import { snapshotDateToIso } from "@shared/snapshot-date";

export const DIRECT_EQUITY_OPENING_DATE = "2026-04-01";

export type OpeningStockRow = {
  companyName: string;
  entityName: string;
  accountId: string | null;
  currency: "INR";
  isin: string | null;
  ticker: string | null;
  quantity: number;
  marketPrice: number;
  currentValue: number;
  lotSize: null;
  avgCost: null;
  allocationPct: null;
  purchaseValue: null;
  gainValue: null;
  gainPct: null;
  irr: null;
  purchaseDate: null;
  needsReview: false;
  rawHoldingText: string;
  rawRowJson: Record<string, string | number>;
};

export class OpeningStockImportError extends Error {
  statusCode = 400;
  code = "INVALID_OPENING_STOCK_WORKBOOK";
}

const key = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
const cell = (value: unknown) => String(value ?? "").trim();
const number = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const cleaned = value.replace(/[₹,\s]/g, "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

const columns = {
  owner: ["owner", "entity", "entityname", "investor", "investorname", "holder"],
  name: ["stock", "stockname", "company", "companyname", "security", "securityname", "scrip", "scripname"],
  isin: ["isin", "isincode"],
  ticker: ["ticker", "symbol", "stocksymbol", "nseticker"],
  quantity: ["quantity", "shares", "sharequantity", "units", "holdingquantity"],
  price: ["price", "marketprice", "closingprice", "pricepershare"],
  value: ["value", "marketvalue", "currentvalue", "holdingvalue", "closingvalue"],
  account: ["account", "accountid", "demat", "demataccount", "dpaccount", "folio"],
  currency: ["currency", "ccy"],
  date: ["asofdate", "statementdate", "valuationdate"],
} as const;

function headerColumns(row: unknown[]) {
  const names = row.map(key);
  const find = (aliases: readonly string[]) => names.findIndex(name => aliases.includes(name));
  const indexes = Object.fromEntries(Object.entries(columns).map(([name, aliases]) => [name, find(aliases)])) as
    Record<keyof typeof columns, number>;
  return indexes.owner >= 0 && indexes.name >= 0 && indexes.quantity >= 0 &&
    (indexes.isin >= 0 || indexes.ticker >= 0) && (indexes.price >= 0 || indexes.value >= 0)
    ? indexes : null;
}

function validateRow(input: unknown, index: number): OpeningStockRow {
  if (!input || typeof input !== "object") throw new OpeningStockImportError(`Row ${index}: invalid holding.`);
  const h = input as Record<string, unknown>;
  const companyName = cell(h.companyName);
  const entityName = cell(h.entityName);
  const accountId = cell(h.accountId) || null;
  const isin = cell(h.isin).toUpperCase() || null;
  const ticker = cell(h.ticker).toUpperCase() || null;
  const quantity = number(h.quantity);
  const price = number(h.marketPrice);
  const value = number(h.currentValue);
  if (!entityName || !companyName || (!isin && !ticker))
    throw new OpeningStockImportError(`Row ${index}: owner, stock name, and ISIN or ticker are required.`);
  if (isin && !/^INE[A-Z0-9]{9}$/.test(isin))
    throw new OpeningStockImportError(`Row ${index}: enter a valid Indian equity ISIN.`);
  if (ticker && !/^[A-Z0-9.&:-]{1,30}$/.test(ticker))
    throw new OpeningStockImportError(`Row ${index}: enter a valid exchange ticker.`);
  if (quantity == null || quantity <= 0 || price == null || value == null || price < 0 || value < 0)
    throw new OpeningStockImportError(`Row ${index}: shares and 1 April price/value must be valid non-negative numbers.`);
  if (Math.abs(quantity * price - value) > Math.max(1, value * 0.01))
    throw new OpeningStockImportError(`Row ${index}: shares × price does not agree with market value.`);
  if (cell(h.currency || "INR").toUpperCase() !== "INR")
    throw new OpeningStockImportError(`Row ${index}: this Direct Equity opening accepts INR positions only.`);
  return {
    companyName, entityName, accountId, currency: "INR", isin, ticker,
    quantity, marketPrice: price, currentValue: value,
    lotSize: null, avgCost: null, allocationPct: null, purchaseValue: null,
    gainValue: null, gainPct: null, irr: null, purchaseDate: null,
    needsReview: false, rawHoldingText: companyName,
    rawRowJson: { openingSource: "Excel positions as of 2026-04-01" },
  };
}

export function validateOpeningStockRows(
  input: unknown,
  entities: Array<{ id: string; name: string }>,
  aliases: Array<{ entityId: string; alias: string }>,
): Array<{ holding: OpeningStockRow; entityId: string }> {
  if (!Array.isArray(input) || !input.length || input.length > 5000)
    throw new OpeningStockImportError("Upload a workbook with 1 to 5,000 stock positions.");
  const names = new Map<string, Set<string>>();
  for (const entity of entities) names.set(key(entity.name), new Set([...(names.get(key(entity.name)) || []), entity.id]));
  const allowed = new Set(entities.map(e => e.id));
  for (const alias of aliases) if (allowed.has(alias.entityId)) {
    const normalized = key(alias.alias);
    names.set(normalized, new Set([...(names.get(normalized) || []), alias.entityId]));
  }
  const seen = new Set<string>();
  return input.map((row, i) => {
    const holding = validateRow(row, i + 1);
    const owners = names.get(key(holding.entityName));
    if (!owners || owners.size !== 1)
      throw new OpeningStockImportError(`Row ${i + 1}: owner "${holding.entityName}" is not a unique workspace entity or approved alias.`);
    const entityId = [...owners][0];
    const identity = holding.isin || `ticker:${holding.ticker}`;
    const duplicateKey = JSON.stringify([entityId, identity, key(holding.accountId)]);
    if (seen.has(duplicateKey))
      throw new OpeningStockImportError(`Row ${i + 1}: duplicate owner, stock and account. Combine shares or identify separate accounts.`);
    seen.add(duplicateKey);
    return { holding, entityId };
  });
}

/** A purpose-specific, fail-closed spreadsheet parser; no trades or purchase dates are fabricated. */
export function parseDirectEquityOpeningWorkbook(buffer: Buffer): OpeningStockRow[] {
  let workbook: XLSX.WorkBook;
  try { workbook = XLSX.read(buffer, { type: "buffer", cellDates: true }); }
  catch { throw new OpeningStockImportError("Choose a readable .xlsx or .xls workbook."); }
  const matches = workbook.SheetNames.flatMap(sheetName => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], { header: 1, defval: null, blankrows: false });
    const index = rows.slice(0, 25).findIndex(row => headerColumns(row));
    return index < 0 ? [] : [{ sheetName, rows, headerIndex: index, cols: headerColumns(rows[index])! }];
  });
  if (matches.length !== 1)
    throw new OpeningStockImportError("Use one worksheet with Owner, Stock, Shares, ISIN or Ticker, and Price or Market Value columns.");
  const { rows, headerIndex, cols } = matches[0];
  if (cols.date < 0)
    throw new OpeningStockImportError("Add an 'As of Date' column stating 01-Apr-2026 for every stock position.");
  const result: OpeningStockRow[] = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const get = (column: keyof typeof columns) => cols[column] < 0 ? null : row[cols[column]];
    if (row.every(value => value == null || cell(value) === "")) continue;
    // Footer/total rows cannot become assets; every other nonblank row must validate.
    if (/^(grand )?total$/i.test(cell(get("name")))) continue;
    if (get("date") != null && cell(get("date")) !== "") {
      const rawDate = get("date");
      const date = rawDate instanceof Date ? rawDate.toISOString().slice(0, 10)
        : typeof rawDate === "number" ? XLSX.SSF.parse_date_code(rawDate)
          : null;
      const iso = typeof date === "string" ? date : date
        ? `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`
        : snapshotDateToIso(cell(rawDate));
      if (iso !== DIRECT_EQUITY_OPENING_DATE)
        throw new OpeningStockImportError(`Row ${i + 1}: statement date must be 1 April 2026.`);
    } else throw new OpeningStockImportError(`Row ${i + 1}: 'As of Date' must state 1 April 2026.`);
    const quantity = number(get("quantity"));
    const price = number(get("price"));
    const value = number(get("value"));
    result.push(validateRow({
      entityName: get("owner"), companyName: get("name"),
      isin: get("isin"), ticker: get("ticker"), accountId: get("account"),
      currency: get("currency") || "INR", quantity,
      marketPrice: price ?? (quantity && value != null ? value / quantity : null),
      currentValue: value ?? (quantity != null && price != null ? quantity * price : null),
    }, i + 1));
  }
  if (!result.length) throw new OpeningStockImportError("No stock positions were found in the workbook.");
  return result;
}

/** Bind a review to the actual parsed workbook rows without storing an uploaded file or an in-process session. */
export function createOpeningReviewReceipt(rows: OpeningStockRow[], tenantId: string, portfolioId: string, secret: string): string {
  if (!secret) throw new Error("Opening import review signing is not configured.");
  const payload = Buffer.from(JSON.stringify({
    tenantId, portfolioId, expiresAt: Date.now() + 60 * 60 * 1000,
    digest: crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyOpeningReviewReceipt(
  receipt: unknown, rows: OpeningStockRow[], tenantId: string, portfolioId: string, secret: string,
): void {
  if (!secret) throw new Error("Opening import review signing is not configured.");
  const invalid = () => { throw new OpeningStockImportError("The opening review has expired or changed. Upload the Excel file again."); };
  if (typeof receipt !== "string" || receipt.length > 2000) return invalid();
  const [payload, signature, extra] = receipt.split(".");
  if (!payload || !signature || extra) return invalid();
  const expected = crypto.createHmac("sha256", secret).update(payload).digest();
  const supplied = Buffer.from(signature, "base64url");
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return invalid();
  let review: { tenantId: string; portfolioId: string; expiresAt: number; digest: string };
  try { review = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); }
  catch { return invalid(); }
  const digest = crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  if (review.tenantId !== tenantId || review.portfolioId !== portfolioId ||
      !Number.isFinite(review.expiresAt) || review.expiresAt < Date.now() || review.digest !== digest) return invalid();
}