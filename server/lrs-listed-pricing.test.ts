import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import {
  canonicalListedExchange,
  computeListedSecurityLivePrice,
  findListedSecurityMapping,
  listedSecurityMappingScope,
  normalizeListedYahooSymbol,
  isAllowedListedExchange,
  mergeDatedQuoteMaps,
} from "./lrs-listed-pricing";

const mapping = {
  id: "m1", tenantId: "t1", assetClass: "FOREIGN_STOCKS",
  sourceScope: "p1:listed:isin:US5949181045", aliasKey: "MICROSOFT CORP",
  displayName: "Microsoft Corp", currency: "INR", ticker: "MSFT",
  isin: "US5949181045", schemeCode: null, exchange: "NASDAQ",
  status: "CONFIRMED", resolutionSource: "USER_CONFIRMED",
  evidenceMetadata: {
    instrumentKind: "LISTED_SECURITY", provider: "YAHOO",
    providerInstrumentKey: "MSFT", nativeCurrency: "USD", securityType: "ORDINARY_SHARE",
  },
  actorUserId: "u1", reviewedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
} as InstrumentIdentityResolution;

test("SGX symbols receive Yahoo's .SI suffix while Nasdaq symbols stay bare", () => {
  assert.equal(normalizeListedYahooSymbol("D05", "SGX"), "D05.SI");
  assert.equal(normalizeListedYahooSymbol("d05.si", "Singapore"), "D05.SI");
  assert.equal(normalizeListedYahooSymbol("msft", "NASDAQ"), "MSFT");
  assert.equal(normalizeListedYahooSymbol("vwra", "LSE"), "VWRA.L");
});

test("only supported exchange labels canonicalize to Nasdaq, NYSE, SGX, or LSE", () => {
  assert.equal(canonicalListedExchange("NMS", "MSFT"), "NASDAQ");
  assert.equal(canonicalListedExchange("New York Stock Exchange", "IBM"), "NYSE");
  assert.equal(canonicalListedExchange("SES", "D05.SI"), "SGX");
  assert.equal(canonicalListedExchange("London Stock Exchange", "VWRA.L"), "LSE");
  assert.equal(isAllowedListedExchange(canonicalListedExchange("Toronto", "SHOP.TO")), false);
});

test("listed mappings prefer durable statement ISIN and survive renamed snapshots", () => {
  const portfolio = { id: "p1", name: "LRS – Stocks", currency: "INR" };
  assert.equal(listedSecurityMappingScope(portfolio, {
    companyName: "Microsoft", isin: "us5949181045", currency: "INR",
  }), "p1:listed:isin:US5949181045");
  const map = new Map([[
    ["FOREIGN_STOCKS", mapping.sourceScope, "MICROSOFT CORP", "INR"].join("\u0000"),
    mapping,
  ]]);
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "Renamed by statement", isin: "US5949181045", currency: "INR",
  }, map)?.ticker, "MSFT");
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "Microsoft Corp", isin: "US0000000001", currency: "INR",
  }, map), null);
});

test("account fallback remains paired with the confirmed alias so one account cannot cross-price two stocks", () => {
  const portfolio = { id: "p1", name: "LRS – Stocks", currency: "INR" };
  const accountScope = "p1:listed:account:DBS 123:alias:OLD LABEL:INR";
  const accountMapping = {
    ...mapping, sourceScope: accountScope, aliasKey: "OLD LABEL", isin: null,
  } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", accountScope, "OLD LABEL", "INR"].join("\u0000"),
    accountMapping,
  ]]);
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "Old label", accountId: "DBS 123", currency: "INR",
  }, map)?.ticker, "MSFT");
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "Different stock", accountId: "DBS 123", currency: "INR",
  }, map), null);
});

