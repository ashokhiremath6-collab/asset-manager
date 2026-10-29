test("exact security identifiers outrank spelling and reject contradictory canonical links", () => {
  const holding = { companyName: "Wrong imported company label", isin: "INE120A01034", ticker: "CARBORUNDUM" };
  assert.equal(resolveApprovedQuoteSymbol(holding, null, "India"), "CARBORUNIV.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "listed", normalizedIsin: "INE818A01017", providerTicker: "ANTELOPUS.NS", market: "India",
  }, "India"), undefined);
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "listed", normalizedIsin: "INE120A01034", providerTicker: "CARBORUNDUM.NS", exchange: "NSE",
  }, "India", new Map([["INE120A01034", "CARBORUNIV.NS"]])), "CARBORUNIV.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, { status: "private" }, "India"), undefined);
});

test("new Indian ISINs resolve through the verified exchange directory without per-stock code", () => {
  const official = new Map([["INE999Z01019", "EXAMPLE.NS"]]);
  const holding = { isin: "INE999Z01019", ticker: "WRONG", companyName: "Carborundum Universal Ltd" };
  assert.equal(resolveApprovedQuoteSymbol(holding, null, "India", official), "EXAMPLE.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, null, "India", new Map()), undefined);
  assert.equal(resolveVerifiedQuoteSymbol(holding), undefined);
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "private", normalizedIsin: holding.isin,
  }, "India", official), undefined);
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "listed", normalizedIsin: "INE120A01034", providerTicker: "CARBORUNIV.NS",
  }, "India", official), undefined);
});
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompanyTickerMap,
  convertQuotePrice,
  isLiveQuoteEligibleHolding,
  normalizeQuoteCompanyName,
  resolveApprovedQuoteSymbol,
  resolveQuoteSymbol,
  resolveVerifiedQuoteSymbol,
} from "./live-quote-symbol";

test("manual LRS values and removal claims never receive a live quote overlay", () => {
  const listed = { companyName: "Apple", ticker: "AAPL", quantity: 10, currency: "USD" };
  assert.equal(isLiveQuoteEligibleHolding(listed, "FOREIGN_STOCKS"), true);
  assert.equal(isLiveQuoteEligibleHolding({
    ...listed, rawRowJson: { pricingProvenance: "MANUAL" },
  }, "FOREIGN_STOCKS"), false);
  assert.equal(isLiveQuoteEligibleHolding({
    ...listed, __lrsRemovalTombstone: true,
  }, "FOREIGN_STOCKS"), false);
  assert.equal(isLiveQuoteEligibleHolding({
    ...listed, correction: { correctedFields: ["currentValue", "marketPrice"] },
  }, "FOREIGN_STOCKS"), false);
});

test("normalizes common imported company-name variations", () => {
  assert.equal(
    normalizeQuoteCompanyName("Cholamandalam Investment & Finance Company Ltd."),
    "cholamandalam investment and finance company",
  );
  assert.equal(normalizeQuoteCompanyName("Lemon Tree Hotels Limited"), "lemon tree hotels");
});

test("Triveni issuers resolve independently through exact curated identities", () => {
  assert.equal(resolveApprovedQuoteSymbol({
    companyName: "TRIVENI POWER TRANSM", ticker: "TRIVENI", isin: "INE2WKE01011",
  }, { status: "listed", providerTicker: "TRIVENI", normalizedIsin: "INE256C01024", market: "India" }, "India"), "TRIVENIPT.NS");
  assert.equal(resolveApprovedQuoteSymbol({
    companyName: "Triveni Engineering & Industries Ltd.", quantity: 10,
  }, { status: "listed", providerTicker: "TRIVENI", market: "India" }, "India"), "TRIVENI.NS");
  assert.equal(resolveApprovedQuoteSymbol({
    companyName: "Triveni Power Transmission Ltd", ticker: "TRIVENIPT",
    isin: "INE2WKE01011", quantity: 10,
  }, null, "India"), "TRIVENIPT.NS");
  assert.equal(resolveVerifiedQuoteSymbol({ isin: "INE256C01024" }), "TRIVENI.NS");
  assert.equal(resolveApprovedQuoteSymbol({ isin: "INE2WKE01011" },
    { status: "private" }, "India"), undefined);
});

