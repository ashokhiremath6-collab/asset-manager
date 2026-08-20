// Deterministic post-parse validation tests. Every source fill must remain a
// separate row so broker IDs, charges, and verbatim source evidence stay
// independently auditable and deduplicatable.
//
// Run with: npx tsx --test server/contractNoteNormalize.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkPdfPages, normalizeParsedTrades } from "./contract-note-parser";

test("large PDF text is split into bounded chunks", () => {
  const pages = Array.from(
    { length: 8 },
    (_, index) => `PAGE ${index + 1}\n${"BUY RELIANCE 10 1000\n".repeat(500)}`,
  );
  const chunks = chunkPdfPages(pages);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 16_000));
});

test("same-stock fills remain separate with their own broker IDs and source rows", () => {
  const { trades, warnings } = normalizeParsedTrades([
    {
      name: "Reliance Industries Ltd", symbol: "RELIANCE", isin: "INE002A01018",
      action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5,
      tradeId: "T1", orderId: "O1", charges: 712.5, rawSourceText: "ROW 1",
    },
    {
      name: "Reliance Industries Ltd", symbol: "RELIANCE", isin: "INE002A01018",
      action: "BUY", quantity: 150, price: 2852, netAmount: 428869.5,
      tradeId: "T2", orderId: "O2", charges: 1069.5, rawSourceText: "ROW 2",
    },
  ]);
  assert.equal(trades.length, 2);
  assert.deepEqual(trades.map((trade) => trade.tradeId), ["T1", "T2"]);
  assert.deepEqual(trades.map((trade) => trade.rawSourceText), ["ROW 1", "ROW 2"]);
  assert.equal(warnings.some((warning) => /Combined/i.test(warning)), false);
});

test("BUY and SELL of the same stock stay separate rows", () => {
  const { trades } = normalizeParsedTrades([
    { name: "ITC Ltd", symbol: "ITC", action: "BUY", quantity: 100, price: 440, netAmount: 44100 },
    { name: "ITC Ltd", symbol: "ITC", action: "SELL", quantity: 50, price: 446, netAmount: 22250 },
  ]);
  assert.equal(trades.length, 2);
  assert.deepEqual(trades.map((t) => t.action).sort(), ["BUY", "SELL"]);
});

test("identifier-less fills are not merged by similar names", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Tata Motors Ltd", symbol: null, action: "BUY", quantity: 100, price: 975, netAmount: 97700 },
    { name: "TATA MOTORS LIMITED", symbol: null, action: "BUY", quantity: 100, price: 976, netAmount: 97800 },
  ]);
  assert.equal(trades.length, 2);
  assert.ok(trades.every((trade) => trade.needsReview));
});

test("mixed identifier quality never bridges fills", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5 },
    { name: "Reliance Industries Limited", symbol: null, action: "BUY", quantity: 150, price: 2852, netAmount: 428869.5 },
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 50, price: 2855, netAmount: 143106.9 },
  ]);
  assert.equal(trades.length, 3);
});

test("same symbol with different names still preserves both source fills", () => {
  const { trades } = normalizeParsedTrades([
    { name: "HDFC Bank Ltd", symbol: "HDFCBANK", action: "SELL", quantity: 80, price: 1640, netAmount: 130872 },
    { name: "H D F C BANK", symbol: "HDFCBANK", action: "SELL", quantity: 120, price: 1642.5, netAmount: 196607.25 },
  ]);
  assert.equal(trades.length, 2);
});

test("a bridge-like row never unions otherwise distinct fills", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Mahindra & Mahindra Ltd", symbol: null, action: "BUY", quantity: 100, price: 2900, netAmount: 290500 },
    { name: "M&M", symbol: "M&M", action: "BUY", quantity: 50, price: 2910, netAmount: 145750 },
    { name: "Mahindra & Mahindra Limited", symbol: "M&M", action: "BUY", quantity: 25, price: 2920, netAmount: 73100 },
  ]);
  assert.equal(trades.length, 3);
});

