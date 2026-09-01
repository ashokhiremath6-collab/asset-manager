// Deterministic post-parse validation tests. Every source fill must remain a
// separate row so broker IDs, charges, and verbatim source evidence stay
// independently auditable and deduplicatable.
//
// Run with: npx tsx --test server/contractNoteNormalize.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chunkPdfPages,
  extractKotakDetailedTrades,
  extractKotakEquitySummary,
  mergeParsedChunks,
  normalizeParsedTrades,
  reconcileTradesWithEquitySummary,
} from "./contract-note-parser";

test("Kotak detail rows are extracted one physical fill at a time", () => {
  const text = [
    "KOTAK SECURITIES LTD.",
    "NSE 1200000067925964 15:29:15408034651 15:29:15 KOTAKMAMC - KOTAKLIQ B 2,580 1,119.8700 0.0112 1,119.8812 28,89,293.50",
    "NSE 1300000067808020 15:06:49607695726 15:06:49 TRIVENI ENGINEERING S 24 294.1500 0.2941 293.8559 -7,052.54",
    "NSE 1300000067808020 15:06:49607695727 15:06:49 TRIVENI ENGINEERING S 17 294.1500 0.2941 293.8559 -4,995.55",
  ].join("\n");
  const rows = extractKotakDetailedTrades(text, {
    equitySummary: [
      { name: "KOTAKMAMC - KO", symbol: "KOTAKMAMC", isin: "INF174KA1LV5" },
      { name: "TRIVENI ENGINEE", symbol: "TRIVENI", isin: "INE256C01024" },
    ],
  });

  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((row) => row.quantity), [2580, 24, 17]);
  assert.deepEqual(rows.map((row) => row.tradeId), ["408034651", "607695726", "607695727"]);
  assert.equal(rows[0].isin, "INF174KA1LV5");
  assert.equal(rows[1].isin, "INE256C01024");
  assert.equal(rows[1].netAmount, 7052.54);
});

test("Kotak Equity Segment Summary is read from printed rows, not duplicate model variants", () => {
  const text = [
    "KOTAK SECURITIES LTD.",
    "Equity Segment Summary",
    "Security Description BUY SELL",
    "KOTAKMAMC - KO 2,580 1,119.8700 0.0112 1,119.8812 28,89,293.50 2,580 28,89,293.50",
    "TRIVENI ENGINEE 10,000 294.0305 0.2940 293.7365 29,37,364.61 -10,000 -29,37,364.61",
    "Exch Order",
    "NSE 1200000067925964 15:29:15408034651 15:29:15 KOTAKMAMC - KOTAKLIQ B 2,580 1,119.8700 0.0112 1,119.8812 28,89,293.50",
    "NSE 1300000067808020 15:06:49607695726 15:06:49 TRIVENI ENGINEERING S 4,000 294.1500 0.2941 293.8559 -11,75,423.60",
    "NSE 1300000067808020 15:06:49607695727 15:06:49 TRIVENI ENGINEERING S 6,000 294.1500 0.2941 293.8559 -17,63,135.40",
    "INF174KA1LV5",
    "INE256C01024",
  ].join("\n");
  const summary = extractKotakEquitySummary(text);

  assert.equal(summary.length, 2);
  assert.deepEqual(
    summary.map((row) => [row.buyQuantity, row.sellQuantity, row.isin]),
    [
      [2580, 0, "INF174KA1LV5"],
      [0, 10000, "INE256C01024"],
    ],
  );
  const detail = normalizeParsedTrades(extractKotakDetailedTrades(text, { equitySummary: summary }));
  const reconciled = reconcileTradesWithEquitySummary(detail.trades, summary);
  assert.equal(reconciled.trades.length, 3);
  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.verifiedTradeCount, 3);
  assert.ok(reconciled.trades.every((trade) => trade.needsReview !== true));
});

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

test("rows missing quantity are skipped, while unnamed fills and missing net amounts remain reviewable", () => {
  const { trades, warnings } = normalizeParsedTrades([
    { name: "", action: "BUY", quantity: 10, price: 100, netAmount: 1000 },
    { name: "Bad Qty Ltd", action: "BUY", quantity: 0, price: 100, netAmount: 100 },
    { name: "No Net Ltd", action: "BUY", quantity: 10, price: 100 },
  ]);
  assert.equal(trades.length, 2);
  const noNet = trades.find((trade) => trade.name === "No Net Ltd")!;
  assert.equal(noNet.netAmount, 1000);
  assert.ok(trades.some((trade) => trade.name === "Unidentified cash-equity trade"));
  assert.ok(warnings.some((w) => /missing quantity or price/.test(w)));
  assert.ok(warnings.some((w) => /had no readable net amount/.test(w)));
});

