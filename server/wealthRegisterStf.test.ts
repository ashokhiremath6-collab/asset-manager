import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import * as fs from "fs";
import * as path from "path";
import { parseWealthRegisterEquityBucket } from "./wealth-register-parser";

const HEADER = [
  "Name", "IRR %", "Allocation %", "Quantity", "Lot Size", "Average Cost",
  "Market Price", "Valuation Date", "Purchase Value", "Current Value", "Gain Value", "Gain %",
];

function makeWorkbookBuffer(rows: any[][]): Buffer {
  const all = [
    ["Family Office"],
    ["Wealth Register Report as on 01-Jul-2026 (INR)"],
    HEADER,
    ...rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(all);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Worksheet");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("collapsed export: STF falls back to a single group summary row", () => {
  const buf = makeWorkbookBuffer([
    ["Equity", "", "", "", "", "", "", "", "", "", "", ""],
    ["Short term funds", 6.13, 6.7, "", "", "", "", "", 241935257.22, 243526766.88, 1591509.66, 0.66],
    ["Total", 28.6, 100, "", "", "", "", "", 1, 2, 1, 1],
  ]);
  const res = parseWealthRegisterEquityBucket(buf, "STF");
  assert.ok(res);
  assert.equal(res!.holdings.length, 1);
  assert.equal(res!.holdings[0].isSummary, true);
  assert.equal(res!.holdings[0].name, "Short Term Funds");
  assert.equal(res!.holdings[0].currentValue, 243526766.88);
});

test("expanded export: STF imports each fund row, no summary fallback", () => {
  const buf = makeWorkbookBuffer([
    ["Short term funds", 6.13, 6.7, "", "", "", "", "", 241935257.22, 243526766.88, 1591509.66, 0.66],
    ["ICICI Liquid Fund\n(Ashok Hiremath:123:INR)", 6.5, 3.1, 100000, 0, 350.5, 372.1, "30-Jun-2026", 35050000, 37210000, 2160000, 6.16],
    ["HDFC Overnight Fund\n(Chitra Hiremath:456:INR)", 5.9, 3.6, 50000, 0, 3400, 3520, "30-Jun-2026", 170000000, 176000000, 6000000, 3.53],
    ["Total", 28.6, 100, "", "", "", "", "", 1, 2, 1, 1],
  ]);
  const res = parseWealthRegisterEquityBucket(buf, "STF");
  assert.ok(res);
  assert.equal(res!.holdings.length, 2);
  assert.ok(res!.holdings.every((h) => !h.isSummary));
  assert.equal(res!.holdings[0].name, "ICICI Liquid Fund");
  assert.equal(res!.holdings[0].entityName, "Ashok Hiremath");
  assert.equal(res!.holdings[0].irrPct, 6.5);
  assert.equal(res!.holdings[1].name, "HDFC Overnight Fund");
  assert.equal(res!.holdings[1].currentValue, 176000000);
});

test("expanded export with interior subgroup headers keeps capturing all funds", () => {
  const buf = makeWorkbookBuffer([
    ["Short term funds", 6.13, 6.7, "", "", "", "", "", 241935257.22, 243526766.88, 1591509.66, 0.66],
    ["Liquid Funds", 6.4, 3.1, "", "", "", "", "", 35050000, 37210000, 2160000, 6.16],
    ["ICICI Liquid Fund\n(Ashok Hiremath:123:INR)", 6.5, 3.1, 100000, 0, 350.5, 372.1, "30-Jun-2026", 35050000, 37210000, 2160000, 6.16],
    ["Overnight Funds", 5.9, 3.6, "", "", "", "", "", 170000000, 176000000, 6000000, 3.53],
    ["HDFC Overnight Fund\n(Chitra Hiremath:456:INR)", 5.9, 3.6, 50000, 0, 3400, 3520, "30-Jun-2026", 170000000, 176000000, 6000000, 3.53],
    ["Total", 28.6, 100, "", "", "", "", "", 1, 2, 1, 1],
    ["LRS", 25.22, 7.31, "", "", "", "", "", 1, 2, 1, 1],
    ["Apple Inc\n(Ashok Hiremath:789:USD)", 12, 1, 100, 0, 150, 200, "30-Jun-2026", 15000, 20000, 5000, 33.3],
  ]);
  const res = parseWealthRegisterEquityBucket(buf, "STF");
  assert.ok(res);
  // Both funds captured despite subgroup headers; LRS section ends capture.
  assert.equal(res!.holdings.length, 2);
  assert.deepEqual(res!.holdings.map((h) => h.name), ["ICICI Liquid Fund", "HDFC Overnight Fund"]);
  assert.ok(res!.holdings.every((h) => !h.isSummary));
});

test("interior subgroup headers do NOT leak into non-top-level buckets (IIFL)", () => {
  const buf = makeWorkbookBuffer([
    ["Equity", "", "", "", "", "", "", "", "", "", "", ""],
    ["IIFL Investments", 10, 5, "", "", "", "", "", 100, 200, 100, 100],
    ["Reliance\n(Ashok Hiremath:123:INR)", 11, 2, 10, 0, 2000, 2500, "30-Jun-2026", 20000, 25000, 5000, 25],
    ["Promoter Investment", 9, 4, "", "", "", "", "", 100, 200, 100, 100],
    ["Astec\n(Ashok Hiremath:123:INR)", 8, 2, 10, 0, 1000, 1200, "30-Jun-2026", 10000, 12000, 2000, 20],
  ]);
  const res = parseWealthRegisterEquityBucket(buf, "IIFL");
  assert.ok(res);
  assert.equal(res!.holdings.length, 1);
  assert.equal(res!.holdings[0].name, "Reliance");
});

test("real collapsed report imports the STF group-total row", () => {
  const file = path.resolve(
    "attached_assets/Ashok_Hiremath_Family_Wealth_Register_Report_2026_07_01_01_12_1782911558845.xlsx",
  );
  if (!fs.existsSync(file)) return; // fixture optional
  const res = parseWealthRegisterEquityBucket(fs.readFileSync(file), "STF");
  assert.ok(res);
  assert.equal(res!.holdings.length, 1);
  assert.equal(res!.holdings[0].isSummary, true);
  assert.equal(res!.holdings[0].currentValue, 243526766.88);
});
