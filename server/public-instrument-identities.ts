export type PublicInstrumentIdentity = {
  assetClass: "DIRECT_EQUITY" | "MUTUAL_FUND";
  alias: string;
  isin: string;
  schemeCode?: string;
  sourceUrl: string;
};

const NSE_EQUITY_SOURCE = "https://archives.nseindia.com/content/equities/EQUITY_L.csv";
const AMFI_NAV_SOURCE = "https://portal.amfiindia.com/spages/NAVAll.txt";
const ANTELOPUS_SOURCE = "https://www.geojit.com/equity-detail/antelopus-selan-energy-ltd/530075/4822";
const BANCO_PRODUCTS_SOURCE = "https://www.arihantcapital.com/company-information/company-information/991";
const EIKO_SOURCE = "https://www.eikolifesciences.com/html/corporate_governance_report/Integrated%20Corporate%20Governance%20Report-%2031.03.2025.html";
const FINO_PAYTECH_SOURCE = "https://unlistedshares.co.in/FINO%20PAYTECH";
const SEALMATIC_SOURCE = "https://economictimes.indiatimes.com/sealmatic-india-ltd/infocompanylisting/companyid-2105454.cms";

const references: PublicInstrumentIdentity[] = [
  { assetClass: "DIRECT_EQUITY", alias: "AEROFLEX INDUSTRIES LTD", isin: "INE024001021", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ANTELOPUS SELAN", isin: "INE818A01017", sourceUrl: ANTELOPUS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ANTELOPUS SELAN TECHNOLOGY LTD", isin: "INE818A01017", sourceUrl: ANTELOPUS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ARTEMIS MEDICARE SERVICES LTD.", isin: "INE025R01021", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BANCO INDIA", isin: "INE213C01025", sourceUrl: BANCO_PRODUCTS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BANCO PRODUCTS (INDIA) LTD.", isin: "INE213C01025", sourceUrl: BANCO_PRODUCTS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BHARTI AIRTEL LTD.", isin: "INE397D01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BOROSIL LTD", isin: "INE02PY01013", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CHOLAMANDALAM FINANCIAL HOLDINGS LTD.", isin: "INE149A01033", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CHOLAMANDALAM INVESTMENT & FINANCE COMPANY LTD", isin: "INE121A01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CORDS CABLE INDUSTRIES LTD.", isin: "INE792I01017", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "DR AGARWALS EYE HOSPITAL LTD.", isin: "INE934C01018", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ELECTROTHERM (INDIA) LTD.", isin: "INE822G01016", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EIKO LIFESCIENCES LTD", isin: "INE666Q01016", sourceUrl: EIKO_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ENTERO HEALTHCARE SOLUTIONS LTD", isin: "INE010601016", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EXCEL INDUSTRIES", isin: "INE369A01029", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EXCEL INDUSTRIES LTD.", isin: "INE369A01029", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "FAZE THREE LTD.", isin: "INE963C01033", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "FINO PAYTECH LIMITED", isin: "INE511I01011", sourceUrl: FINO_PAYTECH_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "GMR AIRPORTS LIMITED", isin: "INE776C01039", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "GREENPANEL INDUSTRIES LTD.", isin: "INE08ZM01014", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "HEG LTD.", isin: "INE545A01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "HIKAL LTD", isin: "INE475B01022", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "HIKAL LTD.", isin: "INE475B01022", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "HINDUSTAN CONSTRUCTION COMPANY LTD.", isin: "INE549A01026", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "IOL CHEMICALS & PHARMACEUTICALS LTD.", isin: "INE485C01029", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ITC HOTELS LTD", isin: "INE379A01028", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "JYOTI STRUCTURES LTD.", isin: "INE197A01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "KSB LTD.", isin: "INE999A01023", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "KSR FOOTWEAR LTD", isin: "INE1SPP01016", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "NBCC (INDIA) LTD.", isin: "INE095N01031", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "PATEL ENGINEERING LTD.", isin: "INE244B01030", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "PERMANENT MAGNETS", isin: "INE418E01018", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SG MART LTD", isin: "INE385F01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SEALMATIC", isin: "INE0O4601016", sourceUrl: SEALMATIC_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SEALMATIC INDIA LTD", isin: "INE0O4601016", sourceUrl: SEALMATIC_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SHIVALIK BIMETAL CONTROLS LTD.", isin: "INE386D01027", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SIEMENS LTD.", isin: "INE003A01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "SWIGGY LTD", isin: "INE00H001014", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "TATA POWER COMPANY LTD.", isin: "INE245A01021", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "THE SOUTH INDIAN BANK LTD.", isin: "INE683A01023", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "TRIVENI ENGINEERING & INDUSTRIES LTD.", isin: "INE256C01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "VARROC ENGINEERING LTD.", isin: "INE665L01035", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ZEE ENTERTAINMENT ENTERPRISES LTD.", isin: "INE256A01028", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "ADITYA BIRLA SUN LIFE LARGE & MID CAP FUND-REGULAR GROWTH", isin: "INF209K01165", schemeCode: "100033", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "AXIS FLEXI CAP FUND-REG(G)", isin: "INF846K01B51", schemeCode: "141927", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "AXIS LARGE & MID CAP FUND-REGULAR PLAN-GROWTH", isin: "INF846K01J79", schemeCode: "145112", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC BALANCED ADVANTAGE FUND(G)-DIRECT PLAN", isin: "INF179K01WA6", schemeCode: "118968", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC FLEXI CAP FUND(G)", isin: "INF179K01608", schemeCode: "101762", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC FLEXI CAP FUND(G)-DIRECT PLAN", isin: "INF179K01UT0", schemeCode: "118955", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC MID CAP FUND-GROWTH OPTION-DIRECT PLAN", isin: "INF179K01XQ0", schemeCode: "118989", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HSBC FOCUSED FUND-REGULAR GROWTH", isin: "INF336L01PE6", schemeCode: "148409", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "KOTAK FLEXI CAP FUND(G)", isin: "INF174K01336", schemeCode: "112090", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "KOTAK MIDCAP FUND-GROWTH", isin: "INF174K01DS9", schemeCode: "104908", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MIRAE ASSET LARGE & MIDCAP FUND-REGULAR PLAN-GROWTH", isin: "INF769K01101", schemeCode: "112932", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MIRAE ASSET MIDCAP FUND-REG(G)", isin: "INF769K01EY2", schemeCode: "147479", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MOTILAL OSWAL LARGE & MIDCAP FUND-REG(G)", isin: "INF247L01965", schemeCode: "147701", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "NIPPON INDIA LARGE CAP FUND(G)-DIRECT PLAN", isin: "INF204K01XI3", schemeCode: "118632", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "NIPPON INDIA LARGE CAP FUND-DIRECT GROWTH", isin: "INF204K01XI3", schemeCode: "118632", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "PARAG PARIKH FLEXI CAP FUND-DIRECT-GROWTH", isin: "INF879O01027", schemeCode: "122639", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI BANKING & FINANCIAL SERVICES FUND(G)-DIRECT PLAN", isin: "INF200KA1507", schemeCode: "133859", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI BANKING & FINANCIAL SERVICES FUND-REG(G)", isin: "INF200KA1473", schemeCode: "133858", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI LARGE & MIDCAP FUND-REG(G)", isin: "INF200K01305", schemeCode: "103024", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "UTI NIFTY 200 MOMENTUM 30 INDEX FUND-DIRECT PLAN-GROWTH", isin: "INF789F1AUT5", schemeCode: "148703", sourceUrl: AMFI_NAV_SOURCE },
];

function aliasKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

const referenceByKey = new Map(references.map((reference) => [
  [reference.assetClass, aliasKey(reference.alias)].join("\u0000"),
  reference,
]));

export function findPublicInstrumentIdentity(
  assetClass: string,
  displayName: string,
  currency: string,
): PublicInstrumentIdentity | null {
  if (currency.toUpperCase() !== "INR") return null;
  return referenceByKey.get([assetClass, aliasKey(displayName)].join("\u0000")) || null;
}