test("a missing model net amount is recovered from the final monetary value in source evidence", () => {
  const { trades, warnings } = normalizeParsedTrades([{
    name: "Triveni Engineering",
    symbol: "TRIVENI",
    exchange: "NSE",
    series: "EQ",
    action: "SELL",
    quantity: 100,
    price: 308.01,
    netAmount: null,
    rawSourceText: "NSE 1100000057045597 13:39:28 TRIVENI ENGINEERING S 100 308.0100 0.3080 30,770.00",
  }]);

  assert.equal(trades[0].netAmount, 30770);
  assert.equal(trades[0].rawIdentifiers?.netAmountRecoveredFromSource, true);
  assert.equal(trades[0].needsReview, undefined);
  assert.equal(warnings.length, 0);
});

test("missing net-amount warnings are aggregated instead of repeated per fill", () => {
  const { warnings } = normalizeParsedTrades([
    { name: "Alpha Ltd", action: "BUY", quantity: 10, price: 100 },
    { name: "Beta Ltd", action: "SELL", quantity: 20, price: 200 },
    { name: "Gamma Ltd", action: "BUY", quantity: 30, price: 300 },
  ]);

  assert.equal(warnings.filter((warning) => /readable net amount/.test(warning)).length, 1);
  assert.match(warnings.find((warning) => /readable net amount/.test(warning))!, /^3 detailed fills/);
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
  assert.ok(trades[0].reviewReasons!.some((r) => /net amount|quantity.*price/i.test(r)));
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

test("summary identifiers enrich every detailed fill only when side quantities reconcile", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering",
      action: "SELL",
      quantity: 100,
      price: 308.01,
      netAmount: 30770,
      rawSourceText: "TRIVENI ENGINEERING SELL 100 308.01",
    },
    {
      name: "Triveni Engineering Ltd",
      action: "SELL",
      quantity: 32,
      price: 308.01,
      netAmount: 9846,
      rawSourceText: "TRIVENI ENGINEERING SELL 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING LIMITED",
    isin: "INE256C01024",
    symbol: "TRIVENI",
    exchange: "NSE",
    series: "EQ",
    buyQuantity: 0,
    sellQuantity: 132,
    rawSourceText: "Equity Segment Summary TRIVENI SELL 132",
  }]);

  assert.equal(reconciled.trades.length, 2, "detailed fills remain independent");
  assert.equal(reconciled.verifiedTradeCount, 2);
  assert.ok(reconciled.trades.every((trade) => trade.isin === "INE256C01024"));
  assert.ok(reconciled.trades.every((trade) => trade.symbol === "TRIVENI"));
  assert.ok(reconciled.trades.every((trade) => trade.summaryVerified));
  assert.ok(reconciled.trades.every((trade) => !trade.needsReview));
  assert.equal(reconciled.reconciliationComplete, true);
});

test("ONGC Corpn broker abbreviation reconciles to the official ISIN-bearing company name", () => {
  const { trades } = normalizeParsedTrades([{
    name: "Oil & Natural Gas Corpn Ltd",
    action: "BUY",
    quantity: 835,
    price: 239,
    netAmount: 199_565,
    rawSourceText: "OIL & NATURAL GAS CORPN LTD BUY 835 239",
  }]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "OIL AND NATURAL GAS CORPORATION LIMITED",
    isin: "INE213A01029",
    symbol: "ONGC",
    exchange: "NSE",
    series: "EQ",
    buyQuantity: 835,
    sellQuantity: 0,
    rawSourceText: "ONGC INE213A01029 BUY 835",
  }]);

  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.verifiedTradeCount, 1);
  assert.equal(reconciled.trades[0].isin, "INE213A01029");
  assert.equal(reconciled.trades[0].symbol, "ONGC");
  assert.equal(reconciled.trades[0].summaryVerified, true);
  assert.ok(!reconciled.trades[0].needsReview);
});

