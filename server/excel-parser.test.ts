import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { parseExcelBuffer } from "./excel-parser";

test("Excel import tolerates numeric and blank cells in a detected header row", () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Scheme Name", 2026, null, "Units", "NAV", "Current Value"],
    ["Example Equity Fund", null, null, 100, 25, 2500],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Holdings");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

  const result = parseExcelBuffer(buffer);

  assert.equal(result.holdings.length, 1);
  assert.equal(result.holdings[0].companyName, "Example Equity Fund");
  assert.equal(result.holdings[0].currentValue, 2500);
});