import { toYahooTicker } from "./financial-data";
import { NIFTY_100_REFERENCES } from "./nifty100-reference";

export type ListedSecurityReference = {
  ticker?: string;
  isin?: string;
  names: string[];
  exchange?: string;
  market?: string;
  currency?: string;
};

// Public exchange identifiers for owned securities whose imported register
// labels differ from their listed names. ISIN is preferred whenever the source
// row contains it; names remain useful for older Wealth Register rows that do not.
export const LISTED_SECURITY_REFERENCES: ListedSecurityReference[] = [
  ...NIFTY_100_REFERENCES,
  // NSE circular CML77007: CARBORUNIV / INE120A01034.
  // Broker contract notes abbreviate the name and supply CARBORUNDUM,
  // which is not a valid quote-provider symbol.
  { ticker: "CARBORUNIV.NS", isin: "INE120A01034", names: ["Carborundum Universal Ltd", "Carborundum Universal Limited", "CARBORUNDUM UNIVERSA"] },
  { ticker: "TRIVENI.NS", isin: "INE256C01024", names: ["Triveni Engineering & Industries Ltd.", "Triveni Engineering and Industries"] },
  // BSE listing notice 20261008-31 confirms this is the demerged issuer,
  // not Triveni Turbine (a different listed company).
  { ticker: "TRIVENIPT.NS", isin: "INE2WKE01011", names: ["Triveni Power Transmission Ltd", "Triveni Power Transmission", "TRIVENI POWER TRANSM"] },
  { ticker: "HDFCLIFE.NS", isin: "INE795G01014", names: ["HDFC Life Insurance Ltd", "HDFC Life Insurance"] },
  { ticker: "BANCOINDIA.NS", isin: "INE213C01025", names: ["Banco India", "Banco Products India"] },
  { ticker: "BANSALWIRE.NS", isin: "INE0B9K01025", names: ["Bansal Wires", "Bansal Wire Industries"] },
  { ticker: "AXISBANK.NS", isin: "INE238A01034", names: ["Axis Bank"] },
  { ticker: "BAJFINANCE.NS", isin: "INE296A01032", names: ["Bajaj Finance"] },
  { ticker: "BAJAJFINSV.NS", isin: "INE918I01026", names: ["Bajaj Finserv"] },
  { ticker: "CHOLAFIN.NS", isin: "INE121A01024", names: ["Cholamandalam Investment & Finance Company", "Cholamandalam Investment and Finance Company"] },
  { ticker: "CHOLAHLDNG.NS", isin: "INE149A01033", names: ["Cholamandalam Financial Holdings Ltd."] },
  { ticker: "EIKO.BO", names: ["Eiko Lifesciences"] },
  { ticker: "526614.BO", isin: "INE561D01025", names: ["Expo Engineering and Projects", "Expo Enginerring and Projects", "Expo Gas Containers"] },
  { ticker: "HIKAL.NS", isin: "INE475B01022", names: ["Hikal Ltd", "Ihkal Ltd"] },
  { ticker: "ICICIBANK.NS", isin: "INE090A01021", names: ["ICICI Bank"] },
  { ticker: "INDUSINDBK.NS", isin: "INE095A01012", names: ["IndusInd Bank"] },
  { ticker: "LEMONTREE.NS", isin: "INE970X01018", names: ["Lemontree Hotels", "Lemon Tree Hotels"] },
  { ticker: "SHRIRAMFIN.NS", isin: "INE721A01047", names: ["Shriram Finance"] },
  { ticker: "BEL.NS", isin: "INE263A01024", names: ["Bharat Electronics", "Bharat Electronics Ltd"] },
  { ticker: "BHARTIARTL.NS", isin: "INE397D01024", names: ["Bharti Airtel", "Bharti Airtel Ltd"] },
  { ticker: "CORDSCABLE.NS", names: ["Cords Cable", "Cords Cable Industries"] },
  { ticker: "FAZE3Q.NS", names: ["Faze Three", "Faze Three Ltd"] },
  // NSE/CML/76359: the same listed issuer changed its symbol on 22 Sep 2026.
  // Keep the old name first so the explicit bootstrap updates its existing identity.
  { ticker: "HEGAM.NS", isin: "INE545A01024", names: ["HEG", "HEG Ltd", "HEG Advanced Materials Ltd"] },
  { ticker: "HCC.NS", names: ["Hindustan Construction Company", "Hindustan Construction Company Ltd"] },
  { ticker: "KSB.NS", names: ["KSB", "KSB Ltd"] },
  { ticker: "KPIGREEN.NS", isin: "INE542W01025", names: ["KPI Green Energy", "KPI Green Energy Limited"] },
  { ticker: "KPEL.NS", isin: "INE127T01021", names: ["K P Energy Ltd", "K.P. Energy Limited", "K P Energy Limited"] },
  { ticker: "KSR.NS", names: ["KSR Footwear", "KSR Footwear Ltd"] },
  { ticker: "SBCL.NS", names: ["Shivalik Bimetal Controls", "Shivalik Bimetal Controls Ltd"] },
  { ticker: "SWIGGY.NS", names: ["Swiggy", "Swiggy Ltd"] },
  { ticker: "TATAPOWER.NS", names: ["Tata Power", "Tata Power Company"] },
  { ticker: "TITAN.NS", isin: "INE280A01028", names: ["Titan", "Titan Company"] },
  { ticker: "TRENT.NS", isin: "INE849A01020", names: ["Trent", "Trent Ltd"] },
  { ticker: "ENTERO.NS", names: ["Entero Healthcare", "Entero Healthcare Solutions"] },
  { ticker: "ADANIPORTS.NS", isin: "INE742F01042", names: ["Adani Ports And Spec", "Adani Ports and Special Economic Zone"] },
  { ticker: "APOLLOHOSP.NS", isin: "INE437A01024", names: ["Apollo Hospitals Ent", "Apollo Hospitals Enterprise"] },
  { ticker: "ARTEMISMED.NS", names: ["Artemis Medicare Services", "Artemis Medicare Services Ltd"] },
  { ticker: "BAJAJ-AUTO.NS", isin: "INE917I01010", names: ["Bajaj Auto", "Bajaj Auto Ltd"] },
  { ticker: "BAJAJCON.NS", names: ["Bajaj Consumer", "Bajaj Consumer Care"] },
  { ticker: "COALINDIA.NS", isin: "INE522F01014", names: ["Coal India", "Coal India Ltd"] },
  { ticker: "COROENGG.BO", names: ["Coromandel Engineering Company", "Coromandel Engineering Company Ltd"] },
  { ticker: "EICHERMOT.NS", isin: "INE066A01021", names: ["Eicher Motors", "Eicher Motors Ltd"] },
  { ticker: "EXCELINDUS.NS", names: ["Excel Industries", "Excel Industries Ltd"] },
  { ticker: "GRASIM.NS", isin: "INE047A01021", names: ["Grasim Industries", "Grasim Industries Ltd"] },
  { ticker: "GREENPANEL.NS", names: ["Greenpanel", "Greenpanel Industries", "Greenpanel Industries Ltd"] },
  { ticker: "HCLTECH.NS", isin: "INE860A01027", names: ["Hcl Technologies", "HCL Technologies Ltd"] },
  { ticker: "HINDALCO.NS", isin: "INE038A01020", names: ["Hindalco Industries", "Hindalco Industries Ltd"] },
  { ticker: "HINDUNILVR.NS", isin: "INE030A01027", names: ["Hindustan Unilever", "Hindustan Unilever Ltd"] },
  { ticker: "ITC.NS", isin: "INE154A01025", names: ["ITC", "ITC Ltd"] },
  { ticker: "507474.BO", names: ["Kothari Fermentation", "Kothari Fermentation and Biochem"] },
  { ticker: "CENLUB.BO", isin: "INE627F01011", names: ["Cenlub Industries Ltd", "Cenlub Industries Limited"] },
  { ticker: "NTPC.NS", isin: "INE733E01010", names: ["NTPC", "NTPC Ltd"] },
  { ticker: "ONGC.NS", isin: "INE213A01029", names: ["Oil and Natural Gas", "Oil and Natural Gas Corporation"] },
  { ticker: "PERMAGN.BO", names: ["Permanent Magnets", "Permanent Magnets Ltd"] },
  { ticker: "POWERGRID.NS", isin: "INE752E01010", names: ["Power Grid Corporati", "Power Grid Corporation of India"] },
  { ticker: "SEALMATIC.BO", names: ["Sealmatic", "Sealmatic India", "Sealmatic India Ltd"] },
  { ticker: "SUNPHARMA.NS", isin: "INE044A01036", names: ["Sun Pharmaceutical Industries", "Sun Pharmaceutical Industries Ltd"] },
  { ticker: "TCS.NS", isin: "INE467B01029", names: ["Tata Consultancy Ser", "Tata Consultancy Services"] },
  { ticker: "TATACONSUM.NS", isin: "INE192A01025", names: ["Tata Consumer Products", "Tata Consumer Products Ltd"] },
  { ticker: "TMPV.NS", isin: "INE155A01022", names: ["Tata Motors Pass Veh", "Tata Motors Passenger Vehicles"] },
  { ticker: "TATASTEEL.NS", isin: "INE081A01020", names: ["Tata Steel", "Tata Steel Ltd"] },
  { ticker: "TECHM.NS", isin: "INE669C01036", names: ["Tech Mahindra", "Tech Mahindra Ltd"] },
  { ticker: "VARROC.NS", names: ["Varroc Engineering", "Varroc Engineering Ltd"] },
  { ticker: "WIPRO.NS", isin: "INE075A01022", names: ["Wipro", "Wipro Ltd"] },
  { ticker: "JYOTISTRUC.NS", names: ["Jyoti Structures", "Jyoti Structures Ltd"] },
  { ticker: "MEESHO.NS", isin: "INE0VDM01015", names: ["Meesho", "Meesho Limited"] },
  {
    ticker: "ANTELOPUS.NS",
    isin: "INE818A01017",
    names: [
      "Antelopus Selan Energy Ltd",
      "Antelopus Selan",
      "Antelopus Selan Technology Ltd",
      "Selan Exploration Technology Ltd",
      "Selan Exploration",
    ],
  },
  { ticker: "GOOGL", isin: "US02079K3059", names: ["Alphabet Inc Class A", "Alphabet Class A"] },
  { ticker: "AMZN", isin: "US0231351067", names: ["Amazon.com Inc", "Amazon Inc"] },
  { ticker: "AAPL", isin: "US0378331005", names: ["Apple Inc", "Apple"] },
  { ticker: "AMAT", isin: "US0382221051", names: ["Applied Materials Inc", "Applied Materials"] },
  { ticker: "CRWD", isin: "US22788C1053", names: ["Crowdstrike Holdings Inc Ordinary Shares Class A", "CrowdStrike Holdings Class A"] },
  { ticker: "AIY.SI", isin: "SG1AF5000000", names: ["IFAST Corp Ltd", "iFAST Corporation"] },
  { ticker: "IREN", isin: "AU0000185993", names: ["Iren Limited", "IREN Ltd"] },
  { ticker: "META", isin: "US30303M1027", names: ["Meta Platforms", "Meta Platforms Inc", "Meta Platforms Class A"] },
  { ticker: "AMD", isin: "US0079031078", names: ["Advanced Micro Devices", "Advanced Micro Devices Inc"] },
  { ticker: "ASML", isin: "NL0010273215", names: ["ASML Holding", "ASML Holding NV"] },
  { ticker: "NVDA", isin: "US67066G1040", names: ["NVIDIA Corporation", "NVIDIA Corp"] },
  { ticker: "TSM", isin: "US8740391003", names: ["Taiwan Semiconductor Manufacturing Company Ltd", "TSMC ADR"] },
  { ticker: "QQQ", isin: "US46090E1038", names: ["Invesco QQQ Trust Series 1 ETF", "Invesco QQQ Trust"] },
  { ticker: "QQQM", isin: "US46138G6492", names: ["Invesco NASDAQ 100 ETF"] },
  { ticker: "VWRA.L", isin: "IE00BK5BQT80", names: ["Vanguard FTSE All-World UCITS ETF"] },
  { ticker: "0P00006O9U.SI", isin: "SG9999003826", names: ["Amova Singapore Dividend Equity Fund"] },
  { ticker: "LU0056508442-USD.LU", isin: "LU0056508442", names: ["BGF World Technology Fund A2", "BGF World Technology Fund- A2"] },
  { ticker: "0P00017J97", isin: "IE00BYVJR809", names: ["Jupiter Gold & Silver Fund L USD Acc", "Jupiter Gold & Silver Fund"] },
  { ticker: "0P00009X62", isin: "LU0345780281", names: ["Ninety One GSF Global Gold Fund"] },
  { ticker: "0P0000OOF7", isin: "CH0104850497", names: ["Pictet CH Precious Metals Fund Physical Gold", "Pictet CH Precious Metals Fund – Physical Gold"] },
  {
    isin: "IE0003BWGFN3",
    names: [
      "Polar Capital Artificial Intelligence Fund RX Acc",
      "Polar Capital Artificial Intelligence Fund USD Accumulating RX",
    ],
    exchange: "Fund",
    market: "Ireland",
    currency: "USD",
  },
];