test("split company-name and ISIN summary fragments are merged without duplicating a one-sided quantity", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering",
      action: "SELL",
      quantity: 100,
      price: 308.01,
      netAmount: 30770,
      rawSourceText: "TRIVENI ENGINEERING SELL 100 308.01 30770",
    },
    {
      name: "Triveni Engineering",
      action: "SELL",
      quantity: 32,
      price: 308.01,
      netAmount: 9846,
      rawSourceText: "TRIVENI ENGINEERING SELL 32 308.01 9846",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [
    {
      name: "TRIVENI ENGINEERING",
      buyQuantity: 132,
      sellQuantity: 132,
      rawSourceText: "TRIVENI ENGINEERING 132 132",
    },
    {
      name: "INE256C01024",
      buyQuantity: null,
      sellQuantity: 132,
      rawSourceText: "INE256C01024 SELL 132",
    },
  ]);

  assert.equal(reconciled.equitySummary.length, 1);
  assert.equal(reconciled.equitySummary[0].name, "TRIVENI ENGINEERING");
  assert.equal(reconciled.equitySummary[0].isin, "INE256C01024");
  assert.equal(reconciled.equitySummary[0].buyQuantity, 0);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 132);
  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.verifiedTradeCount, 2);
  assert.ok(reconciled.trades.every((trade) => trade.isin === "INE256C01024"));
  assert.ok(reconciled.trades.every((trade) => trade.summaryVerified));
});

test("a strong-identifier summary with a mirrored quantity is corrected when all detailed fills are one-sided", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering",
      action: "SELL",
      quantity: 100,
      price: 308.01,
      netAmount: 30770,
      tradeId: "604645557",
      rawSourceText: "11:47:46604645557 TRIVENI ENGINEERING SELL 100 308.01 30770",
    },
    {
      name: "Triveni Engineering",
      action: "SELL",
      quantity: 32,
      price: 308.01,
      netAmount: 9846,
      tradeId: "604645558",
      rawSourceText: "11:47:47604645558 TRIVENI ENGINEERING SELL 32 308.01 9846",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING INE256C01024 132",
  }]);

  assert.equal(reconciled.equitySummary[0].buyQuantity, 0);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 132);
  assert.deepEqual(
    reconciled.equitySummary[0].rawIdentifiers?.mirroredSummaryQuantityCorrection,
    {
      correctedSide: "BUY",
      originalBuyQuantity: 132,
      originalSellQuantity: 132,
      sourceQuantityOccurrenceCount: 1,
      oneSidedFillEvidence: {
        action: "SELL",
        fillCount: 2,
        uniqueTradeIdCount: 2,
        sourceVerifiedFillCount: 2,
        sourceVerifiedTradeIdCount: 2,
        uniqueSourceRowCount: 2,
        evidenceMode: "UNIQUE_TRADE_IDS_AND_SOURCE_ROWS",
      },
    },
  );
  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.verifiedTradeCount, 2);
  assert.deepEqual(
    (reconciled.trades[0].rawIdentifiers?.equitySummaryVerification as any)
      ?.mirroredSummaryQuantityCorrection,
    {
      correctedSide: "BUY",
      originalBuyQuantity: 132,
      originalSellQuantity: 132,
      sourceQuantityOccurrenceCount: 1,
      oneSidedFillEvidence: {
        action: "SELL",
        fillCount: 2,
        uniqueTradeIdCount: 2,
        sourceVerifiedFillCount: 2,
        sourceVerifiedTradeIdCount: 2,
        uniqueSourceRowCount: 2,
        evidenceMode: "UNIQUE_TRADE_IDS_AND_SOURCE_ROWS",
      },
    },
  );
});

test("twenty uniquely evidenced SELL fills correct a duplicated BUY and SELL summary total", () => {
  const rawTrades = Array.from({ length: 20 }, (_, index) => ({
    name: "Triveni Engineering",
    action: "SELL",
    quantity: 500,
    price: 308.01,
    netAmount: 153_850,
    tradeId: `6046455${String(index).padStart(2, "0")}`,
    orderId: `1300000039937${String(index).padStart(3, "0")}`,
    rawSourceText:
      `NSE 1300000039937${String(index).padStart(3, "0")} 6046455${String(index).padStart(2, "0")} ` +
      "TRIVENI ENGINEERING S 500 308.0100 154005.00",
  }));
  const { trades } = normalizeParsedTrades(rawTrades);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 10_000,
    sellQuantity: 10_000,
    rawSourceText: "TRIVENI ENGINEERING INE256C01024 BUY 10,000 SELL 10,000",
  }]);

  assert.equal(reconciled.equitySummary[0].buyQuantity, 0);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 10_000);
  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.verifiedTradeCount, 20);
  assert.equal(
    (reconciled.equitySummary[0].rawIdentifiers?.mirroredSummaryQuantityCorrection as any)
      ?.sourceQuantityOccurrenceCount,
    2,
  );
  assert.ok(reconciled.trades.every((trade) => trade.summaryVerified));
  assert.ok(reconciled.trades.every((trade) => trade.isin === "INE256C01024"));
});

