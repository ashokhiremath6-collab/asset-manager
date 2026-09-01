import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import {
  collectIdentityCandidates,
  enrichHoldingIdentity,
  identityResolutionMap,
  normalizedInstrumentAlias,
} from "./instrument-identity";
import {
  buildAmfiIdentityMaster,
  findPublicInstrumentIdentity,
  installPublicInstrumentIdentitySnapshot,
  parseNseEquityIdentityMaster,
} from "./public-instrument-identities";

const portfolio = {
  id: "account-1",
  name: "Broker",
  type: "MUTUAL_FUND",
  currency: "INR",
};

test("NSE public master parser preserves exact legal names, ticker, and ISIN", () => {
  const parsed = parseNseEquityIdentityMaster([
    "SYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING,PAID UP VALUE,MARKET LOT,ISIN NUMBER,FACE VALUE",
    "EXAMPLE,\"Example Industries, Limited\",EQ,01-Jan-2020,10,1,INE000A01001,10",
  ].join("\n"));
  assert.deepEqual(parsed, [{
    assetClass: "DIRECT_EQUITY",
    alias: "Example Industries, Limited",
    isin: "INE000A01001",
    ticker: "EXAMPLE",
    exchange: "NSE",
    sourceUrl: "https://archives.nseindia.com/content/equities/EQUITY_L.csv",
  }]);
});

test("persisted public masters resolve exact future aliases without request-time network access", () => {
  const installed = installPublicInstrumentIdentitySnapshot({
    fetchedAt: "2026-09-01T00:00:00.000Z",
    references: [{
      assetClass: "DIRECT_EQUITY",
      alias: "Future Listed Company Ltd",
      isin: "INE000A01001",
      ticker: "FUTURE",
      exchange: "NSE",
      sourceUrl: "https://archives.nseindia.com/content/equities/EQUITY_L.csv",
    }],
  });
  assert.equal(installed, 1);
  assert.equal(
    findPublicInstrumentIdentity("DIRECT_EQUITY", "Future Listed Company Ltd", "INR")?.isin,
    "INE000A01001",
  );
});

test("AMFI master builder retains scheme codes when an option has no unique ISIN", () => {
  const refs = buildAmfiIdentityMaster(new Map([
    ["100001", {
      nav: 10,
      date: "31-Aug-2026",
      schemeName: "Example Fund - Direct Plan - Growth",
      isinGrowth: "INF000000001",
      isinDiv: null,
    }],
    ["100002", {
      nav: 20,
      date: "31-Aug-2026",
      schemeName: "Legacy Fund - Regular Plan",
      isinGrowth: null,
      isinDiv: null,
    }],
  ]));
  assert.deepEqual(refs.map((reference) => [
    reference.alias,
    reference.isin || null,
    reference.schemeCode,
  ]), [
    ["Example Fund - Direct Plan - Growth", "INF000000001", "100001"],
    ["Legacy Fund - Regular Plan", null, "100002"],
  ]);
});

test("a later exact statement creates reusable evidence for the same account alias", () => {
  const holdings = new Map([
    ["old", [{ companyName: "Example Fund - Regular Growth", quantity: 10, currency: "INR" }]],
    ["new", [{ companyName: "Example Fund - Regular Growth", quantity: 12, currency: "INR", isin: "INF000000001" }]],
  ]);
  const candidates = collectIdentityCandidates({
    portfolios: [portfolio],
    snapshots: [
      { id: "old", portfolioId: portfolio.id, asOfDate: "2025-01-31", createdAt: new Date() },
      { id: "new", portfolioId: portfolio.id, asOfDate: "2026-01-31", createdAt: new Date() },
    ],
    holdings,
    trades: [],
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].isin, "INF000000001");

  const resolution = {
    assetClass: portfolio.type,
    sourceScope: portfolio.id,
    aliasKey: normalizedInstrumentAlias("Example Fund - Regular Growth"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    portfolio,
    holdings.get("old")![0],
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000001");
});

test("explicit source identifiers are never overwritten by alias evidence", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: portfolio.id,
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    portfolio,
    { companyName: "Example Fund", quantity: 1, currency: "INR", isin: "INF000000999" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000999");
});

test("one agreed ISIN connects an exact alias across accounts", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: "account-with-new-statement",
    aliasKey: normalizedInstrumentAlias("Example Fund - Regular Growth"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const oldAccount = { ...portfolio, id: "account-with-old-statement" };
  const enriched = enrichHoldingIdentity(
    oldAccount,
    { companyName: "  Example Fund - Regular Growth ", quantity: 10, currency: "INR" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000001");
});

test("conflicting ISINs keep a cross-account alias restricted", () => {
  const base = {
    assetClass: portfolio.type,
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "INR",
    status: "CONFIRMED",
    ticker: null,
    schemeCode: null,
    exchange: null,
  };
  const resolutions = identityResolutionMap([
    { ...base, sourceScope: "account-1", isin: "INF000000001" },
    { ...base, sourceScope: "account-2", isin: "INF000000002" },
  ] as InstrumentIdentityResolution[]);
  const enriched = enrichHoldingIdentity(
    { ...portfolio, id: "account-3" },
    { companyName: "Example Fund", quantity: 10, currency: "INR" },
    resolutions,
  );
  assert.equal(enriched.isin, undefined);
});

test("cross-account ISIN connection never crosses asset class or currency", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: "account-1",
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "USD",
    status: "CONFIRMED",
    isin: "US0000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    { ...portfolio, id: "account-2" },
    { companyName: "Example Fund", quantity: 10, currency: "INR" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, undefined);
});

test("public NSE evidence supplies an exact missing equity ISIN", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [{ companyName: "BHARTI AIRTEL LTD.", quantity: 1, currency: "INR" }]]]),
    trades: [],
  });
  assert.equal(candidates[0].isin, "INE397D01024");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
  assert.match(candidates[0].evidenceId, /nseindia\.com/);
});

