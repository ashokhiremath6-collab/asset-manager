// Reproduce the user-approved April opening estimate from the dated source report.
// Never modify the source's actual valuation date or add nested subtotals twice.
const fs = require("node:fs");
const path = require("node:path");
const XLSX = require("xlsx");

const source = path.resolve(
  "attached_assets/Ashok_Hiremath_Family_Wealth_Register_Report_2026_04_07_06_09_1775542536531.xlsx",
);
const destination = path.resolve("exports/April_2026_Opening_Balance.xlsx");
const input = XLSX.readFile(source, { cellDates: false });
if (input.SheetNames.length !== 1) throw new Error("Expected one source worksheet");
const sheet = input.Sheets[input.SheetNames[0]];
if (!String(sheet.F2?.v).includes("as on 06-Apr-2026") ||
    !String(sheet["G4"]?.v).includes("06-Apr-2026") ||
    !String(sheet["J4"]?.v).includes("06-Apr-2026")) {
  throw new Error("Source report is not valued as of 06-Apr-2026");
}

const paise = (row, label) => {
  if (String(sheet[`A${row}`]?.v).trim() !== label) {
    throw new Error(`Expected ${label} on row ${row}`);
  }
  const number = sheet[`J${row}`]?.v;
  if (typeof number !== "number" || !Number.isFinite(number))
    throw new Error(`Missing numeric valuation for ${label}`);
  return Math.round(number * 100);
};
const opening = [
  ["Cash", paise(6, "Cash")],
  ["Equity", paise(7, "Equity")],
  ["Fixed Income", paise(8, "Fixed Income")],
  ["Alternatives", paise(9, "Alternatives")],
  ["Real Estate", paise(10, "Real Estate")],
  ["LRS", paise(11, "LRS")],
  ["Short term funds", paise(54, "Short term funds")],
];
const lrsDetail = [
  ["Bank Cash", paise(12, "Bank Cash")],
  ["Bonds and Debentures", paise(24, "Bonds and Debentures")],
  ["Equity Mutual Funds", paise(30, "Equity Mutual Funds")],
  ["Bank Cash - Investments DBS", paise(33, "Bank Cash - Investments DBS")],
  ["Stocks DBS Singapore", paise(37, "Stocks DBS Singapore")],
];
const total = paise(55, "Total");
if (opening.reduce((sum, [, value]) => sum + value, 0) !== total ||
    lrsDetail.reduce((sum, [, value]) => sum + value, 0) !== opening[5][1]) {
  throw new Error("Source class totals do not reconcile to the reported total");
}

const currency = '"₹" #,##0.00;[Red]("₹" #,##0.00)';
const money = (value) => ({ t: "n", v: value / 100, z: currency });
const wb = XLSX.utils.book_new();
const rows = [
  ["APRIL 2026 OPENING BASIS"],
  ["Working opening date", "01-Apr-2026"],
  ["Actual source valuation date", "06-Apr-2026"],
  ["Source", "Wealth Register Report as on 06-Apr-2026"],
  ["Method", "User-approved carry-back: treat the 06-Apr reported value as the 01-Apr opening estimate."],
  ["Important", "This is not a measured 31-Mar closing value. No 01–06 Apr movements or price changes were reversed."],
  [],
  ["Top-level source asset class", "Working opening amount (INR)", "Basis"],
  ...opening.map(([name, value]) => [name, money(value), "06-Apr-2026 reported INR value carried back"]),
  ["Total working opening", "", "Top-level rows only; LRS detail is included in LRS"],
  [],
  ["Source reported total", money(total)],
  ["Reconciliation difference", ""],
  [],
  ["Scope", "Reported assets by source class. This does not independently establish all liabilities or the app's finer asset-class splits."],
  ["For later bridges", "Compare only to a compatible, complete closing valuation; do not count LRS subcategories twice."],
];
const summary = XLSX.utils.aoa_to_sheet(rows);
summary.B16 = { t: "n", f: "SUM(B9:B15)", v: total / 100, z: currency };
summary.B19 = { t: "n", f: "B16-B18", v: 0, z: currency };
summary["!cols"] = [{ wch: 32 }, { wch: 42 }, { wch: 65 }];
summary["!freeze"] = { xSplit: 0, ySplit: 8 };
XLSX.utils.book_append_sheet(wb, summary, "Opening basis");

const detail = XLSX.utils.aoa_to_sheet([
  ["LRS COMPONENTS — ALREADY INCLUDED IN THE LRS TOP-LEVEL ROW"],
  ["Source valuation date", "06-Apr-2026"],
  [],
  ["Source category", "Amount (INR)"],
  ...lrsDetail.map(([name, value]) => [name, money(value)]),
  ["LRS detail total", ""],
  ["Top-level LRS value", money(opening[5][1])],
  ["Difference", ""],
]);
detail.B10 = { t: "n", f: "SUM(B5:B9)", v: opening[5][1] / 100, z: currency };
detail.B12 = { t: "n", f: "B10-B11", v: 0, z: currency };
detail["!cols"] = [{ wch: 40 }, { wch: 26 }];
XLSX.utils.book_append_sheet(wb, detail, "LRS detail (not additive)");

fs.mkdirSync(path.dirname(destination), { recursive: true });
XLSX.writeFile(wb, destination);
console.log(`Created ${path.relative(process.cwd(), destination)}; reconciled total INR ${(total / 100).toFixed(2)}`);