test("uniquely evidenced BUY fills correct a duplicated BUY and SELL summary total", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "BUY", quantity: 100, price: 308.01,
      netAmount: 30_801, tradeId: "BUY-100", rawSourceText: "BUY-100 TRIVENI ENGINEERING B 100 308.01",
    },
    {
      name: "Triveni Engineering", action: "BUY", quantity: 32, price: 308.01,
      netAmount: 9_856.32, tradeId: "BUY-32", rawSourceText: "BUY-32 TRIVENI ENGINEERING BUY 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 0);
  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(
    (reconciled.equitySummary[0].rawIdentifiers?.mirroredSummaryQuantityCorrection as any)
      ?.correctedSide,
    "SELL",
  );
});

test("equal BUY and SELL summary quantities remain unresolved when both values appear in source evidence", () => {
  const { trades } = normalizeParsedTrades([{
    name: "Triveni Engineering",
    action: "SELL",
    quantity: 132,
    price: 308.01,
    netAmount: 40616,
    rawSourceText: "TRIVENI ENGINEERING SELL 132 308.01 40616",
  }]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING INE256C01024 BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 132);
  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.trades[0].summaryVerified, undefined);
  assert.equal(reconciled.trades[0].needsReview, true);
});

test("duplicated summary quantities remain unresolved when detailed fill IDs are duplicated", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 100, price: 308.01,
      netAmount: 30_801, tradeId: "DUPLICATE", rawSourceText: "DUPLICATE TRIVENI ENGINEERING S 100 308.01",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 32, price: 308.01,
      netAmount: 9_856.32, tradeId: "DUPLICATE", rawSourceText: "DUPLICATE TRIVENI ENGINEERING S 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("duplicated summary quantities remain unresolved when detailed fill IDs are missing", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 100, price: 308.01,
      netAmount: 30_801, rawSourceText: "TRIVENI ENGINEERING S 100 308.01",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 32, price: 308.01,
      netAmount: 9_856.32, rawSourceText: "TRIVENI ENGINEERING S 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("duplicated summary quantities remain unresolved when a source row does not prove its side and quantity", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 100, price: 308.01,
      netAmount: 30_801, tradeId: "T-1", rawSourceText: "T-1 TRIVENI ENGINEERING 100 308.01",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 32, price: 308.01,
      netAmount: 9_856.32, tradeId: "T-2", rawSourceText: "T-2 TRIVENI ENGINEERING S 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("duplicated summary quantities remain unresolved when a source row contains an opposing side", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 100, price: 308.01,
      netAmount: 30_801, tradeId: "T-1",
      rawSourceText: "T-1 TRIVENI ENGINEERING BUY 50 SELL 100 308.01",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 32, price: 308.01,
      netAmount: 9_856.32, tradeId: "T-2", rawSourceText: "T-2 TRIVENI ENGINEERING S 32 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("distinct model trade IDs absent from duplicated source rows cannot authorize correction", () => {
  const duplicatedSourceRow = "TRIVENI ENGINEERING S 66 308.01";
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 66, price: 308.01,
      netAmount: 20_328.66, tradeId: "MODEL-T-1", rawSourceText: duplicatedSourceRow,
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 66, price: 308.01,
      netAmount: 20_328.66, tradeId: "MODEL-T-2", rawSourceText: duplicatedSourceRow,
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("distinct source-bound IDs still cannot authorize correction from one duplicated row", () => {
  const duplicatedSourceRow = "MODEL-T-1 MODEL-T-2 TRIVENI ENGINEERING S 66 308.01";
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 66, price: 308.01,
      netAmount: 20_328.66, tradeId: "MODEL-T-1", rawSourceText: duplicatedSourceRow,
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 66, price: 308.01,
      netAmount: 20_328.66, tradeId: "MODEL-T-2", rawSourceText: duplicatedSourceRow,
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("trade IDs appearing across multiple source rows cannot authorize correction", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "SELL", quantity: 60, price: 308.01,
      netAmount: 18_480.6, tradeId: "T-60",
      rawSourceText: "T-60 T-72 TRIVENI ENGINEERING S 60 308.01",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 72, price: 308.01,
      netAmount: 22_176.72, tradeId: "T-72",
      rawSourceText: "T-60 T-72 TRIVENI ENGINEERING S 72 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
});

test("genuine BUY and SELL fills are never collapsed into one side", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Triveni Engineering", action: "BUY", quantity: 132, price: 307,
      netAmount: 40_524, tradeId: "BUY-1", rawSourceText: "TRIVENI ENGINEERING B 132 307",
    },
    {
      name: "Triveni Engineering", action: "SELL", quantity: 132, price: 308.01,
      netAmount: 40_657.32, tradeId: "SELL-1", rawSourceText: "TRIVENI ENGINEERING S 132 308.01",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "TRIVENI ENGINEERING",
    isin: "INE256C01024",
    buyQuantity: 132,
    sellQuantity: 132,
    rawSourceText: "TRIVENI ENGINEERING BUY 132 SELL 132",
  }]);

  assert.equal(reconciled.reconciliationComplete, true);
  assert.equal(reconciled.equitySummary[0].buyQuantity, 132);
  assert.equal(reconciled.equitySummary[0].sellQuantity, 132);
  assert.equal(
    reconciled.equitySummary[0].rawIdentifiers?.mirroredSummaryQuantityCorrection,
    undefined,
  );
});
test("an identifier-only summary fragment is not merged when two names share its quantity", () => {
  const reconciled = reconcileTradesWithEquitySummary([], [
    { name: "Alpha Ltd", buyQuantity: 0, sellQuantity: 10 },
    { name: "Beta Ltd", buyQuantity: 0, sellQuantity: 10 },
    { name: "INE001A01036", buyQuantity: 0, sellQuantity: 10 },
  ]);

  assert.equal(reconciled.equitySummary.length, 3);
  assert.equal(reconciled.reconciliationComplete, false);
});

