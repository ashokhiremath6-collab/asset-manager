import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalIndianSecurityName,
  parseBseEquityMaster,
  parseCsvLine,
  parseNseEquityMaster,
  resolveIndianListedSecurity,
} from "./india-security-master";

test("canonical Indian security names normalize legal suffixes and punctuation", () => {
  assert.equal(
    canonicalIndianSecurityName("HDFC Bank Ltd."),
    canonicalIndianSecurityName("HDFC BANK LIMITED"),
  );
  assert.equal(
    canonicalIndianSecurityName("Johnson & Johnson Limited"),
    canonicalIndianSecurityName("Johnson and Johnson Ltd"),
  );
});

test("NSE equity master parser supports quoted company names", () => {
  const csv = [
    "SYMBOL,NAME OF COMPANY, SERIES,DATE OF LISTING,PAID UP VALUE,MARKET LOT,ISIN NUMBER,FACE VALUE",
    'EXAMPLE,\"Example, Industries Limited\",EQ,01-JAN-2000,10,1,INE000A01001,10',
  ].join("\n");
  assert.deepEqual(parseCsvLine('EXAMPLE,\"Example, Industries Limited\",EQ'), [
    "EXAMPLE", "Example, Industries Limited", "EQ",
  ]);
  assert.deepEqual(parseNseEquityMaster(csv)[0], {
    symbol: "EXAMPLE",
    aliases: ["EXAMPLE"],
    companyName: "Example, Industries Limited",
    series: "EQ",
    isin: "INE000A01001",
    exchange: "NSE",
    sourceUrl: "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
  });
});

test("BSE equity master parser retains only ordinary active equity identities", () => {
  assert.deepEqual(parseBseEquityMaster([{
    SCRIP_CD: "543782",
    Scrip_Name: "Sealmatic India Ltd",
    Issuer_Name: "Sealmatic India Limited",
    ISIN_NUMBER: "INE0O4601016",
    GROUP: "M",
    Segment: "Equity",
  }])[0], {
    symbol: "543782",
    aliases: ["", "Sealmatic India Ltd", "Sealmatic India Limited"].filter(Boolean),
    companyName: "Sealmatic India Limited",
    series: "M",
    isin: "INE0O4601016",
    exchange: "BSE",
    sourceUrl: "https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active",
  });
});

test("public security resolution requires one unambiguous ISIN", () => {
  const securities = [
    { symbol: "HDFCBANK", aliases: ["HDFCBANK"], companyName: "HDFC Bank Limited", series: "EQ", isin: "INE040A01034", exchange: "NSE", sourceUrl: "nse" },
  ];
  assert.equal(resolveIndianListedSecurity("HDFC Bank Ltd.", securities)?.isin, "INE040A01034");
  assert.equal(resolveIndianListedSecurity("HDFCBANK", securities)?.isin, "INE040A01034");
  assert.equal(resolveIndianListedSecurity("Some Other Bank", securities), null);
  assert.equal(resolveIndianListedSecurity("HDFC", [
    { symbol: "HDFC", aliases: ["HDFC"], companyName: "HDFC Limited", series: "EQ", isin: "INE001A01036", exchange: "NSE", sourceUrl: "nse" },
    { symbol: "HDFC", aliases: ["HDFC"], companyName: "HDFC Limited", series: "BE", isin: "INE999A01011", exchange: "NSE", sourceUrl: "nse" },
  ]), null);
});

test("public security resolution supports exact exchange aliases and unique shortened names", () => {
  const securities = [
    { symbol: "500490", aliases: ["BAJAJCON", "Bajaj Consumer Care Ltd"], companyName: "Bajaj Consumer Care Limited", series: "A", isin: "INE933K01021", exchange: "BSE" as const, sourceUrl: "bse" },
    { symbol: "543782", aliases: ["SEALMATIC", "Sealmatic India Ltd"], companyName: "Sealmatic India Limited", series: "M", isin: "INE0O4601016", exchange: "BSE" as const, sourceUrl: "bse" },
    { symbol: "NETWORK18", aliases: ["NETWORK18"], companyName: "Network18 Media & Investments Limited", series: "EQ", isin: "INE870H01013", exchange: "NSE" as const, sourceUrl: "nse" },
  ];
  assert.equal(resolveIndianListedSecurity("Bajaj Consumer", securities)?.isin, "INE933K01021");
  assert.equal(resolveIndianListedSecurity("Sealmatic", securities)?.isin, "INE0O4601016");
  assert.equal(resolveIndianListedSecurity("Network 18 Media & Investment Ltd.", securities)?.isin, "INE870H01013");
});

test("exact names win over broader token matches and bounded public-name typos resolve", () => {
  const securities = [
    { symbol: "SOUTHBANK", aliases: ["SOUTHBANK"], companyName: "The South Indian Bank Limited", series: "EQ", isin: "INE683A01023", exchange: "NSE" as const, sourceUrl: "nse" },
    { symbol: "INDIANB", aliases: ["INDIANB"], companyName: "Indian Bank", series: "EQ", isin: "INE562A01011", exchange: "NSE" as const, sourceUrl: "nse" },
    { symbol: "526614", aliases: ["EXPOGAS"], companyName: "Expo Engineering and Projects Limited", series: "B", isin: "INE561D01025", exchange: "BSE" as const, sourceUrl: "bse" },
    { symbol: "ANTELOPUS", aliases: ["ANTELOPUS"], companyName: "Antelopus Selan Energy Limited", series: "EQ", isin: "INE818A01017", exchange: "NSE" as const, sourceUrl: "nse" },
  ];
  assert.equal(resolveIndianListedSecurity("The South Indian Bank Ltd.", securities)?.isin, "INE683A01023");
  assert.equal(resolveIndianListedSecurity("Expo Enginerring and Projects", securities)?.isin, "INE561D01025");
  assert.equal(resolveIndianListedSecurity("Antelopus Selan Technology Ltd", securities)?.isin, "INE818A01017");
});