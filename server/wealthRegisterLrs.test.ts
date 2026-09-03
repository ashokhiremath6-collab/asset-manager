import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as XLSX from "xlsx";
import { tryParseWealthRegister } from "./wealth-register-parser";

const HEADER = [
  "Name", "IRR %", "Allocation %", "Quantity", "Lot Size", "Average Cost",
  "Market Price", "Valuation Date", "Purchase Value", "Current Value", "Gain Value", "Gain %",
];

function workbook(rows: any[][]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["", "Wealth Register Report"],
    ["", "Family as on 26-Aug-2026"],
    HEADER,
    ...rows,
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Worksheet");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("collapsed LRS exports produce one visibly reviewable summary holding", () => {
  const parsed = tryParseWealthRegister(workbook([
    ["LRS", 21.89, 7.69, "", "", "", "", "", 168245536.4, 274662141.8, 106416605.3, 63.25],
    ["Total", 28.54, 100, "", "", "", "", "", 1, 2, 1, 1],
  ]));
  assert.ok(parsed);
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.groups[0].section, "lrs");
  assert.equal(parsed.groups[0].holdings.length, 1);
  assert.equal(parsed.groups[0].holdings[0].companyName, "LRS Summary");
  assert.equal(parsed.groups[0].holdings[0].currentValue, 274662141.8);
  assert.equal(parsed.groups[0].holdings[0].needsReview, true);
  assert.match(parsed.errors[0], /collapsed/i);
});

test("detailed LRS exports do not also add the collapsed summary", () => {
  const parsed = tryParseWealthRegister(workbook([
    ["LRS", 21.89, 7.69, "", "", "", "", "", 168245536.4, 274662141.8, 106416605.3, 63.25],
    ["Stocks DBS Singapore", 12, 2, "", "", "", "", "", 100, 120, 20, 20],
    ["Apple Inc\n(Ashok Hiremath:123:USD)", 12, 2, 10, 0, 10, 12, "25-Aug-2026", 100, 120, 20, 20],
  ]));
  assert.ok(parsed);
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.groups[0].subcategory, "Stocks DBS Singapore");
  assert.equal(parsed.groups[0].holdings[0].companyName, "Apple Inc");
});

test("the latest real collapsed Wealth Register exposes its LRS total", () => {
  const file = path.resolve(
    "attached_assets/Ashok_Hiremath_Family_Wealth_Register_Report_2026_08_26_05_45_1787766344386.xlsx",
  );
  if (!fs.existsSync(file)) return;
  const parsed = tryParseWealthRegister(fs.readFileSync(file));
  const lrs = parsed?.groups.find((group) => group.section === "lrs");
  assert.ok(lrs);
  assert.ok(Math.abs((lrs.holdings[0].currentValue || 0) - 274662141.78) < 0.01);
});