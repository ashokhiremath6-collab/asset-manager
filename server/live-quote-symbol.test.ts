import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompanyTickerMap,
  convertQuotePrice,
  isLiveQuoteEligibleHolding,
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
  assert.equal(
    resolveQuoteSymbol({ companyName: "Expo Enginerring and Projects" }, map, "India"),
    "526614.BO",
  );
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

test("resolves a public ISIN before using the holding name", () => {
  const map = buildCompanyTickerMap([]);
  assert.equal(
    resolveQuoteSymbol({ companyName: "Misspelled Security", isin: "US22788C1053" }, map, "United States"),
    "CRWD",
  );
});

test("uses tolerant fuzzy matching for a unique minor name mismatch", () => {
  const map = buildCompanyTickerMap([
    { name: "Aeroflex Industries Limited", ticker: "AEROFLEX.NS" },
  ]);
  assert.equal(
    resolveQuoteSymbol({ companyName: "Aeroflex Industires Ltd" }, map, "India"),
    "AEROFLEX.NS",
  );
});

test("excludes LRS cash, bonds, and equity-linked notes from live pricing", () => {
  for (const companyName of [
    "DBS Bank-Singapore-Savings",
    "Export Import Bank Of India 5.5%",
    "ELN(Fixed Coupon Note), Undrly: CRWD",
    "Equity Linked Note (Others), Maturity Date 18-Feb-2027",
  ]) {
    assert.equal(
      isLiveQuoteEligibleHolding({ companyName, quantity: 1 }, "FOREIGN_STOCKS"),
      false,
    );
  }
  assert.equal(
    isLiveQuoteEligibleHolding({ companyName: "CrowdStrike Holdings Class A", quantity: 1 }, "FOREIGN_STOCKS"),
    true,
  );
  assert.equal(
    isLiveQuoteEligibleHolding({ companyName: "Silverdale Fund VCC", quantity: 1 }, "FOREIGN_STOCKS"),
    false,
  );
  assert.equal(
    isLiveQuoteEligibleHolding({ companyName: "Invesco NASDAQ 100 ETF", quantity: 1 }, "FOREIGN_STOCKS"),
    true,
  );
});

test("converts native quote prices into the portfolio reporting currency", () => {
  const fx = new Map([
    ["USDINR=X", { price: 83.5, currency: "INR" }],
    ["SGDINR=X", { price: 62.5, currency: "INR" }],
  ]);
  assert.equal(
    convertQuotePrice({ price: 200, currency: "USD" }, "INR", (symbol) => fx.get(symbol)),
    16_700,
  );
  assert.equal(
    convertQuotePrice({ price: 10, currency: "SGD" }, "INR", (symbol) => fx.get(symbol)),
    625,
  );
});