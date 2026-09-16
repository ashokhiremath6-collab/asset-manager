import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVerifiedKotakText, extractKotakDetailedTrades } from "./contract-note-parser";

const fixture = [
  "KOTAK SECURITIES LTD.",
  "Contract Note No. : 123456 Trade Date 15/09/2026",
  "UCC Code : TEST Branch Code : TEST",
  "SYNTHETIC TEST CLIENT",
  "Equity Segment Summary",
  "CHOLAMANDALA 12 1,510.0000 1.5100 1,508.4900 18,101.88 -12 -18,101.88",
  "Exch Order",
  "NSE 1000000002997340 09:22:292683890 10:36:51 CHOLAMANDALAM FINANC S 12 1,510.0000 1.5100 1,508.4900 -18,101.88",
  "INE149A01033",
].join("\n");

test("verified Kotak path accepts short trade IDs, validates totals and parses headers", () => {
  const result = parseVerifiedKotakText(fixture)!;
  assert.ok(result);
  assert.equal(result.documentConfidence, 1);
  assert.equal(result.tradeDate, "2026-09-15");
  assert.equal(result.noteNumber, "123456");
  assert.equal((result.trades as any[])[0].tradeId, "2683890");
  assert.equal((result.trades as any[])[0].isin, "INE149A01033");
});

test("separated time and ID columns are supported too", () => {
  const result = parseVerifiedKotakText(fixture.replace("09:22:292683890", "09:22:29 2683890"));
  assert.ok(result);
});

test("missing, duplicate, unmatched and financially inconsistent fills never earn verified status", () => {
  const fill = fixture.split("\n").find(line => line.startsWith("NSE "))!;
  assert.equal(parseVerifiedKotakText(fixture.replace(fill, "")), null);
  assert.equal(parseVerifiedKotakText(fixture + "\n" + fill), null);
  assert.equal(parseVerifiedKotakText(fixture + "\nNSE 123 09:22:2912345 unreadable fill"), null);
  assert.equal(parseVerifiedKotakText(fixture.replace("S 12", "S 11")), null);
  assert.equal(parseVerifiedKotakText(fixture.replace("-18,101.88\nINE", "-18,100.88\nINE")), null);
  assert.equal(parseVerifiedKotakText(fixture.replace("1,508.4900 -18", "1,500.4900 -18")), null);
  assert.equal(parseVerifiedKotakText(fixture.replace("INE149A01033", "UNKNOWN")), null);
});

test("ambiguous summary identity is not assigned to a physical fill", () => {
  const rows = extractKotakDetailedTrades(fixture, {
    equitySummary: [
      { name: "CHOLAMANDALA", isin: "INE149A01033" },
      { name: "CHOLAMANDALA", isin: "INE549A01026" },
    ],
  });
  assert.equal(rows[0].isin, null);
});