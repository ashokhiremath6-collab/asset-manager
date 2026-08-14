// Deterministic post-parse aggregation tests for contract-note trades. The
// LLM prompt asks the model to collapse partial fills, but normalizeParsedTrades
// must guarantee it: same security + same side → one row with total quantity,
// summed net amount, and weighted-average price, regardless of what the model
// returns.
//
// Run with: npx tsx --test server/contractNoteNormalize.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeParsedTrades } from "./contract-note-parser";

const near = (a: number, b: number, msg: string) =>
  assert.ok(Math.abs(a - b) <= Math.max(0.001, Math.abs(b) * 1e-9), `${msg}: got ${a}, expected ~${b}`);

test("same-stock same-side fills are aggregated into one row with total qty, WAP, summed netAmount", () => {
  const { trades, warnings } = normalizeParsedTrades([
    // 3 BUY fills of Reliance (as raw un-aggregated rows from the model)
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5 },
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 150, price: 2852, netAmount: 428869.5 },
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 50, price: 2855, netAmount: 143106.9 },
    // 2 SELL fills of HDFC Bank
    { name: "HDFC Bank Ltd", symbol: "HDFCBANK", action: "SELL", quantity: 80, price: 1640, netAmount: 130872 },
    { name: "HDFC Bank Ltd", symbol: "HDFCBANK", action: "SELL", quantity: 120, price: 1642.5, netAmount: 196607.25 },
    // distinct singles
    { name: "Tata Motors Ltd", symbol: "TATAMOTORS", action: "BUY", quantity: 200, price: 975.5, netAmount: 195588.25 },
    { name: "Infosys Ltd", symbol: "INFY", action: "BUY", quantity: 60, price: 1520, netAmount: 91428.3 },
    { name: "ITC Ltd", symbol: "ITC", action: "SELL", quantity: 300, price: 445.25, netAmount: 133241.2 },
  ]);

  assert.equal(trades.length, 5, "one row per distinct security+side");

  const rel = trades.find((t) => t.symbol === "RELIANCE")!;
  assert.equal(rel.quantity, 300);
  near(rel.price, (100 * 2850 + 150 * 2852 + 50 * 2855) / 300, "Reliance WAP");
  near(rel.netAmount, 285712.5 + 428869.5 + 143106.9, "Reliance netAmount summed");
  assert.equal(rel.action, "BUY");

  const hdfc = trades.find((t) => t.symbol === "HDFCBANK")!;
  assert.equal(hdfc.quantity, 200);
  near(hdfc.price, (80 * 1640 + 120 * 1642.5) / 200, "HDFC WAP");
  near(hdfc.netAmount, 130872 + 196607.25, "HDFC netAmount summed");
  assert.equal(hdfc.action, "SELL");

  // Singles pass through untouched.
  const tm = trades.find((t) => t.symbol === "TATAMOTORS")!;
  assert.equal(tm.quantity, 200);
  near(tm.price, 975.5, "TataMotors price unchanged");

  assert.ok(warnings.some((w) => /Combined 3 fills .*Reliance/i.test(w)), "warns about Reliance aggregation");
  assert.ok(warnings.some((w) => /Combined 2 fills .*HDFC/i.test(w)), "warns about HDFC aggregation");
});

test("BUY and SELL of the same stock stay separate rows", () => {
  const { trades } = normalizeParsedTrades([
    { name: "ITC Ltd", symbol: "ITC", action: "BUY", quantity: 100, price: 440, netAmount: 44100 },
    { name: "ITC Ltd", symbol: "ITC", action: "SELL", quantity: 50, price: 446, netAmount: 22250 },
  ]);
  assert.equal(trades.length, 2);
  assert.deepEqual(trades.map((t) => t.action).sort(), ["BUY", "SELL"]);
});

test("fills without a symbol aggregate by normalized name (Ltd/Limited variants collapse)", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Tata Motors Ltd", symbol: null, action: "BUY", quantity: 100, price: 975, netAmount: 97700 },
    { name: "TATA MOTORS LIMITED", symbol: null, action: "BUY", quantity: 100, price: 976, netAmount: 97800 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].quantity, 200);
});

test("fills with symbol on some rows and null on others still aggregate into one trade", () => {
  const { trades } = normalizeParsedTrades([
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 100, price: 2850, netAmount: 285712.5 },
    { name: "Reliance Industries Limited", symbol: null, action: "BUY", quantity: 150, price: 2852, netAmount: 428869.5 },
    { name: "Reliance Industries Ltd", symbol: "RELIANCE", action: "BUY", quantity: 50, price: 2855, netAmount: 143106.9 },
  ]);
  assert.equal(trades.length, 1, "mixed symbol/null fills of one stock collapse to one row");
  assert.equal(trades[0].quantity, 300);
  assert.equal(trades[0].symbol, "RELIANCE");
  near(trades[0].price, (100 * 2850 + 150 * 2852 + 50 * 2855) / 300, "WAP across mixed-identifier fills");
  near(trades[0].netAmount, 285712.5 + 428869.5 + 143106.9, "netAmount summed");
});

test("symbol-keyed fills with differently spelled names still aggregate via the symbol", () => {
  const { trades } = normalizeParsedTrades([
    { name: "HDFC Bank Ltd", symbol: "HDFCBANK", action: "SELL", quantity: 80, price: 1640, netAmount: 130872 },
    { name: "H D F C BANK", symbol: "HDFCBANK", action: "SELL", quantity: 120, price: 1642.5, netAmount: 196607.25 },
  ]);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].quantity, 200);
});

test("a bridge fill merges two pre-existing groups into one totalled row", () => {
  // Row 1 keys by name only; row 2 keys by a different name + symbol; row 3
  // bridges them (name of row 1, symbol of row 2) — all three must collapse.
  const { trades } = normalizeParsedTrades([
    { name: "Mahindra & Mahindra Ltd", symbol: null, action: "BUY", quantity: 100, price: 2900, netAmount: 290500 },
    { name: "M&M", symbol: "M&M", action: "BUY", quantity: 50, price: 2910, netAmount: 145750 },
    { name: "Mahindra & Mahindra Limited", symbol: "M&M", action: "BUY", quantity: 25, price: 2920, netAmount: 73100 },
  ]);
  assert.equal(trades.length, 1, "bridge row must union both groups");
  const t = trades[0];
  assert.equal(t.quantity, 175);
  near(t.price, (100 * 2900 + 50 * 2910 + 25 * 2920) / 175, "WAP across all three fills");
  near(t.netAmount, 290500 + 145750 + 73100, "netAmount summed across all fills");
  assert.equal(t.symbol, "M&M");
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
