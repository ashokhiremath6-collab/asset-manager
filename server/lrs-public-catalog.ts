import { normalizedInstrumentAlias } from "./instrument-identity";

export type LrsPublicSecurity = {
  aliases: string[];
  name: string;
  symbol: string;
  exchange: "NASDAQ" | "NYSE" | "SGX" | "LSE";
  nativeCurrency: "USD" | "SGD";
  securityType: "ORDINARY_SHARE" | "ADR" | "ETF";
  isin: string;
  evidenceUrl: string;
};

export type LrsFundResearch = {
  aliases: string[];
  message: string;
  statementOnly?: boolean;
  suggestedQuery?: string;
  evidenceDetails?: string;
  exact?: {
    provider: "YAHOO" | "FT_FUNDS";
    symbol: string;
    nativeCurrency: string;
    isin: string;
    name: string;
    evidenceUrl: string;
  };
};

const SECURITIES: LrsPublicSecurity[] = [
  { aliases: ["DBS BANK", "DBS GROUP HOLDINGS LTD", "DBS GROUP HOLDINGS LIMITED"], name: "DBS Group Holdings Ltd", symbol: "D05.SI", exchange: "SGX", nativeCurrency: "SGD", securityType: "ORDINARY_SHARE", isin: "SG1L01001701", evidenceUrl: "https://www.dbs.com/investors/stock-information/default.page" },
  { aliases: ["ADVANCED MICRO DEVICES INC", "ADVANCED MICRO DEVICES INC."], name: "Advanced Micro Devices, Inc.", symbol: "AMD", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US0079031078", evidenceUrl: "https://ir.amd.com/stock-data" },
  { aliases: ["ALPHABET INC CLASS A", "ALPHABET INC CLASS A.", "ALPHABET INC. CLASS A"], name: "Alphabet Inc. Class A", symbol: "GOOGL", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US02079K3059", evidenceUrl: "https://abc.xyz/investor/" },
  { aliases: ["AMAZON.COM INC", "AMAZON.COM INC.", "AMAZON COM INC"], name: "Amazon.com, Inc.", symbol: "AMZN", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US0231351067", evidenceUrl: "https://ir.aboutamazon.com/" },
  { aliases: ["APPLE INC", "APPLE INC."], name: "Apple Inc.", symbol: "AAPL", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US0378331005", evidenceUrl: "https://investor.apple.com/" },
  { aliases: ["APPLIED MATERIALS INC", "APPLIED MATERIALS INC."], name: "Applied Materials, Inc.", symbol: "AMAT", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US0382221051", evidenceUrl: "https://ir.appliedmaterials.com/" },
  { aliases: ["ASML HOLDING NV", "ASML HOLDING N.V."], name: "ASML Holding N.V. ADR", symbol: "ASML", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ADR", isin: "USN070592100", evidenceUrl: "https://www.asml.com/en/investors/shares" },
  { aliases: ["CROWDSTRIKE HOLDINGS INC-ORDINARY SHARES-CLASS A", "CROWDSTRIKE HOLDINGS INC CLASS A", "CROWDSTRIKE HOLDINGS INC."], name: "CrowdStrike Holdings, Inc. Class A", symbol: "CRWD", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US22788C1053", evidenceUrl: "https://ir.crowdstrike.com/" },
  { aliases: ["IFAST CORP LTD", "IFAST CORPORATION LTD", "IFAST CORPORATION LIMITED"], name: "iFAST Corporation Ltd", symbol: "AIY.SI", exchange: "SGX", nativeCurrency: "SGD", securityType: "ORDINARY_SHARE", isin: "SG1AF0000003", evidenceUrl: "https://www.ifastcorp.com/ifastcorp/investor-relations/index.tpl" },
  { aliases: ["INVESCO QQQ TRUST SERIES 1 ETF", "INVESCO QQQ TRUST SERIES 1", "INVESCO QQQ TRUST", "INVESCO NASDAQ 100 ETF"], name: "Invesco QQQ Trust, Series 1", symbol: "QQQ", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ETF", isin: "US46090E1038", evidenceUrl: "https://www.invesco.com/qqq-etf/en/about.html" },
  { aliases: ["VANGUARD FTSE ALL-WORLD UCITS ETF", "VANG FTSE ALL WORLD UCITS ETF", "VWRA"], name: "Vanguard FTSE All-World UCITS ETF USD Accumulation", symbol: "VWRA.L", exchange: "LSE", nativeCurrency: "USD", securityType: "ETF", isin: "IE00BK5BQT80", evidenceUrl: "https://www.ie.vanguard/products/etf/equity/9679/ftse-all-world-ucits-etf-usd-accumulating" },
  { aliases: ["META PLATFORMS INC", "META PLATFORMS INC.", "META PLATFORMS INC CLASS A"], name: "Meta Platforms, Inc. Class A", symbol: "META", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US30303M1027", evidenceUrl: "https://investor.atmeta.com/" },
  { aliases: ["NVIDIA CORPORATION", "NVIDIA CORP", "NVIDIA CORP."], name: "NVIDIA Corporation", symbol: "NVDA", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "US67066G1040", evidenceUrl: "https://investor.nvidia.com/" },
  { aliases: ["TAIWAN SEMICONDUCTOR MANUFACTURING COMPANY LTD", "TAIWAN SEMICONDUCTOR MANUFACTURING COMPANY LTD.", "TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD"], name: "Taiwan Semiconductor Manufacturing Co. ADR", symbol: "TSM", exchange: "NYSE", nativeCurrency: "USD", securityType: "ADR", isin: "US8740391003", evidenceUrl: "https://investor.tsmc.com/english/shareholder-services/adr-information" },
  { aliases: ["IREN LIMITED", "IREN LTD"], name: "IREN Limited", symbol: "IREN", exchange: "NASDAQ", nativeCurrency: "USD", securityType: "ORDINARY_SHARE", isin: "AU0000185993", evidenceUrl: "https://iren.com/investors" },
];

const byAlias = new Map<string, LrsPublicSecurity>();
for (const security of SECURITIES) {
  for (const alias of security.aliases) byAlias.set(normalizedInstrumentAlias(alias), security);
}

const FUND_RESEARCH: LrsFundResearch[] = [
  {
    aliases: ["JUPITER GOLD & SILVER FUND L USD ACC"],
    message: "Exact public L USD Acc share class found (ISIN IE00BYVJR916).",
    exact: {
      provider: "YAHOO",
      symbol: "0P00017J97",
      nativeCurrency: "USD",
      isin: "IE00BYVJR916",
      name: "Jupiter Gold & Silver L USD Acc",
      evidenceUrl: "https://www.jupiteram.com/uk/en/professional/funds/jupiter-gold-silver-fund/",
    },
  },
  {
    aliases: ["BGF WORLD TECHNOLOGY FUND- A2", "BGF WORLD TECHNOLOGY FUND A2"],
    message: "DBS evidence identifies the USD Accumulating A2 share class (ISIN LU0056508442).",
    suggestedQuery: "LU0056508442",
    evidenceDetails: "ISIN LU0056508442 · USD · Accumulating (A2)",
    exact: {
      provider: "FT_FUNDS",
      symbol: "LU0056508442:USD",
      nativeCurrency: "USD",
      isin: "LU0056508442",
      name: "BlackRock Global Funds - World Technology Fund A2",
      evidenceUrl: "https://www.blackrock.com/sg/en/products/228082/blackrock-world-technology-a2-usd-fund",
    },
  },
  {
    aliases: ["AMOVA SINGAPORE DIVIDEND EQUITY FUND"],
    message: "DBS evidence identifies the SGD monthly cash-payout class (ISIN SG9999003826).",
    suggestedQuery: "SG9999003826",
    evidenceDetails: "ISIN SG9999003826 · SGD · Monthly cash payout",
    exact: {
      provider: "YAHOO",
      symbol: "0P00006O9U.SI",
      nativeCurrency: "SGD",
      isin: "SG9999003826",
      name: "Amova Singapore Dividend Equity Fund — SGD Monthly Cash Payout",
      evidenceUrl: "https://www.dbs.com.sg/personal/investments/unit-trusts/default.page",
    },
  },
  {
    aliases: ["NINETY ONE GSF GLOBAL GOLD FUND"],
    message: "DBS evidence identifies the USD Accumulating A share class (ISIN LU0345780281).",
    suggestedQuery: "LU0345780281",
    evidenceDetails: "ISIN LU0345780281 · USD · Accumulating (A)",
    exact: {
      provider: "FT_FUNDS",
      symbol: "LU0345780281:USD",
      nativeCurrency: "USD",
      isin: "LU0345780281",
      name: "Ninety One Global Strategy Fund - Global Gold Fund A Acc USD",
      evidenceUrl: "https://ninetyone.com/en/international/funds-strategies/funds/global-gold-a-acc-usd-lu0345780281",
    },
  },
  {
    aliases: ["PICTET CH PRECIOUS METALS FUND – PHYSICAL GOLD", "PICTET CH PRECIOUS METALS FUND - PHYSICAL GOLD"],
    message: "DBS evidence identifies the USD Cash Payout P share class, but no supported daily provider currently returns this exact ISIN.",
    statementOnly: true,
    suggestedQuery: "CH0104850497",
    evidenceDetails: "ISIN CH0104850497 · USD · Cash payout (P) · Statement pricing retained",
  },
  {
    aliases: ["POLAR CAPITAL ARTIFICIAL INTELLIGENCE FUND"],
    message: "DBS evidence identifies the USD Accumulating RX share class (ISIN IE0003BWGFN3).",
    suggestedQuery: "IE0003BWGFN3",
    evidenceDetails: "ISIN IE0003BWGFN3 · USD · Accumulating (RX)",
    exact: {
      provider: "YAHOO",
      symbol: "0P0001UCFV",
      nativeCurrency: "USD",
      isin: "IE0003BWGFN3",
      name: "Polar Capital Funds PLC - Artificial Intelligence Fund RX Acc",
      evidenceUrl: "https://www.polarcapital.co.uk/uk/professional/Funds/Artificial-Intelligence-Fund/",
    },
  },
];

const fundByAlias = new Map<string, LrsFundResearch>();
for (const research of FUND_RESEARCH) {
  for (const alias of research.aliases) fundByAlias.set(normalizedInstrumentAlias(alias), research);
}

export function findExactLrsPublicSecurity(name: string | null | undefined): LrsPublicSecurity | null {
  return byAlias.get(normalizedInstrumentAlias(name || "")) || null;
}

export function lrsPublicSecurityCatalog(): readonly LrsPublicSecurity[] {
  return SECURITIES;
}

export function findLrsFundResearch(name: string | null | undefined): LrsFundResearch | null {
  return fundByAlias.get(normalizedInstrumentAlias(name || "")) || null;
}