const NON_LIVE_PRICED_INSTRUMENT = [
  /\b(?:bank cash|savings)\b/i,
  /\bdbs[- ]bank\b/i,
  /\b(?:bond|debenture|fixed income)\b/i,
  /\bk us equities fund(?:-|\s)*ii\b/i,
  /\bsilverdale fund vcc\b/i,
  /\bexport import bank\b.*\d+(?:\.\d+)?\s*%/i,
  /\b(?:equity linked note|fixed coupon note|eln)\b/i,
  /\b(?:coupon rate|maturity date)\b/i,
];

/** DBS statement rows are classified at import time; only its Equity rows are stocks. */
export function isDbsNonEquityStatementHolding(holding: any): boolean {
  const raw = holding?.rawRowJson;
  if (!raw || typeof raw !== "object" || raw.sourceKind !== "dbs-investment-statement") return false;
  return String(raw.statementClassification || "").trim().toLowerCase() !== "equity";
}

export function normalizeQuoteCompanyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[.,()]/g, " ")
    .replace(/\s+(ltd|limited|pvt|private)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isConfirmedPostMergerHdfcBankAlias(holding: any, normalizedName: string): boolean {
  if (normalizedName !== "hdfc") return false;
  const rawDate = String(holding?.purchaseDate || "").trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  const displayMatch = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(rawDate);
  let comparableDate = rawDate;
  if (!isoMatch && displayMatch) {
    const months: Record<string, string> = {
      jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
      jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
    };
    const month = months[displayMatch[2].toLowerCase()];
    if (!month) return false;
    comparableDate = `${displayMatch[3]}-${month}-${displayMatch[1].padStart(2, "0")}`;
  } else if (!isoMatch) {
    return false;
  }
  // A row explicitly recorded as bought after HDFC Ltd. ceased trading cannot
  // represent the former issuer. This guarded alias was confirmed by the owner
  // for the post-merger HDFC Bank position; historical HDFC Ltd. rows stay put.
  return comparableDate >= "2023-07-01";
}

// Exact, source-controlled fallback for deployments where a newly approved
// reference has not yet been persisted by the explicit canonical bootstrap.
// This deliberately excludes fuzzy matching and tenant-imported company data.
export function resolveVerifiedQuoteSymbol(holding: any): string | undefined {
  const raw = holding?.rawRowJson;
  const importedIsin = typeof holding?.isin === "string"
    ? holding.isin
    : typeof raw?.ISIN === "string"
      ? raw.ISIN
      : "";
  const isin = importedIsin
    ? importedIsin.replace(/[^a-z0-9]/gi, "").toUpperCase()
    : "";
  if (isin) {
    const byIsin = LISTED_SECURITY_REFERENCES.find(
      (reference) => reference.isin === isin && reference.ticker,
    );
    if (byIsin?.ticker) return byIsin.ticker;
    // An Indian ISIN absent from curated references must use the official
    // directory, not a different stock's name. Preserve existing foreign
    // depositary-share handling; those identifiers can differ by share class.
    if (/^IN/.test(isin)) return undefined;
  }

  const ticker = typeof holding?.ticker === "string" ? holding.ticker.trim().toUpperCase() : "";
  if (ticker) {
    const byTicker = LISTED_SECURITY_REFERENCES.find(
      (reference) => reference.ticker?.toUpperCase() === ticker,
    );
    if (byTicker?.ticker) return byTicker.ticker;
  }

  let name = holding?.companyName || holding?.name;
  if (typeof name !== "string") return undefined;
  if (
    raw?.sourceKind === "dbs-investment-statement"
    && String(raw.statementClassification || "").trim().toLowerCase() === "equity"
  ) {
    const directEquityIssuer = name.match(
      /^\s*(?:ordinary\s+share|participation\s+certificate)\s*,?\s*issuer\s*:\s*(.+?)(?:\s*,?\s*\([^)]*\)\s*;?\s*custodian\s*:|\s*[,;]\s*custodian\s*:|$)/i,
    )?.[1]?.trim();
    if (directEquityIssuer) name = directEquityIssuer;
  }
  const normalizedName = normalizeQuoteCompanyName(name);
  if (isConfirmedPostMergerHdfcBankAlias(holding, normalizedName)) return "HDFCBANK.NS";
  const matches = new Set(
    LISTED_SECURITY_REFERENCES
      .filter((reference) => reference.ticker && reference.names.some(
        (alias) => normalizeQuoteCompanyName(alias) === normalizedName,
      ))
      .map((reference) => reference.ticker!),
  );
  return matches.size === 1 ? Array.from(matches)[0] : undefined;
}