test("corporate cost overlays allow quotes but explicit valuation edits remain protected", () => {
  const holding = { quantity: 10, correction: {
    correctedFields: ["purchaseValue", "currentValue", "marketPrice"],
    quoteProtectedFields: ["purchaseValue"],
  } };
  assert.equal(isLiveQuoteEligibleHolding(holding, "DIRECT_EQUITY"), true);
  assert.equal(isLiveQuoteEligibleHolding({ ...holding, correction: {
    ...holding.correction, quoteProtectedFields: ["purchaseValue", "marketPrice"],
  } }, "DIRECT_EQUITY"), false);
});

test("HEG's verified symbol change uses HEGAM without rewriting the holding", () => {
  const holding = { companyName: "HEG Ltd.", isin: "INE545A01024", ticker: "HEG.NS" };
  assert.equal(resolveVerifiedQuoteSymbol(holding), "HEGAM.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "listed", providerTicker: "HEG.NS", market: "India",
  }), "HEGAM.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "listed", providerTicker: "HEGAM.NS", market: "India",
  }), "HEGAM.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "private", providerTicker: "HEG.NS", market: "India",
  }), undefined);
});

test("Carborundum broker abbreviations resolve to the verified NSE symbol without rewriting evidence", () => {
  const holding = {
    companyName: "CARBORUNDUM UNIVERSA",
    isin: "INE120A01034",
    ticker: "CARBORUNDUM",
    quantity: 3000,
    marketPrice: null,
  };
  const original = structuredClone(holding);
  assert.equal(resolveVerifiedQuoteSymbol(holding), "CARBORUNIV.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, null, "India"), "CARBORUNIV.NS");
  assert.equal(resolveVerifiedQuoteSymbol({ isin: "INE120A01034", ticker: "CARBORUNDUM" }), "CARBORUNIV.NS");
  assert.equal(resolveVerifiedQuoteSymbol({ companyName: "Carborundum Universal Limited" }), "CARBORUNIV.NS");
  assert.equal(resolveApprovedQuoteSymbol(holding, {
    status: "private", providerTicker: "CARBORUNDUM.NS",
  }, "India"), undefined);
  assert.deepEqual(holding, original);
});

test("an official ISIN match updates only an approved NSE listing", () => {
  const official = new Map([["INE545A01024", "HEGAM.NS"], ["INE213C01025", "BANCOINDIA.NS"]]);
  assert.equal(resolveApprovedQuoteSymbol(
    { isin: "INE545A01024", ticker: "HEG.NS" },
    { status: "listed", normalizedIsin: "INE545A01024", providerTicker: "HEG.NS", exchange: "NSE" },
    "India", official,
  ), "HEGAM.NS");
  assert.equal(resolveApprovedQuoteSymbol(
    { isin: "INE545A01024" },
    { status: "listed", normalizedIsin: "INE213C01025", providerTicker: "BANCOINDIA.NS", exchange: "NSE" },
    "India", official,
  ), undefined);
  assert.equal(resolveApprovedQuoteSymbol(
    { isin: "INE545A01024" },
    { status: "private", normalizedIsin: "INE545A01024", providerTicker: "HEG.NS" },
    "India", official,
  ), undefined);
  assert.equal(resolveApprovedQuoteSymbol(
    { isin: "INE545A01024" },
    { status: "listed", providerTicker: "BANCOINDIA.NS", exchange: "NSE" },
    "India", official,
  ), "BANCOINDIA.NS");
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
  assert.equal(resolveQuoteSymbol({ companyName: "Ihkal Ltd" }, map, "India"), "HIKAL.NS");
});

test("resolves audited production Indian holdings to exact exchange symbols", () => {
  const companyTickers = buildCompanyTickerMap([]);
  const cases = [
    ["Adani Ports And Spec", "INE742F01042", "ADANIPORTS.NS"],
    ["Excel Industries Ltd.", null, "EXCELINDUS.NS"],
    ["Sealmatic India Ltd", null, "SEALMATIC.BO"],
    ["Oil and Natural Gas", "INE213A01029", "ONGC.NS"],
    ["Tata Motors Pass Veh", "INE155A01022", "TMPV.NS"],
    ["Jyoti Structures Ltd.", null, "JYOTISTRUC.NS"],
  ] as const;
  for (const [companyName, isin, expected] of cases) {
    assert.equal(resolveQuoteSymbol({ companyName, isin }, companyTickers, "India"), expected);
  }
  assert.equal(resolveQuoteSymbol({ companyName: "Jagruti Rehab Centre" }, companyTickers, "India"), undefined);
});

test("common imported Nifty stock labels resolve to live quote symbols", () => {
  const expected = new Map([
    ["Infosys Ltd", "INFY.NS"],
    ["Cipla Ltd", "CIPLA.NS"],
    ["Adani Enterprises Ltd.", "ADANIENT.NS"],
    ["Nestle India Ltd.", "NESTLEIND.NS"],
    ["Dr. Reddys Laboratories Ltd.", "DRREDDY.NS"],
    ["SBI Life Insurance Company Ltd", "SBILIFE.NS"],
    ["Max Healthcare Institute Ltd", "MAXHEALTH.NS"],
    ["HDFC Life Insurance Ltd", "HDFCLIFE.NS"],
    ["Reliance Industries Ltd.", "RELIANCE.NS"],
    ["JSW Steel Ltd.", "JSWSTEEL.NS"],
  ]);

  for (const [companyName, symbol] of expected) {
    assert.equal(resolveVerifiedQuoteSymbol({ companyName, quantity: 1 }), symbol, companyName);
  }
});

test("maps only confirmed post-merger HDFC Ltd purchases to HDFC Bank", () => {
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "HDFC Ltd.",
    purchaseDate: "17-Aug-2026",
    quantity: 275,
  }), "HDFCBANK.NS");
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "HDFC Limited",
    purchaseDate: "2026-08-17",
    quantity: 275,
  }), "HDFCBANK.NS");
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "HDFC Ltd.",
    purchaseDate: "30-Jun-2023",
    quantity: 275,
  }), undefined);
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "HDFC Ltd.",
    quantity: 275,
  }), undefined);
});

