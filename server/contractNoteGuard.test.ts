import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  isLikelyNonHoldingText,
  looksLikeContractNoteSpreadsheet,
  tryParseWealthRegister,
} from "./wealth-register-parser";
import { findIneligibleContractNoteTrades } from "./contract-note-import-policy";

function workbookBuffer(rows: unknown[][]): Buffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

test("semantic contract-note markers block a spreadsheet from snapshot import", () => {
  const buffer = workbookBuffer([
    ["Broker transaction export"],
    ["Trade Date", "Order Number", "Trade Number", "Buy / Sell", "Security", "Quantity", "Net Amount"],
    ["2026-08-10", "O-100", "T-200", "BUY", "HDFC BANK", 10, 19850],
    ["Brokerage", 12.5],
  ]);
  assert.equal(looksLikeContractNoteSpreadsheet(buffer), true);
});

test("ordinary holdings spreadsheet is not classified as a contract note", () => {
  const buffer = workbookBuffer([
    ["Company", "Quantity", "Average Cost", "Current Value"],
    ["HDFC Bank Ltd", 10, 1800, 19850],
    ["Infosys Ltd", 15, 1400, 22500],
  ]);
  assert.equal(looksLikeContractNoteSpreadsheet(buffer), false);
});

test("legal disclaimer text is never a plausible holding name", () => {
  assert.equal(
    isLikelyNonHoldingText("SEBI Registration No. INZ000000000. Subject to the jurisdiction of the stock exchange."),
    true,
  );
  assert.equal(isLikelyNonHoldingText("HDFC Bank Limited"), false);
});

test("wealth-register parser drops numeric-looking contract-note footer rows", () => {
  const buffer = workbookBuffer([
    ["Wealth Register Report"],
    ["Wealth Register Report as on 10-Aug-2026"],
    ["Holding", "IRR %", "Allocation %", "Quantity", "Lot", "Average Cost", "Market Price", "Valuation Date", "Purchase Value", "Current Value", "Gain", "Gain %"],
    ["Equity"],
    ["Direct Stocks"],
    ["HDFC Bank Ltd\n(Ravi:ACC1:INR)", 10, 0.5, 10, 1, 1800, 1985, "10-Aug-2026", 18000, 19850, 1850, 10.27],
    ["SEBI Registration No. INZ000000000. Terms & Conditions apply.", 0, 0, 99, 0, 1, 1, "", 99, 99, 0, 0],
  ]);
  const parsed = tryParseWealthRegister(buffer);
  assert.ok(parsed);
  assert.equal(parsed.groups.flatMap((group) => group.holdings).length, 1);
  assert.equal(parsed.groups[0].holdings[0].companyName, "HDFC Bank Ltd");
});

test("server import policy rejects an explicitly reviewed F&O row", () => {
  const ineligible = findIneligibleContractNoteTrades([{
    name: "NIFTY 27-AUG-2026 25000 CE",
    symbol: "NIFTY26AUG25000CE",
    exchange: "NFO",
    series: "OPTIDX",
    action: "BUY",
    quantity: 75,
    price: 120,
    netAmount: 9000,
    needsReview: false,
    rowId: "a".repeat(64),
    sourceRowOrdinal: 9,
  }]);
  assert.equal(ineligible.length, 1);
  assert.match(ineligible[0].reason, /not a cash-equity/i);
});

test("cash-equity companies with 'Future' in their name are not rejected", () => {
  const ineligible = findIneligibleContractNoteTrades([{
    name: "Future Consumer Ltd",
    symbol: "FCONSUMER",
    exchange: "NSE",
    series: "EQ",
    isin: "INE220J01025",
    action: "BUY",
    quantity: 10,
    price: 1,
    netAmount: 10,
  }]);
  assert.equal(ineligible.length, 0);
});