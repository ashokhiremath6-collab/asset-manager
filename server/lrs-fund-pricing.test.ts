import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import {
  computeInternationalFundLivePrice,
  findInternationalFundMapping,
  internationalFundMappingScope,
  isInternationalFundPriceDateFresh,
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

test("legacy name-scoped mappings cannot price international funds", () => {
  const map = new Map([[
    ["FOREIGN_STOCKS", "portfolio-1", "EXACT FUND A USD ACC", "INR"].join("\u0000"),
    mapping,
  ]]);
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    { id: "holding-1", companyName: " Exact  Fund A USD Acc ", currency: "INR" },
    map,
  ), null);
});

test("a mapping survives a new snapshot row when its exact ISIN is unchanged", () => {
  const stableScope = "portfolio-1:isin:LU0123456789";
  const stableMapping = { ...mapping, sourceScope: stableScope, ticker: "EXACT-STABLE.L" } as InstrumentIdentityResolution;
  const map = new Map([
    [["FOREIGN_STOCKS", "portfolio-1", "EXACT FUND A USD ACC", "INR"].join("\u0000"), mapping],
    [["FOREIGN_STOCKS", stableScope, "EXACT FUND A USD ACC", "INR"].join("\u0000"), stableMapping],
  ]);
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    { id: "new-snapshot-holding", companyName: "Exact Fund A USD Acc", currency: "INR", isin: "LU0123456789" },
    map,
  )?.ticker, "EXACT-STABLE.L");
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    { id: "renamed-row", companyName: "Fund A renamed by distributor", currency: "INR", isin: "LU0123456789" },
    map,
  )?.ticker, "EXACT-STABLE.L");
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    { id: "changed-share-class", companyName: "Exact Fund A USD Acc", currency: "INR", isin: "LU9999999999" },
    map,
  ), null);
});

test("fund mapping scope uses durable exact identifiers before a confirmed alias", () => {
  assert.equal(internationalFundMappingScope(
    { id: "p1", currency: "INR" },
    { companyName: "Fund A", currency: "INR", rawRowJson: { ISIN: "lu0123456789" } },
  ), "p1:isin:LU0123456789");
  assert.equal(internationalFundMappingScope(
    { id: "p1", currency: "INR" },
    { companyName: "Fund A", currency: "INR", accountId: " DBS 123 " },
  ), "p1:account:DBS 123:alias:FUND A:INR");
});

test("a later duplicate identifier-less row disables an alias-only mapping for both rows", () => {
  const aliasScope = "portfolio-1:alias:EXACT FUND A USD ACC:INR";
  const aliasMapping = { ...mapping, sourceScope: aliasScope } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", aliasScope, "EXACT FUND A USD ACC", "INR"].join("\u0000"),
    aliasMapping,
  ]]);
  const duplicates = [
    { id: "new-1", companyName: "Exact Fund A USD Acc", currency: "INR" },
    { id: "new-2", companyName: "Exact Fund A USD Acc", currency: "INR" },
  ];
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    duplicates[0],
    map,
    duplicates,
  ), null);
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" },
    duplicates[1],
    map,
    duplicates,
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

test("only curated exact public fund evidence may use an automatic resolution", () => {
  const sourceScope = "portfolio-1:account:DBS:alias:JUPITER GOLD & SILVER FUND L USD ACC:INR";
  const exactPublic = {
    ...mapping,
    sourceScope,
    aliasKey: "JUPITER GOLD & SILVER FUND L USD ACC",
    ticker: "0P00017J97",
    resolutionSource: "AUTO_EXACT",
    evidenceMetadata: {
      instrumentKind: "INTERNATIONAL_FUND",
      provider: "YAHOO",
      providerInstrumentKey: "0P00017J97",
      nativeCurrency: "USD",
      exactPublicEvidence: true,
    },
  } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", sourceScope, exactPublic.aliasKey, "INR"].join("\u0000"),
    exactPublic,
  ]]);
  assert.equal(findInternationalFundMapping(
    { id: "portfolio-1", name: "LRS – Equity Mutual Funds", currency: "INR" },
    { companyName: "Jupiter Gold & Silver Fund L USD Acc", accountId: "DBS", currency: "INR" },
    map,
  )?.ticker, "0P00017J97");
});

test("account-scoped Amova mapping cannot be reused by another account", () => {
  const sourceScope = "portfolio-1:account:DBS:alias:AMOVA GLOBAL MULTI ASSET FUND:INR";
  const amova = {
    ...mapping,
    sourceScope,
    aliasKey: "AMOVA GLOBAL MULTI ASSET FUND",
    ticker: "LU0000000001:USD",
    resolutionSource: "AUTO_EXACT",
    evidenceMetadata: {
      instrumentKind: "INTERNATIONAL_FUND",
      provider: "FT_FUNDS",
      providerInstrumentKey: "LU0000000001:USD",
      nativeCurrency: "USD",
      exactPublicEvidence: true,
    },
  } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", sourceScope, amova.aliasKey, "INR"].join("\u0000"),
    amova,
  ]]);
  const portfolio = { id: "portfolio-1", name: "LRS – Mutual Funds", currency: "INR" };
  assert.equal(findInternationalFundMapping(portfolio, {
    companyName: "Amova Global Multi Asset Fund", accountId: "DBS", currency: "INR",
  }, map)?.ticker, "LU0000000001:USD");
  assert.equal(findInternationalFundMapping(portfolio, {
    companyName: "Amova Global Multi Asset Fund", accountId: "HSBC", currency: "INR",
  }, map), null);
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

test("fund price dates reject impossible, stale, and materially future observations", () => {
  const now = Date.parse("2026-08-31T12:00:00Z");
  assert.equal(isInternationalFundPriceDateFresh("2026-08-28", { now }), true);
  assert.equal(isInternationalFundPriceDateFresh("2026-08-27", { now }), true);
  assert.equal(isInternationalFundPriceDateFresh("2026-08-20", { now }), false);
  assert.equal(isInternationalFundPriceDateFresh("2026-09-03", { now }), false);
  assert.equal(isInternationalFundPriceDateFresh("not-a-date", { now }), false);
});