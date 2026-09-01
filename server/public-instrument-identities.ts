export type PublicInstrumentIdentity = {
  assetClass: "DIRECT_EQUITY" | "MUTUAL_FUND" | "FOREIGN_STOCKS";
  alias: string;
  isin?: string;
  schemeCode?: string;
  investmentCurrency?: string;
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
  { assetClass: "DIRECT_EQUITY", alias: "BAJAJ CONSUMER", isin: "INE933K01021", sourceUrl: "https://www.arihantcapital.com/company-information/company-information/38716" },
  { assetClass: "DIRECT_EQUITY", alias: "BANCO INDIA", isin: "INE213C01025", sourceUrl: BANCO_PRODUCTS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BANCO PRODUCTS (INDIA) LTD.", isin: "INE213C01025", sourceUrl: BANCO_PRODUCTS_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BANSAL WIRES", isin: "INE0B9K01025", sourceUrl: "https://blinkx.in/insights/isin/bansal-wire-industries-ltd-isin-code" },
  { assetClass: "DIRECT_EQUITY", alias: "BHARTI AIRTEL LTD.", isin: "INE397D01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "BOROSIL LTD", isin: "INE02PY01013", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CHOLAMANDALAM FINANCIAL HOLDINGS LTD.", isin: "INE149A01033", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CHOLAMANDALAM INVESTMENT & FINANCE COMPANY LTD", isin: "INE121A01024", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "CORDS CABLE INDUSTRIES LTD.", isin: "INE792I01017", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "COROMANDEL ENGINEERING COMPANY LTD.", isin: "INE312J01012", sourceUrl: "https://economictimes.indiatimes.com/coromandel-engineering-company-ltd/infocompanylisting/companyid-37981.cms" },
  { assetClass: "DIRECT_EQUITY", alias: "DR AGARWALS EYE HOSPITAL LTD.", isin: "INE934C01018", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ELECTROTHERM (INDIA) LTD.", isin: "INE822G01016", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EIKO LIFESCIENCES LTD", isin: "INE666Q01016", sourceUrl: EIKO_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "ENTERO HEALTHCARE SOLUTIONS LTD", isin: "INE010601016", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EXPO ENGINERRING AND PROJECTS", isin: "INE561D01025", sourceUrl: "https://economictimes.indiatimes.com/expo-gas-containers-ltd/infocompanylisting/companyid-8238.cms" },
  { assetClass: "DIRECT_EQUITY", alias: "EXCEL INDUSTRIES", isin: "INE369A01029", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "EXCEL INDUSTRIES LTD.", isin: "INE369A01029", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "FAZE THREE LTD.", isin: "INE963C01033", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "FINO PAYTECH LIMITED", isin: "INE511I01011", sourceUrl: FINO_PAYTECH_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "GMR AIRPORTS LIMITED", isin: "INE776C01039", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "GREENPANEL", isin: "INE08ZM01014", sourceUrl: NSE_EQUITY_SOURCE },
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
  { assetClass: "DIRECT_EQUITY", alias: "KOTHARI FERMENTATION", isin: "INE991B01010", sourceUrl: "https://economictimes.indiatimes.com/kothari-fermentation-biochem-ltd/infocompanylisting/companyid-8548.cms" },
  { assetClass: "DIRECT_EQUITY", alias: "LEMONTREE HOTELS", isin: "INE970X01018", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "NETWORK 18 MEDIA & INVESTMENT LTD.", isin: "INE870H01013", sourceUrl: "https://economictimes.indiatimes.com/network18-media-investments-ltd/infocompanylisting/companyid-30096.cms" },
  { assetClass: "DIRECT_EQUITY", alias: "NBCC (INDIA) LTD.", isin: "INE095N01031", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "PATEL ENGINEERING LTD.", isin: "INE244B01030", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "PERMANENT MAGNETS", isin: "INE418E01018", sourceUrl: NSE_EQUITY_SOURCE },
  { assetClass: "DIRECT_EQUITY", alias: "PCBL LIMITED", isin: "INE602A01031", sourceUrl: "https://www.marketscreener.com/quote/stock/PCBL-CHEMICAL-LIMITED-46728861/company/" },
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
  { assetClass: "MUTUAL_FUND", alias: "BANDHAN TAX ADVT(ELSS) FUND(G)-DIRECT PLAN", isin: "INF194K01Y29", schemeCode: "118473", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "BANDHAN TAX ADVT(ELSS) FUND-REG(G)", isin: "INF194K01292", schemeCode: "111569", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "CANARA ROB EMERG EQUITIES FUND-REG(G)", isin: "INF760K01167", schemeCode: "102920", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "FRANKLIN INDIA EQUITY ADVANTAGE FUND(G)-DIRECT PLAN", isin: "INF090I01IN1", schemeCode: "118510", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC BALANCED ADVANTAGE FUND(G)-DIRECT PLAN", isin: "INF179K01WA6", schemeCode: "118968", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC FLEXI CAP FUND(G)", isin: "INF179K01608", schemeCode: "101762", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC FLEXI CAP FUND(G)-DIRECT PLAN", isin: "INF179K01UT0", schemeCode: "118955", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HDFC MID CAP FUND-GROWTH OPTION-DIRECT PLAN", isin: "INF179K01XQ0", schemeCode: "118989", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "HSBC FOCUSED FUND-REGULAR GROWTH", isin: "INF336L01PE6", schemeCode: "148409", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "ICICI PRU INDIA OPP FUND(G)-DIRECT PLAN", isin: "INF109KC1RH9", schemeCode: "145897", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "ICICI PRU MULTI-ASSET FUND(G)", isin: "INF109K01761", schemeCode: "101144", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "KOTAK FLEXI CAP FUND(G)", isin: "INF174K01336", schemeCode: "112090", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "KOTAK MIDCAP FUND-GROWTH", isin: "INF174K01DS9", schemeCode: "104908", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MIRAE ASSET LARGE & MIDCAP FUND-REGULAR PLAN-GROWTH", isin: "INF769K01101", schemeCode: "112932", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MIRAE ASSET MIDCAP FUND-REG(G)", isin: "INF769K01EY2", schemeCode: "147479", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "MOTILAL OSWAL LARGE & MIDCAP FUND-REG(G)", isin: "INF247L01965", schemeCode: "147701", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "NIPPON INDIA LARGE CAP FUND(G)-DIRECT PLAN", isin: "INF204K01XI3", schemeCode: "118632", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "NIPPON INDIA LARGE CAP FUND-DIRECT GROWTH", isin: "INF204K01XI3", schemeCode: "118632", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "NIPPON INDIA ETF NIFTY BEES", isin: "INF204KB14I2", schemeCode: "140084", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "PARAG PARIKH FLEXI CAP FUND-DIRECT-GROWTH", isin: "INF879O01027", schemeCode: "122639", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI BANKING & FINANCIAL SERVICES FUND(G)-DIRECT PLAN", isin: "INF200KA1507", schemeCode: "133859", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI BANKING & FINANCIAL SERVICES FUND-REG(G)", isin: "INF200KA1473", schemeCode: "133858", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI FLEXI CAP FUND-REG(G)", isin: "INF200K01222", schemeCode: "103215", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "SBI LARGE & MIDCAP FUND-REG(G)", isin: "INF200K01305", schemeCode: "103024", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "UTI MEPUS", schemeCode: "101834", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "MUTUAL_FUND", alias: "UTI NIFTY 200 MOMENTUM 30 INDEX FUND-DIRECT PLAN-GROWTH", isin: "INF789F1AUT5", schemeCode: "148703", sourceUrl: AMFI_NAV_SOURCE },
  { assetClass: "FOREIGN_STOCKS", alias: "ADVANCED MICRO DEVICES INC.", isin: "US0079031078", investmentCurrency: "USD", sourceUrl: "https://www.justetf.com/en/stock-profiles/US0079031078" },
  { assetClass: "FOREIGN_STOCKS", alias: "ALPHABET INC CLASS A", isin: "US02079K3059", investmentCurrency: "USD", sourceUrl: "https://live.deutsche-boerse.com/equity/alphabet-inc-class-a" },
  { assetClass: "FOREIGN_STOCKS", alias: "AMOVA SINGAPORE DIVIDEND EQUITY FUND", isin: "SG9999003826", investmentCurrency: "SGD", sourceUrl: "https://sg.amova-am.com/general/funds/detail/amova-singapore-dividend-equity-fund-sgd-class" },
  { assetClass: "FOREIGN_STOCKS", alias: "AMAZON.COM INC.", isin: "US0231351067", investmentCurrency: "USD", sourceUrl: "https://live.deutsche-boerse.com/equity/amazon-com-inc" },
  { assetClass: "FOREIGN_STOCKS", alias: "APPLE INC.", isin: "US0378331005", investmentCurrency: "USD", sourceUrl: "https://live.deutsche-boerse.com/equity/apple-inc" },
  { assetClass: "FOREIGN_STOCKS", alias: "APPLIED MATERIALS INC.", isin: "US0382221051", investmentCurrency: "USD", sourceUrl: "https://www.justetf.com/en/stock-profiles/US0382221051" },
  { assetClass: "FOREIGN_STOCKS", alias: "ASML HOLDING N.V.", isin: "USN070592100", investmentCurrency: "USD", sourceUrl: "https://depositaryreceipts.citi.com/adr/guides/estfee.aspx?cusip=N07059210&pageId=15&subpageID=114" },
  { assetClass: "FOREIGN_STOCKS", alias: "AZURE POWER GLOBAL LIMITED", isin: "MU0527S00004", investmentCurrency: "USD", sourceUrl: "https://ayondo.com/en/c/profile/p/MU0527S00004/factsheet" },
  { assetClass: "FOREIGN_STOCKS", alias: "BGF WORLD TECHNOLOGY FUND- A2", isin: "LU0056508442", investmentCurrency: "USD", sourceUrl: "https://www.blackrock.com/lu/intermediaries/products/230010/blackrock-world-technology-a2-usd-fund" },
  { assetClass: "FOREIGN_STOCKS", alias: "CROWDSTRIKE HOLDINGS INC-ORDINARY SHARES-CLASS A", isin: "US22788C1053", investmentCurrency: "USD", sourceUrl: "https://www.fidelity.co.uk/factsheet-data/factsheet/US22788C1053-crowdstrike-holdings-inc/profile" },
  { assetClass: "FOREIGN_STOCKS", alias: "IFAST CORP LTD", isin: "SG1AF5000000", investmentCurrency: "SGD", sourceUrl: "https://links.sgx.com/1.0.0/corporate-information/2612" },
  { assetClass: "FOREIGN_STOCKS", alias: "INVESCO NASDAQ 100 ETF", isin: "US46138G6492", investmentCurrency: "USD", sourceUrl: "https://www.invesco.com/us/en/financial-products/etfs/invesco-nasdaq-100-etf.html" },
  { assetClass: "FOREIGN_STOCKS", alias: "INVESCO QQQ TRUST SERIES 1 ETF", isin: "US46090E1038", investmentCurrency: "USD", sourceUrl: "https://www.invesco.com/content/dam/invesco/hk/en/pdf/factsheet/Invesco_QQQ_factsheet_EN.pdf" },
  { assetClass: "FOREIGN_STOCKS", alias: "IREN LIMITED", isin: "AU0000185993", investmentCurrency: "USD", sourceUrl: "https://cbonds.com/stocks/AU0000185993/" },
  { assetClass: "FOREIGN_STOCKS", alias: "JUPITER GOLD & SILVER FUND L USD ACC", isin: "IE00BYVJR809", investmentCurrency: "USD", sourceUrl: "https://docs.data2report.lu/documents/Jupiter/UCITS_KIID/UCITS_KIID_IE00BYVJR809_en_GB.pdf" },
  { assetClass: "FOREIGN_STOCKS", alias: "META PLATFORMS INC", isin: "US30303M1027", investmentCurrency: "USD", sourceUrl: "https://live.euronext.com/el/product/equities/US30303M1027-BGEM/market-information" },
  { assetClass: "FOREIGN_STOCKS", alias: "NINETY ONE GSF GLOBAL GOLD FUND", isin: "LU0345780281", investmentCurrency: "USD", sourceUrl: "https://ninetyone.com/en/south-africa/funds-strategies/funds/global-gold-a-acc-usd-lu0345780281" },
  { assetClass: "FOREIGN_STOCKS", alias: "NVIDIA CORPORATION", isin: "US67066G1040", investmentCurrency: "USD", sourceUrl: "https://live.deutsche-boerse.com/equity/nvidia-corp" },
  { assetClass: "FOREIGN_STOCKS", alias: "PICTET CH PRECIOUS METALS FUND – PHYSICAL GOLD", isin: "CH0104850497", investmentCurrency: "USD", sourceUrl: "https://am.pictet.com/ch/en/individuals/funds/ppmf-ch-physical-gold/CH0104850497" },
  { assetClass: "FOREIGN_STOCKS", alias: "POLAR CAPITAL ARTIFICIAL INTELLIGENCE FUND", isin: "IE0003BWGFN3", investmentCurrency: "USD", sourceUrl: "https://www.polarcapital.co.uk/gb/professional/Our-Funds/Artificial-Intelligence/" },
  { assetClass: "FOREIGN_STOCKS", alias: "SELAN EXPLORATION TECHNOLOGY LTD.", isin: "INE818A01017", investmentCurrency: "USD", sourceUrl: ANTELOPUS_SOURCE },
  { assetClass: "FOREIGN_STOCKS", alias: "TAIWAN SEMICONDUCTOR MANUFACTURING COMPANY LTD.", isin: "US8740391003", investmentCurrency: "USD", sourceUrl: "https://depositaryreceipts.citi.com/adr/guides/estfee.aspx?cusip=874039100&pageId=15&subpageID=114" },
  { assetClass: "FOREIGN_STOCKS", alias: "VANGUARD FTSE ALL-WORLD UCITS ETF", isin: "IE00BK5BQT80", investmentCurrency: "USD", sourceUrl: "https://www.vanguardoffshore.com/en/product/etf/equity/9679/vanguard-ftse-all-world-ucits-etf-usd-accumulating" },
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
  investmentCurrency?: string | null,
): PublicInstrumentIdentity | null {
  const reference = referenceByKey.get([assetClass, aliasKey(displayName)].join("\u0000")) || null;
  if (!reference) return null;
  if (assetClass !== "FOREIGN_STOCKS") {
    return currency.toUpperCase() === "INR" ? reference : null;
  }
  return reference.investmentCurrency === investmentCurrency?.toUpperCase() ? reference : null;
}