test("public CDSL evidence resolves the broker ONGC legal-name abbreviation", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-09-01", createdAt: new Date() }],
    holdings: new Map([["statement", [{
      companyName: "Oil & Natural Gas Corpn Ltd",
      quantity: 835,
      currency: "INR",
    }]]]),
    trades: [],
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].isin, "INE213A01029");
  assert.equal(candidates[0].ticker, "ONGC");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
  assert.match(candidates[0].evidenceId, /cdslindia\.com/);
});

test("public AMFI evidence preserves the exact plan and supplies scheme identity", () => {
  const candidates = collectIdentityCandidates({
    portfolios: [portfolio],
    snapshots: [{ id: "statement", portfolioId: portfolio.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [{ companyName: "HDFC FLEXI CAP FUND(G)-DIRECT PLAN", quantity: 1, currency: "INR" }]]]),
    trades: [],
  });
  assert.equal(candidates[0].isin, "INF179K01UT0");
  assert.equal(candidates[0].schemeCode, "118955");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
  assert.match(candidates[0].evidenceId, /amfiindia\.com/);
});

test("legacy Indian mutual-fund aliases resolve to exact AMFI plans", () => {
  const mutualFunds = { ...portfolio, id: "mf-account", type: "MUTUAL_FUND", currency: "INR" };
  const aliases = [
    ["BANDHAN TAX ADVT(ELSS) FUND(G)-DIRECT PLAN", "INF194K01Y29", "118473"],
    ["BANDHAN TAX ADVT(ELSS) FUND-REG(G)", "INF194K01292", "111569"],
    ["CANARA ROB EMERG EQUITIES FUND-REG(G)", "INF760K01167", "102920"],
    ["FRANKLIN INDIA EQUITY ADVANTAGE FUND(G)-DIRECT PLAN", "INF090I01IN1", "118510"],
    ["ICICI PRU INDIA OPP FUND(G)-DIRECT PLAN", "INF109KC1RH9", "145897"],
    ["ICICI PRU MULTI-ASSET FUND(G)", "INF109K01761", "101144"],
    ["NIPPON INDIA ETF NIFTY BEES", "INF204KB14I2", "140084"],
    ["SBI FLEXI CAP FUND-REG(G)", "INF200K01222", "103215"],
    ["UTI MEPUS", null, "101834"],
  ];
  const candidates = collectIdentityCandidates({
    portfolios: [mutualFunds],
    snapshots: [{ id: "mf-statement", portfolioId: mutualFunds.id, asOfDate: "2026-08-02", createdAt: new Date() }],
    holdings: new Map([["mf-statement", aliases.map(([companyName]) => ({
      companyName: companyName as string,
      quantity: 1,
      currency: "INR",
    }))]]),
    trades: [],
  });
  assert.deepEqual(
    candidates.map((candidate) => [candidate.displayName, candidate.isin, candidate.schemeCode]),
    aliases,
  );
});

test("public evidence requires an exact alias and INR asset-class match", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [
      { companyName: "Bharti Airtel", quantity: 1, currency: "INR" },
      { companyName: "BHARTI AIRTEL LTD.", quantity: 1, currency: "USD" },
    ]]]),
    trades: [],
  });
  assert.equal(candidates.length, 0);
});

test("broker-disclosed aliases resolve only after independent public verification", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const aliases = [
    ["ANTELOPUS SELAN", "INE818A01017"],
    ["BAJAJ CONSUMER", "INE933K01021"],
    ["BANCO PRODUCTS (INDIA) LTD.", "INE213C01025"],
    ["BANSAL WIRES", "INE0B9K01025"],
    ["COROMANDEL ENGINEERING COMPANY LTD.", "INE312J01012"],
    ["EIKO LIFESCIENCES LTD", "INE666Q01016"],
    ["EXPO ENGINERRING AND PROJECTS", "INE561D01025"],
    ["FINO PAYTECH LIMITED", "INE511I01011"],
    ["GREENPANEL", "INE08ZM01014"],
    ["KOTHARI FERMENTATION", "INE991B01010"],
    ["LEMONTREE HOTELS", "INE970X01018"],
    ["NETWORK 18 MEDIA & INVESTMENT LTD.", "INE870H01013"],
    ["PCBL LIMITED", "INE602A01031"],
    ["SEALMATIC INDIA LTD", "INE0O4601016"],
  ];
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-09-01", createdAt: new Date() }],
    holdings: new Map([["statement", aliases.map(([companyName]) => ({
      companyName,
      quantity: 1,
      currency: "INR",
    }))]]),
    trades: [],
  });
  assert.deepEqual(
    candidates.map((candidate) => [candidate.displayName, candidate.isin]),
    aliases,
  );
  assert.ok(candidates.every((candidate) => candidate.evidenceKind === "PUBLIC_REFERENCE"));
});