test("every stale listed name from the production screenshots resolves deterministically", () => {
  const companyTickers = buildCompanyTickerMap([]);
  const cases: Array<[string, string]> = [
    ["Adani Ports And Spec", "ADANIPORTS.NS"],
    ["Antelopus Selan", "ANTELOPUS.NS"],
    ["Artemis Medicare Services Ltd.", "ARTEMISMED.NS"],
    ["Bajaj Auto Ltd", "BAJAJ-AUTO.NS"],
    ["Bajaj Consumer", "BAJAJCON.NS"],
    ["Coal India Ltd", "COALINDIA.NS"],
    ["Coromandel Engineering Company Ltd.", "COROENGG.BO"],
    ["Eicher Motors Ltd.", "EICHERMOT.NS"],
    ["Excel Industries", "EXCELINDUS.NS"],
    ["Excel Industries Ltd.", "EXCELINDUS.NS"],
    ["Grasim Industries Ltd", "GRASIM.NS"],
    ["Greenpanel", "GREENPANEL.NS"],
    ["Greenpanel Industries Ltd.", "GREENPANEL.NS"],
    ["Hcl Technologies Ltd", "HCLTECH.NS"],
    ["Hindalco Industries", "HINDALCO.NS"],
    ["Hindustan Unilever Ltd", "HINDUNILVR.NS"],
    ["ITC Ltd.", "ITC.NS"],
    ["K P Energy Ltd.", "KPEL.NS"],
    ["KPI Green Energy", "KPIGREEN.NS"],
    ["Kothari Fermentation", "507474.BO"],
    ["Cenlub Industries Ltd", "CENLUB.BO"],
    ["Meesho", "MEESHO.NS"],
    ["NTPC Ltd", "NTPC.NS"],
    ["Oil and Natural Gas", "ONGC.NS"],
    ["Permanent Magnets", "PERMAGN.BO"],
    ["Power Grid Corporati", "POWERGRID.NS"],
    ["Sealmatic", "SEALMATIC.BO"],
    ["Sealmatic India Ltd", "SEALMATIC.BO"],
    ["Tata Consumer Products", "TATACONSUM.NS"],
    ["Tata Motors Pass Veh", "TMPV.NS"],
    ["Tata Steel Ltd", "TATASTEEL.NS"],
    ["Tech Mahindra Ltd", "TECHM.NS"],
    ["Titan Company Limited", "TITAN.NS"],
    ["Trent Ltd", "TRENT.NS"],
    ["Ultratech Cement Ltd", "ULTRACEMCO.NS"],
    ["Varroc Engineering Ltd.", "VARROC.NS"],
    ["Wipro Ltd.", "WIPRO.NS"],
  ];
  for (const [companyName, expected] of cases) {
    assert.equal(resolveQuoteSymbol({ companyName }, companyTickers, "India"), expected, companyName);
  }
  assert.equal(resolveQuoteSymbol({ companyName: "Jagruti Rehab Centre" }, companyTickers, "India"), undefined);
});