test("multiple summary securities reconcile independently without bridging names", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Alpha Ltd", action: "BUY", quantity: 40, price: 100, netAmount: 4000, rawSourceText: "Alpha buy 40" },
    { name: "Alpha Limited", action: "BUY", quantity: 60, price: 101, netAmount: 6060, rawSourceText: "Alpha buy 60" },
    { name: "Beta Ltd", action: "SELL", quantity: 25, price: 200, netAmount: 5000, rawSourceText: "Beta sell 25" },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [
    {
      name: "ALPHA LIMITED", isin: "INE001A01036", symbol: "ALPHA", exchange: "NSE", series: "EQ",
      buyQuantity: 100, sellQuantity: 0,
    },
    {
      name: "BETA LIMITED", isin: "INE002B01027", symbol: "BETA", exchange: "NSE", series: "EQ",
      buyQuantity: 0, sellQuantity: 25,
    },
  ]);

  assert.deepEqual(reconciled.trades.map((trade) => trade.isin), [
    "INE001A01036",
    "INE001A01036",
    "INE002B01027",
  ]);
  assert.equal(reconciled.verifiedTradeCount, 3);
});

test("summary quantity mismatch keeps incomplete fills review-required and does not copy identifiers", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Alpha Ltd", action: "BUY", quantity: 40, price: 100, netAmount: 4000, rawSourceText: "Alpha buy 40" },
    { name: "Alpha Ltd", action: "BUY", quantity: 50, price: 101, netAmount: 5050, rawSourceText: "Alpha buy 50" },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "ALPHA LIMITED",
    isin: "INE001A01036",
    symbol: "ALPHA",
    exchange: "NSE",
    series: "EQ",
    buyQuantity: 100,
    sellQuantity: 0,
  }]);

  assert.ok(reconciled.trades.every((trade) => !trade.isin && !trade.symbol));
  assert.ok(reconciled.trades.every((trade) => trade.needsReview));
  assert.ok(reconciled.warnings.some((warning) => /quantity mismatch/i.test(warning)));
});