test("user-confirmed Banco India alias uses the publicly verified Banco Products ISIN", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-09-01", createdAt: new Date() }],
    holdings: new Map([["statement", [{ companyName: "BANCO INDIA", quantity: 1, currency: "INR" }]]]),
    trades: [],
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].isin, "INE213C01025");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
});

test("foreign listed shares resolve against their native investment currency", () => {
  const foreign = { ...portfolio, id: "foreign-account", type: "FOREIGN_STOCKS", currency: "INR" };
  const candidates = collectIdentityCandidates({
    portfolios: [foreign],
    snapshots: [{ id: "foreign-statement", portfolioId: foreign.id, asOfDate: "2026-08-13", createdAt: new Date() }],
    holdings: new Map([["foreign-statement", [
      { companyName: "ASML HOLDING N.V.", quantity: 1, currency: "INR", rawRowJson: { investmentCurrency: "USD" } },
      { companyName: "IFAST CORP LTD", quantity: 1, currency: "INR", rawRowJson: { investmentCurrency: "SGD" } },
      { companyName: "TAIWAN SEMICONDUCTOR MANUFACTURING COMPANY LTD.", quantity: 1, currency: "INR", rawRowJson: { investmentCurrency: "USD" } },
    ]]]),
    trades: [],
  });
  assert.deepEqual(
    candidates.map((candidate) => [candidate.displayName, candidate.isin]),
    [
      ["ASML HOLDING N.V.", "USN070592100"],
      ["IFAST CORP LTD", "SG1AF5000000"],
      ["TAIWAN SEMICONDUCTOR MANUFACTURING COMPANY LTD.", "US8740391003"],
    ],
  );
});

test("user-provided foreign fund share classes resolve after issuer verification", () => {
  const foreign = { ...portfolio, id: "foreign-funds", type: "FOREIGN_STOCKS", currency: "INR" };
  const aliases = [
    ["AMOVA SINGAPORE DIVIDEND EQUITY FUND", "SG9999003826", "SGD"],
    ["BGF WORLD TECHNOLOGY FUND- A2", "LU0056508442", "USD"],
    ["INVESCO QQQ TRUST SERIES 1 ETF", "US46090E1038", "USD"],
    ["INVESCO NASDAQ 100 ETF", "US46138G6492", "USD"],
    ["JUPITER GOLD & SILVER FUND L USD ACC", "IE00BYVJR809", "USD"],
    ["NINETY ONE GSF GLOBAL GOLD FUND", "LU0345780281", "USD"],
    ["PICTET CH PRECIOUS METALS FUND – PHYSICAL GOLD", "CH0104850497", "USD"],
    ["POLAR CAPITAL ARTIFICIAL INTELLIGENCE FUND", "IE0003BWGFN3", "USD"],
    ["VANGUARD FTSE ALL-WORLD UCITS ETF", "IE00BK5BQT80", "USD"],
  ];
  const candidates = collectIdentityCandidates({
    portfolios: [foreign],
    snapshots: [{ id: "fund-statement", portfolioId: foreign.id, asOfDate: "2026-08-13", createdAt: new Date() }],
    holdings: new Map([["fund-statement", aliases.map(([companyName, , currency]) => ({
      companyName,
      quantity: 1,
      currency: "INR",
      rawRowJson: { investmentCurrency: currency },
    }))]]),
    trades: [],
  });
  assert.deepEqual(
    candidates.map((candidate) => [candidate.displayName, candidate.isin]),
    aliases.map(([name, isin]) => [name, isin]),
  );
});

test("foreign public references reject a missing or different investment currency", () => {
  const foreign = { ...portfolio, id: "foreign-account", type: "FOREIGN_STOCKS", currency: "INR" };
  const candidates = collectIdentityCandidates({
    portfolios: [foreign],
    snapshots: [{ id: "foreign-statement", portfolioId: foreign.id, asOfDate: "2026-08-13", createdAt: new Date() }],
    holdings: new Map([["foreign-statement", [
      { companyName: "ASML HOLDING N.V.", quantity: 1, currency: "INR", rawRowJson: { investmentCurrency: "EUR" } },
      { companyName: "IFAST CORP LTD", quantity: 1, currency: "INR" },
    ]]]),
    trades: [],
  });
  assert.equal(candidates.length, 0);
});