test("invalid rows are skipped and missing netAmount falls back to qty × price", () => {
  const { trades, warnings } = normalizeParsedTrades([
    { name: "", action: "BUY", quantity: 10, price: 100, netAmount: 1000 },
    { name: "Bad Qty Ltd", action: "BUY", quantity: 0, price: 100, netAmount: 100 },
    { name: "No Net Ltd", action: "BUY", quantity: 10, price: 100 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].name, "No Net Ltd");
  assert.equal(trades[0].netAmount, 1000);
  assert.ok(warnings.some((w) => /missing quantity or price/.test(w)));
  assert.ok(warnings.some((w) => /No net amount/.test(w)));
});

test("same ISIN on multiple fills preserves each fill", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", isin: "INE002A01018", action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5 },
    { name: "RELIANCE IND", symbol: null, isin: "INE002A01018", action: "BUY", quantity: 50, price: 2855, netAmount: 143106.9 },
  ]);
  assert.equal(trades.length, 2);
  assert.ok(trades.every((trade) => trade.isin === "INE002A01018"));
});

test("ISIN alone validates identity but does not merge fills", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Infosys", symbol: null, isin: "INE009A01021", action: "BUY", quantity: 10, price: 1500, netAmount: 15010 },
    { name: "Infosys Ltd", symbol: null, isin: "INE009A01021", action: "BUY", quantity: 5, price: 1510, netAmount: 7560 },
  ]);
  assert.equal(trades.length, 2);
});

// ---------------------------------------------------------------------------
// New tests: conflicting ISIN must NOT merge by name/symbol
// ---------------------------------------------------------------------------

test("conflicting ISINs remain separate without parser-side grouping", () => {
  const { trades } = normalizeParsedTrades([
    { name: "ABC Company Ltd", symbol: "ABCCO", isin: "INE001A01011", action: "BUY", quantity: 100, price: 100, netAmount: 10100 },
    { name: "ABC Company Ltd", symbol: "ABCCO", isin: "INE002A01018", action: "BUY", quantity: 50, price: 110, netAmount: 5550 },
  ]);
  assert.equal(trades.length, 2);
});

test("conflicting ISINs: rows with same symbol but different ISINs remain separate", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Alpha Corp", symbol: "ALPHA", isin: "INE100A01010", action: "SELL", quantity: 100, price: 200, netAmount: 19900 },
    { name: "Alpha Corp Limited", symbol: "ALPHA", isin: "INE200B01020", action: "SELL", quantity: 50, price: 205, netAmount: 10200 },
  ]);
  assert.equal(trades.length, 2, "different ISINs via same symbol must NOT merge");
});

// ---------------------------------------------------------------------------
// New tests: disclaimer/legal row filtering
// ---------------------------------------------------------------------------

test("disclaimer rows are skipped even if they have numeric-looking fields", () => {
  const { trades, warnings } = normalizeParsedTrades([
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5 },
    // Looks like a trade row structurally but rawSourceText contains disclaimer text
    { name: "This is not a tax invoice under GST rules", rawSourceText: "This is not a tax invoice", action: "BUY", quantity: 1, price: 100, netAmount: 100 },
    { name: "Terms and Conditions apply", rawSourceText: "Terms and conditions: subject to NSE rules", action: "SELL", quantity: 5, price: 50, netAmount: 250 },
  ]);
  // Only the real trade should survive
  assert.equal(trades.length, 1, "disclaimer rows must be skipped");
  assert.equal(trades[0].symbol, "RELIANCE");
  assert.ok(warnings.some((w) => /disclaimer|legal/i.test(w)), "must warn about skipped disclaimer rows");
});