test("account-scoped QQQ and VWRA resolutions stay exact to their source accounts", () => {
  const portfolio = { id: "p1", name: "LRS – Stocks", currency: "INR" };
  const resolved = (name: string, account: string, ticker: string, exchange: string) => ({
    ...mapping,
    sourceScope: `p1:listed:account:${account}:alias:${name}:INR`,
    aliasKey: name,
    ticker,
    exchange,
  }) as InstrumentIdentityResolution;
  const qqq = resolved("QQQ", "DBS", "QQQ", "NASDAQ");
  const vwra = resolved("VWRA", "HSBC", "VWRA.L", "LSE");
  const map = new Map([qqq, vwra].map((row) => [[
    "FOREIGN_STOCKS", row.sourceScope, row.aliasKey, "INR",
  ].join("\u0000"), row]));
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "QQQ", accountId: "DBS", currency: "INR",
  }, map)?.ticker, "QQQ");
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "VWRA", accountId: "HSBC", currency: "INR",
  }, map)?.ticker, "VWRA.L");
  assert.equal(findListedSecurityMapping(portfolio, {
    companyName: "QQQ", accountId: "HSBC", currency: "INR",
  }, map), null);
});

test("mutual-fund portfolios and ambiguous alias-only rows cannot use stock mappings", () => {
  const aliasMapping = {
    ...mapping, sourceScope: "p1:listed:alias:ACME:INR", aliasKey: "ACME",
  } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", aliasMapping.sourceScope, "ACME", "INR"].join("\u0000"),
    aliasMapping,
  ]]);
  const rows = [{ companyName: "Acme", currency: "INR" }, { companyName: "Acme", currency: "INR" }];
  assert.equal(findListedSecurityMapping(
    { id: "p1", name: "LRS – Stocks", currency: "INR" }, rows[0], map, rows,
  ), null);
  assert.equal(findListedSecurityMapping(
    { id: "p1", name: "LRS – Mutual Funds", currency: "INR" }, rows[0], map, [rows[0]],
  ), null);
});

test("curated exact public evidence can safely price repeated identifier-less rows", () => {
  const auto = {
    ...mapping,
    sourceScope: "p1:listed:alias:APPLE INC.:INR",
    aliasKey: "APPLE INC.",
    ticker: "AAPL",
    isin: "US0378331005",
    resolutionSource: "AUTO_EXACT",
    evidenceMetadata: {
      ...(mapping.evidenceMetadata as any),
      providerInstrumentKey: "AAPL",
      exactPublicEvidence: true,
    },
  } as InstrumentIdentityResolution;
  const map = new Map([[
    ["FOREIGN_STOCKS", auto.sourceScope, auto.aliasKey, "INR"].join("\u0000"),
    auto,
  ]]);
  const duplicates = [
    { companyName: "Apple Inc.", currency: "INR" },
    { companyName: "Apple Inc.", currency: "INR" },
  ];
  assert.equal(findListedSecurityMapping(
    { id: "p1", name: "LRS – Stocks", currency: "INR" }, duplicates[0], map, duplicates,
  )?.ticker, "AAPL");
});

test("listed native quote conversion requires matching fresh currency evidence", () => {
  const options = { now: Date.parse("2026-08-31T12:00:00Z") };
  assert.deepEqual(computeListedSecurityLivePrice(
    mapping, { price: 500, currency: "USD", marketDate: "2026-08-28" }, 83.5, options,
  ), { nativePrice: 500, convertedPrice: 41750, nativeCurrency: "USD", priceDate: "2026-08-28" });
  assert.equal(computeListedSecurityLivePrice(
    mapping, { price: 500, currency: "SGD", marketDate: "2026-08-28" }, 83.5, options,
  ), null);
  assert.equal(computeListedSecurityLivePrice(
    mapping, { price: 500, currency: "USD", marketDate: "2026-08-20" }, 83.5, options,
  ), null);
});

test("a confirmation merge cannot overwrite a newer snapshot from another app instance", () => {
  const persisted = {
    MSFT: { price: 510, currency: "USD", marketDate: "2026-08-31" },
    NVDA: { price: 180, currency: "USD", marketDate: "2026-08-31" },
  };
  const staleLocalConfirmation = {
    MSFT: { price: 500, currency: "USD", marketDate: "2026-08-28" },
    "SGDINR=X": { price: 65, currency: "INR", marketDate: "2026-08-31" },
  };
  assert.deepEqual(mergeDatedQuoteMaps(persisted, staleLocalConfirmation), {
    MSFT: persisted.MSFT,
    NVDA: persisted.NVDA,
    "SGDINR=X": staleLocalConfirmation["SGDINR=X"],
  });
});