test("new verified holdings resolve exactly before canonical database bootstrap", () => {
  const cases = [
    [{ companyName: "KPI Green Energy" }, "KPIGREEN.NS"],
    [{ companyName: "K P Energy Ltd." }, "KPEL.NS"],
    [{ companyName: "Cenlub Industries Ltd" }, "CENLUB.BO"],
    [{ companyName: "Meesho" }, "MEESHO.NS"],
    [{ companyName: "Wrong Name", isin: "INE0VDM01015" }, "MEESHO.NS"],
  ] as const;
  for (const [holding, expected] of cases) {
    assert.equal(resolveVerifiedQuoteSymbol(holding), expected);
  }
  assert.equal(resolveVerifiedQuoteSymbol({ companyName: "Unknown Asset" }), undefined);
});

test("resolves DBS direct-equity issuers without treating structured notes as shares", () => {
  const equityEvidence = {
    sourceKind: "dbs-investment-statement",
    statementClassification: "Equity",
  };
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "Ordinary Share, Issuer: Meta Platforms Inc; Custodian: Bank of New York",
    rawRowJson: { ...equityEvidence, ISIN: "US30303M1027", securityCode: "META UW" },
  }), "META");
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "Ordinary Share, Issuer: Advanced Micro Devices Inc; Custodian: Bank of New York",
    rawRowJson: { ...equityEvidence, ISIN: "US0079031078", securityCode: "AMD UQ" },
  }), "AMD");
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "Participation Certificate, Issuer: ASML Holding NV, (ASML UW); Custodian: Bank of New York",
    rawRowJson: { ...equityEvidence, ISIN: "USN070592100", securityCode: "ASML UW" },
  }), "ASML");
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "Participation Certificate, Issuer: Taiwan Semiconductor Manufacturing Co Ltd, (TSM UN); Custodian: Bank of New York",
    rawRowJson: { ...equityEvidence, ISIN: "US8740391003", securityCode: "TSM UN" },
  }), "TSM");
  for (const [companyName, ISIN, expected] of [
    ["Ordinary Share, Issuer: Apple Inc; Custodian: Bank of New York", "US0378331005", "AAPL"],
    ["Ordinary Share, Issuer: Amazon.com Inc; Custodian: Bank of New York", "US0231351067", "AMZN"],
    ["Ordinary Share, Issuer: Applied Materials Inc; Custodian: Bank of New York", "US0382221051", "AMAT"],
  ]) {
    assert.equal(resolveVerifiedQuoteSymbol({
      companyName,
      rawRowJson: { ...equityEvidence, ISIN },
    }), expected);
  }
  assert.equal(resolveVerifiedQuoteSymbol({
    companyName: "ELN (Fixed Coupon Note), Undrly: CRWD UQ",
    rawRowJson: {
      sourceKind: "dbs-investment-statement",
      statementClassification: "Structured Products",
    },
  }), undefined);
});