function compactName(value: string): string {
  return normalizeQuoteCompanyName(value).replace(/[^a-z0-9]/g, "");
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

function nameSimilarity(left: string, right: string): number {
  const a = compactName(left);
  const b = compactName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

export function isLiveQuoteEligibleHolding(holding: any, portfolioType?: string | null): boolean {
  // A manually dated valuation is authoritative even if the instrument can
  // resolve to a listed symbol. This guard is shared by all wealth views.
  if (holding?.__lrsRemovalTombstone ||
      holding?.rawRowJson?.pricingProvenance === "MANUAL" ||
      holding?.provenance === "LRS_MANUAL_PRICING") return false;
  // A reviewed valuation correction is authoritative display evidence. Do not
  // immediately replace its corrected price/value with a network quote in a
  // different wealth view.
  const correctedFields = holding?.correction?.quoteProtectedFields
    ?? holding?.correction?.correctedFields;
  if (Array.isArray(correctedFields) &&
      (correctedFields.includes("currentValue") || correctedFields.includes("marketPrice"))) return false;
  if (isDbsNonEquityStatementHolding(holding)) return false;
  if ((holding?.quantity || 0) <= 0) return false;
  if (holding?.securityStatus && holding.securityStatus !== "listed") return false;
  if (holding?.ticker?.toUpperCase?.().includes("-UNLISTED")) return false;
  if (portfolioType !== "FOREIGN_STOCKS") return true;
  const name = String(holding?.companyName || "");
  return !NON_LIVE_PRICED_INSTRUMENT.some((pattern) => pattern.test(name));
}

// Build a collision-safe normalized-name → ticker map. Imported register names
// often differ slightly from exchange names, so known high-confidence aliases
// and public security references are included.
export function buildCompanyTickerMap(companies: any[]): Record<string, string> {
  const map: Record<string, string> = {};
  const ambiguous = new Set<string>();
  const add = (name: string, ticker: string) => {
    const key = normalizeQuoteCompanyName(name);
    if (!key || ambiguous.has(key)) return;
    if (map[key] && map[key] !== ticker) {
      delete map[key];
      ambiguous.add(key);
      return;
    }
    map[key] = ticker;
  };

  for (const company of companies) {
    if (company?.ticker && company?.name) add(company.name, company.ticker);
  }
  // Verified public references are authoritative over an imported company
  // alias, which may itself contain a transposed name or obsolete ticker.
  for (const reference of LISTED_SECURITY_REFERENCES) {
    if (!reference.ticker) continue;
    for (const name of reference.names) {
      const key = normalizeQuoteCompanyName(name);
      ambiguous.delete(key);
      map[key] = reference.ticker;
    }
  }
  return map;
}

/** Same curated issuer, not permission to merge separate investment lots. */
export function sharesVerifiedListedIdentity(left: any, right: any): boolean {
  const clean = (value: unknown) => String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  if (!clean(left.isin) || clean(left.isin) !== clean(right.isin)) return false;
  const reference = LISTED_SECURITY_REFERENCES.find(ref => ref.ticker && clean(ref.isin) === clean(left.isin));
  return !!reference && [left, right].every(row => reference.names.some(alias =>
    normalizeQuoteCompanyName(alias) === normalizeQuoteCompanyName(row.companyName || "")));
}

/** Evidence that an approved ISIN has displaced a conflicting imported ticker. */
export function verifiedQuoteIdentityCorrection(holding: any, symbol?: string): string | null {
  if (!symbol || !holding.ticker || !holding.isin) return null;
  const reference = LISTED_SECURITY_REFERENCES.find(ref => ref.ticker === symbol &&
    ref.isin === String(holding.isin).replace(/[^a-z0-9]/gi, "").toUpperCase());
  const original = quoteSymbolForProviderTicker(holding.ticker, holding.market);
  if (!reference || !original || original === symbol) return null;
  return `${reference.isin}:${original}->${symbol}`;
}

function resolveTickerByIsin(isin: unknown): string | null {
  if (typeof isin !== "string") return null;
  const normalized = isin.replace(/\s+/g, "").toUpperCase();
  return LISTED_SECURITY_REFERENCES.find((reference) => reference.isin === normalized)?.ticker || null;
}

function fuzzyResolveTicker(name: string, companyTickers: Record<string, string>): string | null {
  const normalized = normalizeQuoteCompanyName(name);
  if (normalized.length < 7) return null;
  const candidates = Object.entries(companyTickers)
    .map(([candidate, ticker]) => ({ ticker, score: nameSimilarity(normalized, candidate) }))
    .sort((left, right) => right.score - left.score);
  const best = candidates[0];
  const runnerUp = candidates.find((candidate) => candidate.ticker !== best?.ticker);
  if (!best || best.score < 0.78) return null;
  if (best.score < 0.92 && runnerUp && best.score - runnerUp.score < 0.06) return null;
  return best.ticker;
}

export function resolveQuoteSymbol(
  holding: any,
  companyTickers: Record<string, string>,
  portfolioMarket?: string | null,
): string | undefined {
  let raw: string | null = holding.ticker || null;
  if (!raw) raw = resolveTickerByIsin(holding.isin);
  if (!raw && holding.companyName) {
    raw = companyTickers[normalizeQuoteCompanyName(holding.companyName)] ||
      fuzzyResolveTicker(holding.companyName, companyTickers);
  }
  if (!raw || raw.toUpperCase().includes("-UNLISTED")) return undefined;
  return toYahooTicker(raw, holding.market || portfolioMarket || null);
}

// Database-first consumers already have an approved provider ticker and must
// not run the legacy name/ISIN/fuzzy resolver.
export function quoteSymbolForProviderTicker(ticker: string, market?: string | null): string | undefined {
  if (!ticker || ticker.toUpperCase().includes("-UNLISTED")) return undefined;
  // Exact provider-symbol repair, not a new identity match. Older approved
  // directory rows retain the BSE code, but Yahoo serves this issuer by name.
  // Apply at read time too: production startup must not mutate canonical data.
  if (ticker.trim().toUpperCase() === "543782.BO") return "SEALMATIC.BO";
  // The approved HEG listing changed ticker to HEGAM on 22 Sep 2026.
  // Existing canonical rows may still carry HEG.NS until an explicit bootstrap.
  if (ticker.trim().toUpperCase() === "HEG.NS") return "HEGAM.NS";
  return toYahooTicker(ticker, market || null);
}

export function resolveApprovedQuoteSymbol(
  holding: any,
  approvedSecurity: {
    status?: string | null; providerTicker?: string | null; market?: string | null;
    exchange?: string | null; normalizedIsin?: string | null;
  } | null,
  market?: string | null,
  officialNseSymbols?: ReadonlyMap<string, string>,
): string | undefined {
  if (approvedSecurity && approvedSecurity.status !== "listed") return undefined;
  const rawIsin = holding?.isin || holding?.rawRowJson?.ISIN;
  const holdingIsin = typeof rawIsin === "string"
    ? rawIsin.replace(/[^a-z0-9]/gi, "").toUpperCase() : "";
  const canonicalIsin = approvedSecurity?.normalizedIsin?.toUpperCase();
  const approvedTicker = approvedSecurity?.providerTicker
    ? quoteSymbolForProviderTicker(approvedSecurity.providerTicker, approvedSecurity.market || market)
    : undefined;
  // Only use the official list for a trusted listed identity: either its
  // canonical ISIN or an exact curated ISIN with the same approved ticker.
  // A tenant-supplied ISIN alone cannot redirect an unrelated linked security.
  const curated = LISTED_SECURITY_REFERENCES.find((reference) =>
    reference.isin === holdingIsin && reference.ticker?.endsWith(".NS"));
  // The broker abbreviates Power Transmission as TRIVENI. That is also the
  // parent's real ticker; it must never price this independently curated ISIN.
  if (holdingIsin === "INE2WKE01011" && curated?.ticker === "TRIVENIPT.NS" &&
    (!approvedTicker || approvedTicker === "TRIVENI.NS")) return curated.ticker;
  // Preserve the reviewed demerger exception above, but reject every other
  // different known ISIN rather than quoting the wrong linked company.
  if (holdingIsin && canonicalIsin && holdingIsin !== canonicalIsin) return undefined;
  const verifiedIsin = canonicalIsin && (!holdingIsin || canonicalIsin === holdingIsin) &&
    (approvedSecurity?.exchange === "NSE" || approvedTicker?.endsWith(".NS"))
    ? canonicalIsin
    : !approvedSecurity && /^IN[A-Z0-9]{10}$/.test(holdingIsin)
      ? holdingIsin
    : curated && (!approvedSecurity || !approvedTicker || approvedTicker === curated.ticker)
      ? holdingIsin : null;
  const officialTicker = verifiedIsin && officialNseSymbols?.get(verifiedIsin);
  if (officialTicker && /^[A-Z0-9&-]+\.NS$/.test(officialTicker)) return officialTicker;
  if (approvedSecurity) {
    if (approvedSecurity.providerTicker) {
      return approvedTicker;
    }
  }
  const verifiedTicker = resolveVerifiedQuoteSymbol(holding);
  return verifiedTicker ? quoteSymbolForProviderTicker(verifiedTicker, market) : undefined;
}

export function convertQuotePrice(
  quote: { price: number; currency: string | null } | undefined,
  targetCurrency: string | null | undefined,
  getFxQuote: (symbol: string) => { price: number; currency: string | null } | undefined,
): number | undefined {
  if (!quote?.price || quote.price <= 0) return undefined;
  const source = (quote.currency || "INR").toUpperCase();
  const target = (targetCurrency || "INR").toUpperCase();
  if (source === target) return quote.price;
  const direct = getFxQuote(`${source}${target}=X`);
  if (direct?.price && direct.price > 0) return quote.price * direct.price;
  const inverse = getFxQuote(`${target}${source}=X`);
  if (inverse?.price && inverse.price > 0) return quote.price / inverse.price;
  return undefined;
}