test("rows with 'SEBI registration' in name are treated as disclaimer", () => {
  const { trades } = normalizeParsedTrades([
    { name: "SEBI registration no: INZ000031633", action: "BUY", quantity: 1, price: 1, netAmount: 1 },
    { name: "ITC Ltd", symbol: "ITC", action: "BUY", quantity: 100, price: 450, netAmount: 45100 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].symbol, "ITC");
});

// ---------------------------------------------------------------------------
// New tests: review defaults
// ---------------------------------------------------------------------------

test("missing netAmount sets needsReview=true and adds reviewReasons", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Test Co", symbol: "TEST", action: "BUY", quantity: 10, price: 100 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].needsReview, true);
  assert.ok(Array.isArray(trades[0].reviewReasons));
  assert.ok(trades[0].reviewReasons!.some((r) => /netAmount|qty.price/i.test(r)));
});

test("low confidence row sets needsReview=true", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Uncertain Co Ltd", symbol: "UCO", action: "BUY", quantity: 5, price: 200, netAmount: 1010, confidence: 0.3 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].needsReview, true);
  assert.ok(trades[0].reviewReasons!.some((r) => /confidence/i.test(r)));
});

test("row with no ISIN and no symbol sets needsReview=true", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Mystery Security Ltd", symbol: null, isin: null, action: "BUY", quantity: 10, price: 500, netAmount: 5050 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].needsReview, true);
  assert.ok(trades[0].reviewReasons!.some((r) => /identifier/i.test(r)));
});

test("valid ISIN is preserved; invalid ISIN format is cleared and sets needsReview", () => {
  const { trades, warnings } = normalizeParsedTrades([
    { name: "Valid Co", symbol: "VALID", isin: "INE002A01018", action: "BUY", quantity: 10, price: 100, netAmount: 1010, rawSourceText: "VALID ROW" },
    { name: "Invalid ISIN Co", symbol: "INVAL", isin: "IN12345", action: "BUY", quantity: 5, price: 50, netAmount: 255, rawSourceText: "INVALID ROW" },
    { name: "Wrong Country Co", symbol: "WRONG", isin: "US0378331005", action: "BUY", quantity: 5, price: 50, netAmount: 255, rawSourceText: "WRONG ROW" },
  ]);
  const valid = trades.find((t) => t.symbol === "VALID")!;
  assert.equal(valid.isin, "INE002A01018", "valid ISIN is preserved");
  assert.ok(!valid.needsReview, "valid trade should not needsReview");

  const invalid = trades.find((t) => t.symbol === "INVAL")!;
  assert.equal(invalid.isin, null, "invalid ISIN cleared");
  assert.equal(invalid.needsReview, true);

  const wrong = trades.find((t) => t.symbol === "WRONG")!;
  assert.equal(wrong.isin, null, "non-IN ISIN cleared");
  assert.equal(wrong.needsReview, true);

  assert.ok(warnings.some((w) => /Invalid ISIN/i.test(w)));
});

test("known non-equity series is dropped rather than review-overridable", () => {
  const { trades, warnings } = normalizeParsedTrades([
    { name: "Futures Co", symbol: "FUTCO", isin: "INE999X01099", series: "FO", action: "BUY", quantity: 10, price: 100, netAmount: 1010, needsReview: false },
  ]);
  assert.equal(trades.length, 0);
  assert.ok(warnings.some((warning) => /ineligible non-cash-equity/i.test(warning)));
});

test("high-quality rows with ISIN, symbol, valid netAmount have no needsReview", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Infosys Ltd",
      symbol: "INFY",
      isin: "INE009A01021",
      exchange: "NSE",
      series: "EQ",
      action: "BUY",
      quantity: 20,
      price: 1500,
      netAmount: 30200,
      confidence: 0.95,
      rawSourceText: "INFY\tBUY\t20\t1500\t30200",
    },
  ]);
  assert.equal(trades.length, 1);
  assert.ok(!trades[0].needsReview, "clean row must not be flagged for review");
  assert.ok(!trades[0].reviewReasons || trades[0].reviewReasons.length === 0);
});
