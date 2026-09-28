import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import * as XLSX from "xlsx";

export const APRIL_OPENING_DATE = "2026-04-01";
export const APRIL_SOURCE_DATE = "2026-04-06";
export const APRIL_CLASSES = ["Cash", "Equity", "Fixed Income", "Alternatives", "Real Estate", "LRS", "Short term funds"] as const;

export type AprilOpeningBasis = {
  effectiveDate: string;
  sourceDate: string;
  source: string;
  currency: "INR";
  estimated: true;
  classes: Array<{ name: string; amount: number }>;
  total: number;
  lrsDetail: Array<{ name: string; amount: number }>;
  fileHash: string;
  fileName?: string;
};

function amount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.round(value * 100) / 100 !== value) {
    throw new Error("Opening workbook contains an invalid INR amount.");
  }
  return value;
}
const cents = (value: number) => Math.round(value * 100);

export function parseAprilOpeningWorkbook(buffer: Buffer): AprilOpeningBasis {
  let workbook: XLSX.WorkBook;
  try { workbook = XLSX.read(buffer, { type: "buffer", sheetRows: 100 }); }
  catch { throw new Error("Select the approved April opening .xlsx workbook."); }
  const basisSheet = workbook.Sheets["Opening basis"];
  const detailSheet = workbook.Sheets["LRS detail (not additive)"];
  if (!basisSheet || !detailSheet) throw new Error("Opening basis and non-additive LRS detail sheets are required.");
  const basis = XLSX.utils.sheet_to_json<unknown[]>(basisSheet, { header: 1, defval: null });
  const detail = XLSX.utils.sheet_to_json<unknown[]>(detailSheet, { header: 1, defval: null });
  const cell = (rows: unknown[][], row: number, col: number) => rows[row - 1]?.[col];
  if (cell(basis, 2, 0) !== "Working opening date" || cell(basis, 2, 1) !== "01-Apr-2026" ||
      cell(basis, 3, 0) !== "Actual source valuation date" || cell(basis, 3, 1) !== "06-Apr-2026" ||
      cell(basis, 4, 0) !== "Source" || cell(basis, 4, 1) !== "Wealth Register Report as on 06-Apr-2026" ||
      cell(basis, 8, 0) !== "Top-level source asset class" ||
      cell(detail, 2, 1) !== "06-Apr-2026") {
    throw new Error("Workbook dates or source do not match the approved April opening basis.");
  }
  const classes = APRIL_CLASSES.map((name, i) => {
    if (cell(basis, i + 9, 0) !== name) throw new Error("Opening workbook class list is incomplete or reordered.");
    return { name, amount: amount(cell(basis, i + 9, 1)) };
  });
  if (cell(basis, 16, 0) !== "Total working opening" || cell(basis, 18, 0) !== "Source reported total" ||
      cell(basis, 19, 0) !== "Reconciliation difference") throw new Error("Opening workbook reconciliation rows are missing.");
  const total = amount(cell(basis, 16, 1));
  if (classes.reduce((sum, item) => sum + cents(item.amount), 0) !== cents(total) ||
      cents(amount(cell(basis, 18, 1))) !== cents(total) ||
      cents(amount(cell(basis, 19, 1))) !== 0) throw new Error("Opening class values do not reconcile to the source total.");
  const lrsNames = ["Bank Cash", "Bonds and Debentures", "Equity Mutual Funds", "Bank Cash - Investments DBS", "Stocks DBS Singapore"];
  const lrsDetail = lrsNames.map((name, i) => {
    if (cell(detail, i + 5, 0) !== name) throw new Error("LRS detail is incomplete or reordered.");
    return { name, amount: amount(cell(detail, i + 5, 1)) };
  });
  if (cell(detail, 10, 0) !== "LRS detail total" ||
      cell(detail, 11, 0) !== "Top-level LRS value" ||
      cell(detail, 12, 0) !== "Difference" ||
      lrsDetail.reduce((sum, item) => sum + cents(item.amount), 0) !== cents(classes[5].amount) ||
      cents(amount(cell(detail, 10, 1))) !== cents(classes[5].amount) ||
      cents(amount(cell(detail, 11, 1))) !== cents(classes[5].amount) ||
      cents(amount(cell(detail, 12, 1))) !== 0) throw new Error("LRS detail does not reconcile to the top-level LRS row.");
  return {
    effectiveDate: APRIL_OPENING_DATE, sourceDate: APRIL_SOURCE_DATE,
    source: "Wealth Register Report as on 06-Apr-2026", currency: "INR", estimated: true,
    classes, total, lrsDetail, fileHash: createHash("sha256").update(buffer).digest("hex"),
  };
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function issueAprilOpeningReceipt(basis: AprilOpeningBasis, tenantId: string, userId: string, secret: string) {
  const payload = Buffer.from(JSON.stringify({ basis, tenantId, userId, expires: Date.now() + 15 * 60_000 })).toString("base64url");
  return `${payload}.${signature(payload, secret)}`;
}

export function verifyAprilOpeningReceipt(receipt: unknown, tenantId: string, userId: string, secret: string): AprilOpeningBasis {
  if (typeof receipt !== "string" || receipt.length > 12000 || !/^[\w-]+\.[\w-]+$/.test(receipt)) {
    throw new Error("Review the workbook again before confirming.");
  }
  const [payload, mac] = receipt.split(".");
  const expected = signature(payload, secret);
  if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) {
    throw new Error("Review the workbook again before confirming.");
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (data.tenantId !== tenantId || data.userId !== userId || !Number.isFinite(data.expires) || data.expires < Date.now()) {
    throw new Error("Review the workbook again before confirming.");
  }
  return data.basis as AprilOpeningBasis;
}