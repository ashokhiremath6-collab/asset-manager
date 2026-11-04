import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { workbookReviewProfiles } from "@shared/import-workbook-review";
import { mapImportWorkbook } from "./import-workbook-review";

function workbook(rows: any[][], second?: any[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Source");
  if (second) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(second), "Second");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("all editable workbook profiles require explicit columns and preserve actual numeric values including zero", () => {
  for (const [path, profile] of Object.entries(workbookReviewProfiles)) {
    const headers = profile.required.map((_, index) => `Unfamiliar heading ${index}`);
    const values = profile.required.map((field, index) => index === 0 ? "Example investment" : field === "currentValue" ? 0 : 1234.56);
    const buffer = workbook([headers, values]);
    const before = Buffer.from(buffer);
    const challenge = mapImportWorkbook(buffer, path);
    assert.equal(challenge.issues?.length, profile.fields.length + ((profile.fields as readonly string[]).includes("currency") ? 1 : 2));
    assert.equal(challenge.issues?.[0].allowKeep, false);
    const mapping = Object.fromEntries(profile.fields.map(field => [field, "__skip"]));
    profile.required.forEach((field, index) => mapping[field] = String(index));
    mapping.__currency = "INR";
    mapping.__valuationDate = "__today";
    profile.required.filter(field => field !== profile.name && field !== "quantity").forEach(field => mapping[`__scale.${field}`] = "1");
    const result = mapImportWorkbook(buffer, path, mapping) as any;
    assert.equal(result[profile.collection].length, 1);
    assert.equal(result[profile.collection][0][profile.name], "Example investment");
    if ((profile.required as readonly string[]).includes("currentValue")) assert.equal(result[profile.collection][0].currentValue, 0);
    assert.equal(result.sourceReview.automaticVerification, false);
    assert.match(result.sourceReview.sourceHash, /^[a-f0-9]{64}$/);
    assert.deepEqual(buffer, before);
  }
});

test("missing amounts and forged columns cannot become zero-valued holdings", () => {
  const path = "/api/debt-funds/import-excel";
  const profile = workbookReviewProfiles[path];
  const mapping = Object.fromEntries(profile.fields.map(field => [field, "__skip"]));
  Object.assign(mapping, { fundName: "0", investedAmount: "1", currentValue: "2" });
  Object.assign(mapping, { __currency: "INR", __valuationDate: "__today", "__scale.investedAmount": "1", "__scale.currentValue": "1" });
  for (const value of [null, " ", "not an amount"]) {
    assert.throws(() => mapImportWorkbook(workbook([["Heading", "Cost", "Mark"], ["Example", 123, value]]), path, mapping), /Row 2/);
  }
  assert.throws(() => mapImportWorkbook(workbook([["Heading", "Cost", "Mark"], ["Example", 123, 456]]), path,
    { ...mapping, currentValue: "999" }), /Choose a source column/);
  assert.throws(() => mapImportWorkbook(workbook([["Name", "Amount"], ["Example", 123]]), "/api/bank-statements/import"), /protected review/);
});

test("multi-sheet source requires a disclosed worksheet choice before column mapping", () => {
  const path = "/api/debt-funds/import-excel";
  const source = workbook([["Name", "Cost", "Mark"], ["First", 100, 110]], [["Name", "Cost", "Mark"], ["Second", 200, 220]]);
  assert.equal(mapImportWorkbook(source, path).issues?.[0].key, "__sheet");
  assert.equal(mapImportWorkbook(source, path, { __sheet: "1" }).issues?.[0].key, "fundName");
  const mapping = Object.fromEntries(workbookReviewProfiles[path].fields.map(field => [field, "__skip"]));
  Object.assign(mapping, { __sheet: "1", fundName: "0", investedAmount: "1", currentValue: "2" });
  Object.assign(mapping, { __currency: "INR", __valuationDate: "__today", "__scale.investedAmount": "1", "__scale.currentValue": "1" });
  const result = mapImportWorkbook(source, path, mapping) as any;
  assert.equal(result.funds[0].fundName, "Second");
  assert.equal(result.funds[0].currentValue, 220);
  assert.equal(result.sourceReview.sheetName, "Second");
});

test("source amount units are explicitly selected and currency mismatches cannot be silently relabelled", () => {
  const path = "/api/debt-funds/import-excel";
  const source = workbook([["Name", "Cost in lakhs", "Mark in crores"], ["Example", 12, 0.15]]);
  const mapping = Object.fromEntries(workbookReviewProfiles[path].fields.map(field => [field, "__skip"]));
  Object.assign(mapping, { fundName: "0", investedAmount: "1", currentValue: "2", __currency: "INR", __valuationDate: "__today" });
  assert.equal(mapImportWorkbook(source, path, mapping).issues?.length, 2);
  const result = mapImportWorkbook(source, path, { ...mapping, "__scale.investedAmount": "100000", "__scale.currentValue": "10000000" }) as any;
  assert.equal(result.funds[0].investedAmount, 1_200_000);
  assert.equal(result.funds[0].currentValue, 1_500_000);
  assert.throws(() => mapImportWorkbook(workbook([["Name", "Cost USD", "Mark USD"], ["Example", 12, 15]]), path, mapping), /labelled USD/);
});

test("mapping a fund workbook cannot hide non-fund identifiers or fabricate a source valuation date", () => {
  const source = workbook([["Name", "Cost", "Mark", "ISIN", "Date"], ["Valid fund", 100, 110, "INF000A01010", "2026-10-31"],
    ["Non-fund security", 200, 220, "INE000A01010", "2026-10-31"]]);
  const mapping = Object.fromEntries(workbookReviewProfiles["/api/debt-funds/import-excel"].fields.map(field => [field, "__skip"]));
  Object.assign(mapping, { fundName: "0", investedAmount: "1", currentValue: "2", __currency: "INR", __valuationDate: "2026-10-31",
    "__scale.investedAmount": "1", "__scale.currentValue": "1" });
  const result = mapImportWorkbook(source, "/api/debt-funds/import-excel", mapping) as any;
  assert.equal(result.funds.length, 1);
  assert.equal(result.funds[0].fundName, "Valid fund");
  assert.equal(result.asOfDate, "2026-10-31");
  assert.equal(result.sourceReview.excludedRows.length, 1);
  assert.throws(() => mapImportWorkbook(source, "/api/debt-funds/import-excel", { ...mapping, __valuationDate: "1990-01-01" }), /valuation date/);
});
