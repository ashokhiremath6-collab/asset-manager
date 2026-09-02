import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompanyTickerMap,
  normalizeQuoteCompanyName,
  resolveQuoteSymbol,
} from "./live-quote-symbol";

test("normalizes common imported company-name variations", () => {
  assert.equal(
    normalizeQuoteCompanyName("Cholamandalam Investment & Finance Company Ltd."),
    "cholamandalam investment and finance company",
  );
  assert.equal(normalizeQuoteCompanyName("Lemon Tree Hotels Limited"), "lemon tree hotels");
});

test("resolves known listed aliases used by direct-equity imports", () => {
  const map = buildCompanyTickerMap([]);
  assert.equal(resolveQuoteSymbol({ companyName: "Banco India" }, map, "India"), "BANCOINDIA.NS");
  assert.equal(resolveQuoteSymbol({ companyName: "Bansal Wires" }, map, "India"), "BANSALWIRE.NS");
  assert.equal(
    resolveQuoteSymbol({ companyName: "Cholamandalam Investment & Finance Company Ltd" }, map, "India"),
    "CHOLAFIN.NS",
  );
  assert.equal(resolveQuoteSymbol({ companyName: "Lemontree Hotels" }, map, "India"), "LEMONTREE.NS");
});

test("does not invent symbols for private or unresolved holdings", () => {
  const map = buildCompanyTickerMap([]);
  assert.equal(resolveQuoteSymbol({ companyName: "Jagruti Rehab Centre" }, map, "India"), undefined);
  assert.equal(resolveQuoteSymbol({ companyName: "Unknown Asset" }, map, "India"), undefined);
});

test("company-table matches are normalized and ambiguous matches are rejected", () => {
  const map = buildCompanyTickerMap([
    { name: "Example Industries Limited", ticker: "EXAMPLE.NS" },
    { name: "Conflict Ltd", ticker: "ONE.NS" },
    { name: "Conflict Limited", ticker: "TWO.NS" },
  ]);
  assert.equal(resolveQuoteSymbol({ companyName: "Example Industries Ltd." }, map, "India"), "EXAMPLE.NS");
  assert.equal(resolveQuoteSymbol({ companyName: "Conflict" }, map, "India"), undefined);
});