test("a listed security without a provider ticker may use the curated fallback", () => {
  const holding = {
    companyName: "Ordinary Share, Issuer: Meta Platforms Inc., Custodian: Bank of New York",
    rawRowJson: {
      sourceKind: "dbs-investment-statement",
      statementClassification: "Equity",
    },
  };
  assert.equal(resolveApprovedQuoteSymbol(
    holding,
    { status: "listed", providerTicker: null, market: "United States" },
    "Global",
  ), "META");
  assert.equal(resolveApprovedQuoteSymbol(
    holding,
    { status: "unlisted", providerTicker: null, market: "United States" },
    "Global",
  ), undefined);
});

test("resolves exact international mutual-fund share classes", () => {
  const map = buildCompanyTickerMap([]);
  assert.equal(
    resolveQuoteSymbol({ companyName: "Amova Singapore Dividend Equity Fund", isin: "SG9999003826" }, map, "Global"),
    "0P00006O9U.SI",
  );
  assert.equal(
    resolveQuoteSymbol({ companyName: "BGF World Technology Fund- A2", isin: "LU0056508442" }, map, "Global"),
    "LU0056508442-USD.LU",
  );
  assert.equal(
    resolveQuoteSymbol({ companyName: "Jupiter Gold & Silver Fund L USD Acc", isin: "IE00BYVJR809" }, map, "Global"),
    "0P00017J97",
  );
  assert.equal(
    resolveQuoteSymbol({ companyName: "Ninety One GSF Global Gold Fund", isin: "LU0345780281" }, map, "Global"),
    "0P00009X62",
  );
  assert.equal(
    resolveQuoteSymbol({ companyName: "Pictet CH Precious Metals Fund – Physical Gold", isin: "CH0104850497" }, map, "Global"),
    "0P0000OOF7",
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

test("verified public references override an incorrect imported company alias", () => {
  const map = buildCompanyTickerMap([{ name: "Ihkal Ltd", ticker: "IHKAL.BO" }]);
  assert.equal(resolveQuoteSymbol({ companyName: "Ihkal Ltd" }, map, "India"), "HIKAL.NS");
});

test("resolves a public ISIN before using the holding name", () => {
  const map = buildCompanyTickerMap([]);
  assert.equal(
    resolveQuoteSymbol({ companyName: "Misspelled Security", isin: "US22788C1053" }, map, "United States"),
    "CRWD",
  );
  const indianIsins: Array<[string, string]> = [
    ["INE238A01034", "AXISBANK.NS"],
    ["INE296A01032", "BAJFINANCE.NS"],
    ["INE918I01026", "BAJAJFINSV.NS"],
    ["INE090A01021", "ICICIBANK.NS"],
    ["INE095A01012", "INDUSINDBK.NS"],
    ["INE721A01047", "SHRIRAMFIN.NS"],
    ["INE542W01025", "KPIGREEN.NS"],
    ["INE127T01021", "KPEL.NS"],
    ["INE627F01011", "CENLUB.BO"],
    ["INE0VDM01015", "MEESHO.NS"],
  ];
  for (const [isin, symbol] of indianIsins) {
    assert.equal(resolveQuoteSymbol({ companyName: "Imported Name", isin }, map, "India"), symbol);
  }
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
    isLiveQuoteEligibleHolding({ companyName: "K US EQUITIES FUND-II", quantity: 1 }, "FOREIGN_STOCKS"),
    false,
  );
  assert.equal(
    isLiveQuoteEligibleHolding({ companyName: "Invesco NASDAQ 100 ETF", quantity: 1 }, "FOREIGN_STOCKS"),
    true,
  );
});

test("never live-prices non-equity rows durably classified from a DBS statement", () => {
  assert.equal(isLiveQuoteEligibleHolding({
    companyName: "A listed-looking fund",
    quantity: 1,
    rawRowJson: { sourceKind: "dbs-investment-statement", statementClassification: "Alternatives Fund" },
  }, "FOREIGN_STOCKS"), false);
  assert.equal(isLiveQuoteEligibleHolding({
    companyName: "Example Listed Equity",
    quantity: 1,
    rawRowJson: { sourceKind: "dbs-investment-statement", statementClassification: "Equity" },
  }, "FOREIGN_STOCKS"), true);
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