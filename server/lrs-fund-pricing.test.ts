import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import {
  computeInternationalFundLivePrice,
  findInternationalFundMapping,
  isInternationalFundPortfolioName,
  requiredInternationalFundFxSymbols,
} from "./lrs-fund-pricing";

const mapping = {
  id: "mapping-1",
  tenantId: "tenant-1",
  assetClass: "FOREIGN_STOCKS",
  sourceScope: "portfolio-1",
  aliasKey: "EXACT FUND A USD ACC",
  displayName: "Exact Fund A USD Acc",
  currency: "INR",
  ticker: "EXACT.L",
  isin: "LU0123456789",
  schemeCode: null,
  exchange: "LSE",
  status: "CONFIRMED",
  resolutionSource: "USER_CONFIRMED",
  evidenceMetadata: {
    instrumentKind: "INTERNATIONAL_FUND",
    provider: "YAHOO",
    providerInstrumentKey: "EXACT.L",
    nativeCurrency: "USD",
  },
  actorUserId: "user-1",
  reviewedAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
} as InstrumentIdentityResolution;

test("only explicitly named mutual-fund portfolios are eligible for fund mapping", () => {
  assert.equal(isInternationalFundPortfolioName("LRS – Equity Mutual Funds"), true);
  assert.equal(isInternationalFundPortfolioName("Global Mutual Fund"), true);
  assert.equal(isInternationalFundPortfolioName("LRS – US Stocks"), false);
  assert.equal(isInternationalFundPortfolioName("LRS – Exchange Traded Funds"), false);
});

test("every native, statement, and portfolio FX leg is registered once", () => {
  assert.deepEqual(
    requiredInternationalFundFxSymbols("EUR", "USD", "INR"),
    ["EURINR=X", "USDINR=X"],
  );
  assert.deepEqual(
    requiredInternationalFundFxSymbols("USD", "USD", "USD"),
    ["USDINR=X"],
  );
});

test("international fund mapping requires the exact account, alias, and statement currency", () => {
  const map = new Map([[
    ["FOREIGN_STOCKS", "portfolio-1", "EXACT FUND A USD ACC", "INR"].join("\u0000"),
    mapping,
  ]]);
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    { companyName: " Exact  Fund A USD Acc ", currency: "INR" },
    map,
  )?.ticker, "EXACT.L");
  assert.equal(findInternationalFundMapping(
    { id: "another-portfolio", name: "LRS – Mutual Funds", currency: "INR" },
    { companyName: "Exact Fund A USD Acc", currency: "INR" },
    map,
  ), null);
});

test("ambiguous, auto-resolved, and stock mappings cannot price international funds", () => {
  for (const changed of [
    { status: "AMBIGUOUS" },
    { resolutionSource: "AUTO_EXACT" },
    { evidenceMetadata: { instrumentKind: "FOREIGN_STOCK", provider: "YAHOO", nativeCurrency: "USD" } },
  ]) {
    const candidate = { ...mapping, ...changed } as InstrumentIdentityResolution;
    const map = new Map([[
      ["FOREIGN_STOCKS", "portfolio-1", "EXACT FUND A USD ACC", "INR"].join("\u0000"),
      candidate,
    ]]);
    assert.equal(findInternationalFundMapping(
      { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
      { companyName: "Exact Fund A USD Acc", currency: "INR" },
      map,
    ), null);
  }
});

test("native price conversion is explicit and keeps provider date", () => {
  assert.deepEqual(computeInternationalFundLivePrice(
    mapping,
    { price: 12.5, currency: "USD", marketDate: "2026-08-28" },
    83.25,
    { now: Date.parse("2026-08-31T00:00:00Z") },
  ), {
    nativePrice: 12.5,
    convertedPrice: 1040.625,
    nativeCurrency: "USD",
    priceDate: "2026-08-28",
  });
});

test("missing, stale-provider fallback inputs, and wrong currencies do not produce a live value", () => {
  const options = { now: Date.parse("2026-08-31T00:00:00Z") };
  assert.equal(computeInternationalFundLivePrice(mapping, undefined, 83.25, options), null);
  assert.equal(computeInternationalFundLivePrice(mapping, { price: 12.5, currency: "GBP", marketDate: "2026-08-31" }, 83.25, options), null);
  assert.equal(computeInternationalFundLivePrice(mapping, { price: 0, currency: "USD", marketDate: "2026-08-31" }, 83.25, options), null);
  assert.equal(computeInternationalFundLivePrice(mapping, { price: 12.5, currency: "USD", marketDate: "2026-08-31" }, 0, options), null);
  assert.equal(computeInternationalFundLivePrice(mapping, { price: 12.5, currency: "USD" }, 83.25, options), null);
  assert.equal(computeInternationalFundLivePrice(mapping, { price: 12.5, currency: "USD", marketDate: "2026-08-20" }, 83.25, options), null);
});