test("conflicting detailed and summary identifiers are never overwritten by a name match", () => {
  const { trades } = normalizeParsedTrades([{
    name: "Alpha Ltd",
    isin: "INE999Z01099",
    action: "BUY",
    quantity: 10,
    price: 100,
    netAmount: 1000,
    rawSourceText: "Alpha buy 10",
  }]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "ALPHA LIMITED",
    isin: "INE001A01036",
    symbol: "ALPHA",
    exchange: "NSE",
    series: "EQ",
    buyQuantity: 10,
    sellQuantity: 0,
  }]);

  assert.equal(reconciled.trades[0].isin, "INE999Z01099");
  assert.equal(reconciled.trades[0].summaryVerified, undefined);
  assert.equal(reconciled.trades[0].needsReview, true);
  assert.ok(reconciled.trades[0].reviewReasons?.some((reason) => /conflict/i.test(reason)));
});

test("an unnamed detailed fill can use the only summary security after quantity reconciliation", () => {
  const { trades } = normalizeParsedTrades([{
    action: "BUY",
    quantity: 10,
    price: 100,
    netAmount: 1000,
    rawSourceText: "BUY 10 100.00",
  }]);
  assert.equal(trades.length, 1, "unnamed detailed fill is preserved for reconciliation");
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "Gamma Industries Ltd",
    isin: "INE003C01018",
    symbol: "GAMMA",
    exchange: "NSE",
    series: "EQ",
    buyQuantity: 10,
    sellQuantity: 0,
  }]);

  assert.equal(reconciled.trades[0].name, "Gamma Industries Ltd");
  assert.equal(reconciled.trades[0].isin, "INE003C01018");
  assert.equal(reconciled.trades[0].identitySource, "EQUITY_SEGMENT_SUMMARY");
  assert.equal(reconciled.trades[0].needsReview, undefined);
});

test("a missing summary-side quantity is not treated as an explicit zero", () => {
  const { trades } = normalizeParsedTrades([{
    name: "Alpha Ltd",
    action: "BUY",
    quantity: 10,
    price: 100,
    netAmount: 1000,
    rawSourceText: "Alpha buy 10",
  }]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [{
    name: "Alpha Ltd",
    isin: "INE001A01036",
    buyQuantity: 10,
    sellQuantity: null,
  }]);

  assert.equal(reconciled.reconciliationComplete, false);
  assert.equal(reconciled.trades[0].summaryVerified, undefined);
  assert.equal(reconciled.trades[0].isin, null);
  assert.equal(reconciled.trades[0].needsReview, true);
  assert.ok(reconciled.issues.some((issue) => /incomplete/i.test(issue)));
});

test("unmatched detail and unmatched summary rows make reconciliation incomplete", () => {
  const { trades } = normalizeParsedTrades([
    {
      name: "Alpha Ltd",
      isin: "INE001A01036",
      action: "BUY",
      quantity: 10,
      price: 100,
      netAmount: 1000,
      rawSourceText: "Alpha buy 10",
    },
    {
      name: "Gamma Ltd",
      isin: "INE003C01018",
      action: "BUY",
      quantity: 5,
      price: 300,
      netAmount: 1500,
      rawSourceText: "Gamma buy 5",
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary(trades, [
    { name: "Alpha Ltd", isin: "INE001A01036", buyQuantity: 10, sellQuantity: 0 },
    { name: "Beta Ltd", isin: "INE002B01027", buyQuantity: 20, sellQuantity: 0 },
  ]);

  const gamma = reconciled.trades.find((trade) => trade.name === "Gamma Ltd")!;
  assert.equal(gamma.needsReview, true);
  assert.ok(gamma.reviewReasons?.some((reason) => /did not reconcile/i.test(reason)));
  assert.equal(reconciled.reconciliationComplete, false);
  assert.ok(reconciled.issues.some((issue) => /Beta Ltd/i.test(issue)));
});

test("equivalent summary evidence repeated across parse chunks is deduplicated before reconciliation", () => {
  const merged = mergeParsedChunks([
    {
      documentType: "CONTRACT_NOTE",
      documentConfidence: 0.99,
      equitySummary: [{
        name: "Alpha Ltd",
        isin: "INE001A01036",
        buyQuantity: 10,
        sellQuantity: 0,
        rawSourceText: "chunk one rendering",
      }],
      trades: [],
    },
    {
      equitySummary: [{
        name: "ALPHA LIMITED",
        isin: "INE001A01036",
        buyQuantity: 10,
        sellQuantity: 0,
        rawSourceText: "chunk two rendering",
      }],
      trades: [],
    },
  ]);
  const reconciled = reconcileTradesWithEquitySummary([], merged.equitySummary);
  assert.equal(reconciled.equitySummary.length, 1);
});
