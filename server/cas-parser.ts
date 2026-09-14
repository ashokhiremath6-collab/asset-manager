import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fetchAmfiSchemeMaster, fetchNavHistory, type AmfiScheme } from "./mf-data";

// pdfjs uses a fake worker under Node. Its default relative path resolves next
// to the bundled server in production, so make that location explicit. The
// build copies the matching worker module into dist.
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
  process.env.NODE_ENV === "production"
    ? path.resolve(process.cwd(), "dist/pdf.worker.mjs")
    : path.resolve(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"),
).href;

export interface CasHolding {
  isin: string;
  companyName: string;
  quantity: number;
  marketPrice: number | null;
  currentValue: number;
  faceValue: number | null;
  ticker: string | null;
  isMutualFund?: boolean;
}

export interface CasMutualFund {
  isin: string;
  schemeName: string;
  folioNo: string | null;
  units: number;
  avgCost: number | null;
  totalCost: number | null;
  currentNav: number | null;
  currentValue: number;
  unrealisedGain: number | null;
  annualisedReturn: number | null;
  isDebtFund?: boolean;
  sourceIssue?: "AMFI_IDENTITY_REQUIRED" | "SOURCE_VALUES_INCOMPLETE";
}

export interface CasDematMutualFund extends CasMutualFund {
  clientId: string;
  pageNumber: number;
}

export interface CasSourceException {
  kind: "UNMATCHED_POSITIVE_SOA" | "UNREADABLE_TABLE_ROW" | "DEMAT_MF_ROW";
  severity: "REVIEW" | "BLOCKING" | "INFO";
  schemeName: string | null;
  identifier: string | null;
  pageNumber: number;
  units: number | null;
  currentValue: number | null;
  missingFields: string[];
  message: string;
}

export interface CasInsurancePolicy {
  policyNumber: string;
  policyName: string;
  insurer: string;
  planName: string | null;
  premiumAmount: number | null;
  sumAssured: number | null;
  currentValue: number;
  maturityDate: string | null;
  units: number | null;
  nav: number | null;
}

export interface CasDpAccount {
  depository: "NSDL" | "CDSL";
  dpName: string;
  dpId: string;
  clientId: string;
  classification: "DIRECT" | "PMS" | "AIF" | "UNKNOWN";
  pmsName: string | null;
  holdings: CasHolding[];
  totalValue: number;
}

export interface CasMfSection {
  folios: CasMutualFund[];
  totalValue: number;
}

export interface CasFixedIncomeHolding {
  isin: string | null;
  companyName: string;
  instrumentType: "CORPORATE_BOND" | "GOVT_SECURITY" | "SGB" | "ZERO_COUPON" | "MONEY_MARKET" | "SECURITISED" | "PREFERENCE_SHARE" | "OTHER";
  couponRate: string | null;
  maturityDate: string | null;
  quantity: number;
  faceValuePerUnit: number | null;
  marketPrice: number | null;
  currentValue: number;
}

export interface CasParseResult {
  holderName: string;
  panNumber: string | null;
  statementDate: string | null;
  portfolioValue: number;
  dpAccounts: CasDpAccount[];
  mutualFunds: CasMfSection;
  dematMutualFunds?: CasDematMutualFund[];
  fixedIncomeHoldings: CasFixedIncomeHolding[];
  insurancePolicies: CasInsurancePolicy[];
  errors: string[];
  sourceExceptions?: CasSourceException[];
}

interface TextItem {
  x: number;
  text: string;
}

interface TextRow {
  y: number;
  items: TextItem[];
  line: string;
  pageIdx: number;
}

const KNOWN_DIRECT_BROKERS = [
  "KOTAK SECURITIES",
  "ZERODHA BROKING",
  "ANGEL ONE",
  "GROWW",
  "UPSTOX",
  "ICICI SECURITIES",
  "MOTILAL OSWAL",
  "SHAREKHAN",
  "SMC GLOBAL",
  "ALICE BLUE",
  "5PAISA",
  "PAYTM MONEY",
  "EDELWEISS BROKING",
  "HDFC SECURITIES",
  "AXIS SECURITIES",
  "SBI SECURITIES",
  "GEOJIT",
  "IIFL SECURITIES",
  "JM FINANCIAL",
  "ANAND RATHI",
  "STOCK HOLDING CORPORATION",
  "MASTER CAPITAL",
];

const KNOWN_PMS_CUSTODIANS = [
  { dpName: "ORBIS FINANCIAL", pmsName: null },
  { dpName: "360 ONE", pmsName: "360 ONE" },
  { dpName: "IIFL WEALTH", pmsName: "IIFL" },
  { dpName: "NUVAMA", pmsName: "Nuvama" },
  { dpName: "CENTRUM", pmsName: "Centrum" },
];

function classifyDpAccount(dpName: string): { classification: "DIRECT" | "PMS" | "AIF" | "UNKNOWN"; pmsName: string | null } {
  const upper = dpName.toUpperCase();

  for (const broker of KNOWN_DIRECT_BROKERS) {
    if (upper.includes(broker)) {
      return { classification: "DIRECT", pmsName: null };
    }
  }

  for (const pms of KNOWN_PMS_CUSTODIANS) {
    if (upper.includes(pms.dpName)) {
      return { classification: "PMS", pmsName: pms.pmsName || dpName };
    }
  }

  if (upper.includes("HDFC BANK") || upper.includes("KOTAK MAHINDRA BANK") ||
      upper.includes("AXIS BANK") || upper.includes("SBI ") ||
      upper.includes("ICICI BANK") || upper.includes("YES BANK") ||
      upper.includes("INDUSIND BANK") || upper.includes("IDBI BANK") ||
      upper.includes("PUNJAB NATIONAL") || upper.includes("CANARA BANK") ||
      upper.includes("BANK OF BARODA") || upper.includes("UNION BANK") ||
      upper.includes("FEDERAL BANK") || upper.includes("BANDHAN BANK")) {
    return { classification: "DIRECT", pmsName: null };
  }

  return { classification: "UNKNOWN", pmsName: null };
}

function parseIndianNumber(str: string): number {
  if (!str) return 0;
  const cleaned = str.replace(/[`,\s₹`]/g, "").replace(/See\s*Note/i, "");
  if (!cleaned || cleaned === "-" || cleaned === "—") return 0;
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function extractIsin(line: string): string | null {
  const match = line.match(/\b(INE[A-Z0-9]{9}|INF[A-Z0-9]{9})\b/);
  return match ? match[1] : null;
}

function isMfCentralSummary(rows: TextRow[]): boolean {
  return rows.some(row => /Consolidated Account Summary/i.test(row.line))
    && rows.some(row => row.line.includes("SoA Holdings"))
    && rows.some(row => row.line.includes("Scheme Details") && row.line.includes("NAV Date"));
}

function normalizeMfCentralSchemeName(value: string): string {
  return value
    .toUpperCase()
    .replace(/\((?:FORMERLY(?: KNOWN AS)?|ERSTWHILE)[^)]*\)/g, " ")
    .replace(/\bFORMERLY KNOWN AS\b.*$/g, " ")
    .replace(/\bERSTWHILE\b.*$/g, " ")
    .replace(/\bINCOME DISTRIBUTION CUM CAPITAL WITHDRAWAL\b/g, " IDCW ")
    .replace(/\bDIVIDEND\b/g, " IDCW ")
    .replace(/\bCUMULATIVE\b/g, " GROWTH ")
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mfCentralPlanAndOptionMatch(source: string, candidate: string): boolean {
  const sourceDirect = /\bDIRECT\b/.test(source);
  const candidateDirect = /\bDIRECT\b/.test(candidate);
  if (sourceDirect !== candidateDirect) return false;

  const sourceIdcw = /\bIDCW\b/.test(source);
  const candidateIdcw = /\bIDCW\b/.test(candidate);
  const sourceGrowth = /\bGROWTH\b/.test(source);
  const candidateGrowth = /\bGROWTH\b/.test(candidate);
  if (sourceIdcw && !candidateIdcw) return false;
  if (sourceGrowth && !candidateGrowth) return false;
  if (sourceIdcw && candidateGrowth && !candidateIdcw) return false;
  if (sourceGrowth && candidateIdcw && !candidateGrowth) return false;

  const exactMarkers = [
    "INSTITUTIONAL", "RETAIL", "BONUS", "DAILY", "WEEKLY", "FORTNIGHTLY",
    "MONTHLY", "QUARTERLY", "ANNUAL", "YEARLY",
  ];
  for (const marker of exactMarkers) {
    if (source.includes(` ${marker} `) !== candidate.includes(` ${marker} `)) return false;
  }
  for (const planLetter of ["A", "B", "C"]) {
    const pattern = new RegExp(`\\bPLAN ${planLetter}\\b`);
    if (pattern.test(source) !== pattern.test(candidate)) return false;
  }
  return true;
}

type MfCentralSchemeCandidate = { code: string; isin: string };

function mfCentralSourceMatchesBase(source: string, base: string): boolean {
  const trimmedSource = source.trim();
  if (trimmedSource === base) return true;
  if (!trimmedSource.startsWith(`${base} `)) return false;
  const suffix = trimmedSource.slice(base.length).trim();
  const allowedSuffixTokens = new Set([
    "DIRECT", "REGULAR", "GROWTH", "IDCW", "PLAN", "OPTION", "PAYOUT",
    "REINVESTMENT", "DAILY", "WEEKLY", "FORTNIGHTLY", "MONTHLY",
    "QUARTERLY", "ANNUAL", "YEARLY", "HALF", "HALFYEARLY", "BONUS",
  ]);
  return suffix.split(" ").every(token => allowedSuffixTokens.has(token));
}

function exactMfCentralCandidateIsin(
  source: string,
  candidate: string,
  scheme: Pick<AmfiScheme, "isinGrowth" | "isinPayout" | "isinReinvestment">,
): string | null {
  const candidateIdcw = /\bIDCW\b/.test(candidate);
  if (!candidateIdcw) return scheme.isinGrowth;

  const sourceReinvestment = /\bREINVESTMENT\b/.test(source);
  const sourcePayout = /\bPAYOUT\b/.test(source);
  if (sourceReinvestment) return scheme.isinReinvestment;
  if (sourcePayout) return scheme.isinPayout;
  const optionIsins = new Set([scheme.isinPayout, scheme.isinReinvestment].filter(Boolean));
  return optionIsins.size === 1 ? Array.from(optionIsins)[0]! : null;
}

function findMfCentralSchemeCandidates(
  schemeName: string,
  schemes: Map<string, Pick<AmfiScheme, "schemeName" | "navName" | "isinGrowth" | "isinPayout" | "isinReinvestment">>,
): MfCentralSchemeCandidate[] {
  const source = ` ${normalizeMfCentralSchemeName(schemeName)} `;
  const matches: MfCentralSchemeCandidate[] = [];
  for (const [code, scheme] of schemes) {
    const base = normalizeMfCentralSchemeName(scheme.schemeName);
    if (!base || !mfCentralSourceMatchesBase(source, base)) continue;
    const candidate = ` ${normalizeMfCentralSchemeName(scheme.navName || scheme.schemeName)} `;
    if (!mfCentralPlanAndOptionMatch(source, candidate)) continue;
    const isin = exactMfCentralCandidateIsin(source, candidate, scheme);
    if (!isin || !/^INF[A-Z0-9]{9}$/.test(isin)) continue;
    matches.push({ code, isin });
  }
  return matches;
}

export function resolveMfCentralSummaryIsin(
  schemeName: string,
  schemes: Map<string, Pick<AmfiScheme, "schemeName" | "navName" | "isinGrowth" | "isinPayout" | "isinReinvestment">>,
): string | null {
  const matchingIsins = new Set(findMfCentralSchemeCandidates(schemeName, schemes).map(candidate => candidate.isin));
  return matchingIsins.size === 1 ? Array.from(matchingIsins)[0] : null;
}

function mfCentralDateToIso(value: string): string | null {
  const named = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim());
  const numeric = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
  const months: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
  };
  if (named) {
    const month = months[named[2].toLowerCase()];
    return month ? `${named[3]}-${month}-${named[1]}` : null;
  }
  return numeric ? `${numeric[3]}-${numeric[2]}-${numeric[1]}` : null;
}

type MfCentralHistoryLoader = (
  schemeCode: string,
) => Promise<{ data?: Array<{ date: string; nav: string }> } | null>;

export async function resolveMfCentralSummaryIsinAtDate(
  schemeName: string,
  navDate: string,
  navText: string,
  schemes: Map<string, Pick<AmfiScheme, "schemeName" | "navName" | "isinGrowth" | "isinPayout" | "isinReinvestment">>,
  loadHistory: MfCentralHistoryLoader = (schemeCode) => fetchNavHistory(schemeCode, 0),
): Promise<string | null> {
  const candidates = findMfCentralSchemeCandidates(schemeName, schemes);
  const candidateIsins = new Set(candidates.map(candidate => candidate.isin));
  if (candidateIsins.size === 1) return Array.from(candidateIsins)[0];
  if (candidateIsins.size === 0) return null;

  const expectedDate = mfCentralDateToIso(navDate);
  const expectedNav = parseIndianNumber(navText);
  if (!expectedDate || !Number.isFinite(expectedNav) || expectedNav <= 0) return null;
  const decimals = navText.includes(".") ? navText.split(".").at(-1)!.replace(/\D/g, "").length : 0;
  const tolerance = 0.5 * (10 ** -decimals) + 1e-9;
  const datedMatches = await Promise.all(candidates.map(async candidate => {
    const history = await loadHistory(candidate.code);
    const point = history?.data?.find(entry => mfCentralDateToIso(entry.date) === expectedDate);
    if (!point) return null;
    const nav = Number.parseFloat(point.nav);
    return Number.isFinite(nav) && Math.abs(nav - expectedNav) <= tolerance ? candidate.isin : null;
  }));
  const matchingIsins = new Set(datedMatches.filter((isin): isin is string => !!isin));
  return matchingIsins.size === 1 ? Array.from(matchingIsins)[0] : null;
}

type MfCentralSummaryRawHolding = {
  schemeName: string;
  folioNo: string;
  units: number;
  totalCost: number;
  currentNav: number;
  navDate: string;
  navText: string;
  currentValue: number;
  isDemat: boolean;
  pageNumber: number;
  sourceLine: string;
};

export function parseMfCentralSummaryHoldings(
  rows: TextRow[],
): {
  holdings: MfCentralSummaryRawHolding[];
  malformedRows: number;
  malformedHoldings: Array<{
    schemeName: string | null;
    folioNo: string | null;
    units: number | null;
    totalCost: number | null;
    currentNav: number | null;
    navDate: string | null;
    currentValue: number | null;
    isDemat: boolean;
    pageNumber: number;
    sourceLine: string;
    missingFields: string[];
  }>;
} {
  const parsed: MfCentralSummaryRawHolding[] = [];
  const malformedHoldings: Array<{
    schemeName: string | null;
    folioNo: string | null;
    units: number | null;
    totalCost: number | null;
    currentNav: number | null;
    navDate: string | null;
    currentValue: number | null;
    isDemat: boolean;
    pageNumber: number;
    sourceLine: string;
    missingFields: string[];
  }> = [];
  let malformedRows = 0;
  const folioPattern = /^\d{3,}(?:\/\d+)?$/;
  const pageNumbers = Array.from(new Set(rows.map(row => row.pageIdx))).sort((a, b) => a - b);
  for (const pageIdx of pageNumbers) {
    const pageRows = rows.filter(row => row.pageIdx === pageIdx);
    if (!pageRows.some(row => row.line.includes("Scheme Details") && row.line.includes("NAV Date"))) continue;
    const isDemat = pageRows.some(row => row.line.includes("Client Id") && row.line.includes("Scheme Details"));
    const dataRows = pageRows
      .filter(row => {
        const hasIdentifier = row.items.some(item => item.x < 90 && folioPattern.test(item.text));
        const hasNavDate = row.items.some(item =>
          item.x >= 500 && item.x < 590 && /^\d{2}-[A-Za-z]{3}-\d{4}$/.test(item.text));
        const numericToken = (text: string) => /^(?:-|—|\(?[\d,]+(?:\.\d+)?\)?)$/.test(text.trim());
        const hasUnits = row.items.some(item => item.x >= 430 && item.x < 500 && numericToken(item.text));
        const hasCurrentValue = row.items.some(item => item.x >= 660 && item.x < 750 && numericToken(item.text));
        // Identifier and NAV date are reviewable identity fields, not row-discovery
        // prerequisites. Discover from any strong physical-row signal so a damaged
        // field cannot make the source row disappear before completeness checks.
        return hasIdentifier || (hasNavDate && (hasUnits || hasCurrentValue)) || (hasUnits && hasCurrentValue);
      })
      .sort((a, b) => b.y - a.y);

    for (let index = 0; index < dataRows.length; index++) {
      const row = dataRows[index];
      const upperY = index === 0 ? 440 : (dataRows[index - 1].y + row.y) / 2;
      const lowerY = index === dataRows.length - 1 ? 40 : (row.y + dataRows[index + 1].y) / 2;
      const schemeName = pageRows
        .filter(candidate => candidate.y <= upperY && candidate.y >= lowerY)
        .sort((a, b) => b.y - a.y)
        .flatMap(candidate => candidate.items.filter(item => item.x >= 90 && item.x < 330).map(item => item.text))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const folioNo = row.items.find(item => item.x < 90 && folioPattern.test(item.text))?.text || "";
      const numericInBand = (minX: number, maxX: number) => row.items
        .filter(item => item.x >= minX && item.x < maxX && /^(?:-|—|\(?[\d,]+(?:\.\d+)?\)?)$/.test(item.text.trim()))
        .map(item => ({
          value: /^[-—]$/.test(item.text.trim()) ? 0 : parseIndianNumber(item.text),
          text: item.text,
        }));
      const invested = numericInBand(330, 430).at(-1);
      const units = numericInBand(430, 500).at(-1);
      const nav = numericInBand(590, 660).at(-1);
      const currentValue = numericInBand(660, 750).at(-1);
      const navDate = row.items.find(item =>
        item.x >= 500 && item.x < 590 && /^\d{2}-[A-Za-z]{3}-\d{4}$/.test(item.text))?.text || "";
      const missingFields = [
        !schemeName ? "scheme name" : null,
        !folioNo ? (isDemat ? "client ID" : "folio") : null,
        !invested ? "invested value" : null,
        !units ? "units" : null,
        !navDate ? "NAV date" : null,
        !nav ? "NAV" : null,
        !currentValue ? "current value" : null,
      ].filter((value): value is string => !!value);
      if (missingFields.length || !units || !invested || !nav || !currentValue) {
        malformedRows++;
        malformedHoldings.push({
          schemeName: schemeName || null,
          folioNo: folioNo || null,
          units: units?.value ?? null,
          totalCost: invested?.value ?? null,
          currentNav: nav?.value ?? null,
          navDate: navDate || null,
          currentValue: currentValue?.value ?? null,
          isDemat,
          pageNumber: pageIdx + 1,
          sourceLine: row.line,
          missingFields,
        });
        continue;
      }
      parsed.push({
        schemeName,
        folioNo,
        units: units.value,
        totalCost: invested.value,
        currentNav: nav.value,
        navDate,
        navText: nav.text,
        currentValue: currentValue.value,
        isDemat,
        pageNumber: pageIdx + 1,
        sourceLine: row.line,
      });
    }
  }
  return { holdings: parsed, malformedRows, malformedHoldings };
}

async function parseMfCentralSummary(rows: TextRow[]): Promise<CasParseResult> {
  const panRow = rows.find(row => /PAN\s*:\s*[A-Z]{5}\d{4}[A-Z]/i.test(row.line));
  const panNumber = panRow?.line.match(/PAN\s*:\s*([A-Z]{5}\d{4}[A-Z])/i)?.[1]?.toUpperCase() || null;
  const holderName = panRow
    ? rows
      .filter(row => row.pageIdx === panRow.pageIdx && row.y < panRow.y && row.y >= panRow.y - 35)
      .find(row => row.items.some(item => item.x < 300) && /^[A-Za-z][A-Za-z .'-]{2,}$/.test(row.line))?.line || ""
    : "";
  const rawDate = rows
    .map(row => row.line.match(/As on Date:\s*(\d{2})-([A-Za-z]{3,4})-(\d{4})/i))
    .find(Boolean);
  const month = rawDate?.[2]?.slice(0, 3);
  const statementDate = rawDate ? `${rawDate[1]}-${month?.[0].toUpperCase()}${month?.slice(1).toLowerCase()}-${rawDate[3]}` : null;
  const { holdings: rawHoldings, malformedRows, malformedHoldings } = parseMfCentralSummaryHoldings(rows);
  const dematRows = rawHoldings.filter(row => row.isDemat);
  const soaRows = rawHoldings.filter(row => !row.isDemat);
  const schemes = await fetchAmfiSchemeMaster();
  const schemeMasterUnavailable = schemes.size === 0;
  const unresolvedPositive: MfCentralSummaryRawHolding[] = [];
  const folios: CasMutualFund[] = [];
  const dematMutualFunds: CasDematMutualFund[] = [];

  for (const row of soaRows) {
    const isin = await resolveMfCentralSummaryIsinAtDate(
      row.schemeName,
      row.navDate,
      row.navText,
      schemes,
    );
    if (!isin) {
      if (row.units > 0 || row.currentValue > 0) {
        unresolvedPositive.push(row);
        folios.push({
          isin: "",
          schemeName: row.schemeName,
          folioNo: row.folioNo,
          units: row.units,
          avgCost: row.units > 0 ? row.totalCost / row.units : null,
          totalCost: row.totalCost,
          currentNav: row.currentNav,
          currentValue: row.currentValue,
          unrealisedGain: row.currentValue - row.totalCost,
          annualisedReturn: null,
          isDebtFund: /liquid|duration|money market|medium term|dynamic bond|corporate bond|credit risk|gilt|floater|overnight|debt|income|short term|bond/i.test(row.schemeName),
          sourceIssue: "AMFI_IDENTITY_REQUIRED",
        });
      }
      continue;
    }
    folios.push({
      isin,
      schemeName: row.schemeName,
      folioNo: row.folioNo,
      units: row.units,
      avgCost: row.units > 0 ? row.totalCost / row.units : null,
      totalCost: row.totalCost,
      currentNav: row.currentNav,
      currentValue: row.currentValue,
      unrealisedGain: row.currentValue - row.totalCost,
      annualisedReturn: null,
      isDebtFund: /liquid|duration|money market|medium term|dynamic bond|corporate bond|credit risk|gilt|floater|overnight|debt|income|short term|bond/i.test(row.schemeName),
    });
  }

  for (const row of dematRows.filter(row => row.units > 0 || row.currentValue > 0)) {
    const isin = await resolveMfCentralSummaryIsinAtDate(
      row.schemeName,
      row.navDate,
      row.navText,
      schemes,
    );
    dematMutualFunds.push({
      isin: isin ?? "",
      schemeName: row.schemeName,
      folioNo: null,
      clientId: row.folioNo,
      pageNumber: row.pageNumber,
      units: row.units,
      avgCost: row.units > 0 ? row.totalCost / row.units : null,
      totalCost: row.totalCost,
      currentNav: row.currentNav,
      currentValue: row.currentValue,
      unrealisedGain: row.currentValue - row.totalCost,
      annualisedReturn: null,
      isDebtFund: /liquid|duration|money market|medium term|dynamic bond|corporate bond|credit risk|gilt|floater|overnight|debt|income|short term|bond/i.test(row.schemeName),
      sourceIssue: isin ? undefined : "AMFI_IDENTITY_REQUIRED",
    });
  }

  const recoverableMalformed = malformedHoldings.filter(row =>
    !!row.schemeName && row.units != null && row.currentValue != null && !row.isDemat);
  const blockingMalformed = malformedHoldings.filter(row =>
    !row.isDemat && (!row.schemeName || row.units == null || row.currentValue == null));
  for (const row of recoverableMalformed) {
    folios.push({
      isin: "",
      schemeName: row.schemeName!,
      folioNo: row.folioNo,
      units: row.units!,
      avgCost: row.totalCost != null && row.units! > 0 ? row.totalCost / row.units! : null,
      totalCost: row.totalCost,
      currentNav: row.currentNav,
      currentValue: row.currentValue!,
      unrealisedGain: row.totalCost != null ? row.currentValue! - row.totalCost : null,
      annualisedReturn: null,
      isDebtFund: /liquid|duration|money market|medium term|dynamic bond|corporate bond|credit risk|gilt|floater|overnight|debt|income|short term|bond/i.test(row.schemeName!),
      sourceIssue: "SOURCE_VALUES_INCOMPLETE",
    });
  }

  const sourceExceptions: CasSourceException[] = [
    ...unresolvedPositive.map(row => ({
      kind: "UNMATCHED_POSITIVE_SOA" as const,
      severity: "REVIEW" as const,
      schemeName: row.schemeName,
      identifier: row.folioNo,
      pageNumber: row.pageNumber,
      units: row.units,
      currentValue: row.currentValue,
      missingFields: ["AMFI identity"],
      message: "Choose the exact public AMFI scheme in the reconciliation review.",
    })),
    ...malformedHoldings.map(row => {
      const recoverable = !row.isDemat && !!row.schemeName && row.units != null && row.currentValue != null;
      return {
        kind: "UNREADABLE_TABLE_ROW" as const,
        severity: (row.isDemat ? "BLOCKING" : recoverable ? "REVIEW" : "BLOCKING") as "INFO" | "REVIEW" | "BLOCKING",
        schemeName: row.schemeName,
        identifier: row.folioNo,
        pageNumber: row.pageNumber,
        units: row.units,
        currentValue: row.currentValue,
        missingFields: row.missingFields,
        message: row.isDemat
          ? "This demat row is incomplete and cannot be verified against a custody account."
          : recoverable
            ? "The row is retained for identity review; no value has been dropped."
            : "The row is missing a scheme name, units, or current value and must be recovered before reconciliation can start.",
      };
    }),
    ...dematRows.filter(row => row.units > 0 || row.currentValue > 0).map(row => ({
      kind: "DEMAT_MF_ROW" as const,
      severity: "REVIEW" as const,
      schemeName: row.schemeName,
      identifier: row.folioNo,
      pageNumber: row.pageNumber,
      units: row.units,
      currentValue: row.currentValue,
      missingFields: [],
      message: "Held in demat form; it will be verified against the exact custody client account and will never be imported as a folio.",
    })),
  ];

  const errors: string[] = [];
  if (schemeMasterUnavailable) {
    errors.push("The AMFI scheme master is temporarily unavailable. Positive SoA rows are retained as review exceptions.");
  } else if (unresolvedPositive.length) {
    errors.push(`${unresolvedPositive.length} positive-balance SoA holding${unresolvedPositive.length === 1 ? "" : "s"} require${unresolvedPositive.length === 1 ? "s" : ""} an exact AMFI selection and ${unresolvedPositive.length === 1 ? "has" : "have"} been retained for review.`);
  }
  if (dematMutualFunds.length) {
    errors.push(`${dematMutualFunds.length} demat mutual-fund row${dematMutualFunds.length === 1 ? "" : "s"} will be verified against exact custody client IDs during reconciliation.`);
  }
  if (recoverableMalformed.length) {
    errors.push(`${recoverableMalformed.length} MF Central table row${recoverableMalformed.length === 1 ? "" : "s"} had incomplete secondary fields but ${recoverableMalformed.length === 1 ? "was" : "were"} retained for review.`);
  }
  if (blockingMalformed.length) {
    errors.push(`${blockingMalformed.length} MF Central table row${blockingMalformed.length === 1 ? "" : "s"} ${blockingMalformed.length === 1 ? "is" : "are"} missing a scheme name, units, or current value and block reconciliation.`);
  }
  if (!folios.length && !dematMutualFunds.length) {
    errors.push("No identity-safe mutual-fund folios could be resolved from this MF Central summary.");
  }
  const totalValue = folios.reduce((sum, folio) => sum + folio.currentValue, 0);
  console.log(`[cas-parse] MF Central summary: ${folios.length} SoA rows retained; ${unresolvedPositive.length} require AMFI review; ${malformedRows} malformed; ${dematRows.length} demat rows separated`);
  return {
    holderName,
    panNumber,
    statementDate,
    portfolioValue: totalValue + dematMutualFunds.reduce((sum, row) => sum + row.currentValue, 0),
    dpAccounts: [],
    mutualFunds: { folios, totalValue },
    dematMutualFunds,
    fixedIncomeHoldings: [],
    insurancePolicies: [],
    errors,
    sourceExceptions,
  };
}

async function extractAllRows(data: Uint8Array, password: string): Promise<TextRow[]> {
  const loadingTask = pdfjs.getDocument({ data, password });
  const doc = await loadingTask.promise;
  const allRows: TextRow[] = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();

    const rawItems: { x: number; y: number; text: string }[] = [];
    for (const item of content.items as any[]) {
      if (!item.str || !item.str.trim()) continue;
      rawItems.push({
        x: Math.round(item.transform[4]),
        y: item.transform[5],
        text: item.str.trim(),
      });
    }
    rawItems.sort((a, b) => b.y - a.y);

    const rowMap: Record<number, TextItem[]> = {};
    const yBuckets: number[] = [];
    for (const item of rawItems) {
      let assignedY = Math.round(item.y);
      for (const existingY of yBuckets) {
        if (Math.abs(item.y - existingY) <= 2) {
          assignedY = Math.round(existingY);
          break;
        }
      }
      if (!yBuckets.some(ey => Math.abs(item.y - ey) <= 2)) {
        yBuckets.push(item.y);
      }
      if (!rowMap[assignedY]) rowMap[assignedY] = [];
      rowMap[assignedY].push({ x: item.x, text: item.text });
    }

    const rows = Object.entries(rowMap)
      .map(([yStr, items]) => {
        const y = Number(yStr);
        const sorted = items.sort((a, b) => a.x - b.x);
        return { y, items: sorted, line: sorted.map(r => r.text).join(" "), pageIdx: i };
      })
      .sort((a, b) => b.y - a.y);

    allRows.push(...rows);
  }

  await doc.destroy();
  return allRows;
}

function isCdslFormat(rows: TextRow[]): boolean {
  return rows.some(r => r.line.includes("Current Bal.") && r.line.includes("Safekeep Bal."));
}

function parseCdslHolding(rows: TextRow[], startIdx: number): { holding: CasHolding | null; endIdx: number } {
  const row = rows[startIdx];
  const isin = extractIsin(row.line);
  if (!isin) return { holding: null, endIdx: startIdx + 1 };

  let companyName = "";
  let quantity = 0;
  let marketPrice: number | null = null;
  let currentValue = 0;

  const isinItem = row.items.find(it => it.text === isin);
  if (!isinItem) return { holding: null, endIdx: startIdx + 1 };

  const securityItems = row.items.filter(it => it.x >= 80 && it.x < 210);
  const balItems = row.items.filter(it => it.x >= 210 && it.x < 430);
  const priceItems = row.items.filter(it => it.x >= 430 && it.x < 530);
  const valueItems = row.items.filter(it => it.x >= 530);

  companyName = securityItems.map(it => it.text).join(" ");

  if (balItems.length > 0) {
    quantity = parseIndianNumber(balItems[0].text);
  }
  if (priceItems.length > 0) {
    marketPrice = parseIndianNumber(priceItems[0].text) || null;
  }
  if (valueItems.length > 0) {
    currentValue = parseIndianNumber(valueItems[0].text);
  }

  let endIdx = startIdx + 1;
  for (let j = startIdx + 1; j < Math.min(startIdx + 6, rows.length); j++) {
    const nextRow = rows[j];
    const nextIsin = extractIsin(nextRow.line);
    if (nextIsin || nextRow.line.includes("Sub Total") || nextRow.line.includes("Total") ||
        nextRow.line.includes("Demat Account") || nextRow.line.includes("Mutual Fund")) {
      break;
    }
    const nextSecItems = nextRow.items.filter(it => it.x >= 80 && it.x < 210);
    if (nextSecItems.length > 0) {
      const text = nextSecItems.map(it => it.text).join(" ");
      if (text && /^[A-Z#]/.test(text) && !text.match(/^\d/)) {
        companyName += " " + text;
      }
    }
    endIdx = j + 1;
  }

  companyName = cleanEquityName(companyName);

  if (quantity <= 0 && currentValue <= 0) return { holding: null, endIdx };

  return {
    holding: {
      isin,
      companyName,
      quantity,
      marketPrice,
      currentValue,
      faceValue: null,
      ticker: null,
    },
    endIdx,
  };
}

function parseNsdlEquityHolding(rows: TextRow[], startIdx: number): { holding: CasHolding | null; endIdx: number } {
  const row = rows[startIdx];
  const isin = extractIsin(row.line);
  if (!isin) return { holding: null, endIdx: startIdx + 1 };

  const isMf = isin.startsWith("INF");

  const parts = row.items;
  const isinIdx = parts.findIndex(p => p.text === isin || p.text.includes(isin));
  if (isinIdx < 0) return { holding: null, endIdx: startIdx + 1 };

  // Company name may appear BEFORE the ISIN in NSDL PDFs (left column layout)
  const beforeIsin = parts.slice(0, isinIdx);
  const beforeName = beforeIsin
    .filter(p => {
      const cleaned = p.text.replace(/[`,\s]/g, "");
      return !/^-?[\d,]+\.?\d*$/.test(cleaned) && !p.text.includes("See Note");
    })
    .map(p => p.text).join(" ").trim();

  const textParts = parts.slice(isinIdx + 1);
  let companyName = beforeName;
  const numberParts: string[] = [];

  for (const p of textParts) {
    const cleaned = p.text.replace(/[`,\s]/g, "");
    if (/^-?[\d,]+\.?\d*$/.test(cleaned) || p.text.includes("See Note")) {
      numberParts.push(p.text);
    } else {
      companyName += (companyName ? " " : "") + p.text;
    }
  }

  let ticker: string | null = null;
  let companyContinuation = "";
  let endIdx = startIdx + 1;

  for (let j = startIdx + 1; j < Math.min(startIdx + 5, rows.length); j++) {
    const nextRow = rows[j];
    const nextLine = nextRow.line;
    if (extractIsin(nextLine) || nextLine.includes("Sub Total") || nextLine.includes("Total")) break;

    const tickerMatch = nextLine.match(/^([A-Z][A-Z0-9]+)\.(NSE|BSE)/);
    if (tickerMatch) {
      ticker = tickerMatch[1] + (tickerMatch[2] === "NSE" ? ".NS" : ".BO");
      const restOfLine = nextLine.substring(tickerMatch[0].length).trim();
      if (restOfLine && /^[A-Z]/.test(restOfLine)) {
        companyContinuation += " " + restOfLine;
      }
      endIdx = j + 1;
      continue;
    }
    if (nextLine === "NOT LISTED" || nextLine.startsWith("NOT AVAILABLE")) {
      endIdx = j + 1;
      continue;
    }
    if (nextLine.startsWith("of which")) {
      endIdx = j + 1;
      continue;
    }
    if (/^[A-Z]/.test(nextLine) && !/^[\d,]+\./.test(nextLine)) {
      companyContinuation += " " + nextLine;
      endIdx = j + 1;
    } else {
      break;
    }
  }

  companyName = cleanEquityName((companyName + companyContinuation).trim());

  const nums = numberParts.map(n => n.replace(/See\s*Note/gi, "0"));
  let faceValue: number | null = null;
  let quantity = 0;
  let marketPrice: number | null = null;
  let currentValue = 0;

  if (nums.length >= 4) {
    faceValue = parseIndianNumber(nums[0]);
    quantity = parseIndianNumber(nums[1]);
    marketPrice = parseIndianNumber(nums[2]) || null;
    currentValue = parseIndianNumber(nums[3]);
  } else if (nums.length >= 3) {
    quantity = parseIndianNumber(nums[0]);
    marketPrice = parseIndianNumber(nums[1]) || null;
    currentValue = parseIndianNumber(nums[2]);
  } else if (nums.length >= 2) {
    quantity = parseIndianNumber(nums[0]);
    currentValue = parseIndianNumber(nums[1]);
  }

  if (quantity <= 0 && currentValue <= 0) return { holding: null, endIdx };

  return {
    holding: {
      isin,
      companyName,
      quantity,
      marketPrice,
      currentValue,
      faceValue,
      ticker,
      isMutualFund: isMf,
    },
    endIdx,
  };
}

function parseNsdlMfHolding(rows: TextRow[], startIdx: number): { holding: CasHolding | null; endIdx: number } {
  const row = rows[startIdx];
  const isin = extractIsin(row.line);
  if (!isin) return { holding: null, endIdx: startIdx + 1 };

  const parts = row.items;
  const isinIdx = parts.findIndex(p => p.text.includes(isin));
  if (isinIdx < 0) return { holding: null, endIdx: startIdx + 1 };

  const afterIsin = parts.slice(isinIdx + 1);
  let schemeName = "";
  const numItems: string[] = [];

  for (const p of afterIsin) {
    const cleaned = p.text.replace(/[`,\s]/g, "");
    if (/^\d{7,}$/.test(cleaned) && !cleaned.includes(".")) {
      continue;
    }
    if (/^-?[\d,]+\.?\d*$/.test(cleaned)) {
      numItems.push(p.text);
    } else {
      schemeName += (schemeName ? " " : "") + p.text;
    }
  }

  let endIdx = startIdx + 1;
  for (let j = startIdx + 1; j < Math.min(startIdx + 4, rows.length); j++) {
    const nextLine = rows[j].line;
    if (extractIsin(nextLine) || nextLine.includes("Sub Total") || nextLine.includes("Total")) break;
    if (/^[A-Z]/.test(nextLine) && !/^[\d,]/.test(nextLine) && !nextLine.includes("NOT ")) {
      schemeName += " " + nextLine;
    }
    endIdx = j + 1;
  }

  const filteredNums = numItems.filter(n => {
    const cleanNum = n.replace(/[,\s]/g, "");
    if (/^\d{7,}$/.test(cleanNum) && !cleanNum.includes(".")) return false;
    return true;
  });

  let quantity = 0;
  let marketPrice: number | null = null;
  let currentValue = 0;

  if (filteredNums.length >= 3) {
    quantity = parseIndianNumber(filteredNums[0]);
    marketPrice = parseIndianNumber(filteredNums[1]);
    currentValue = parseIndianNumber(filteredNums[2]);
  } else if (filteredNums.length >= 2) {
    quantity = parseIndianNumber(filteredNums[0]);
    currentValue = parseIndianNumber(filteredNums[1]);
  }

  if (marketPrice && marketPrice > 10000 && currentValue > 0 && quantity > 0) {
    marketPrice = currentValue / quantity;
  }

  if (quantity > 10000000 && currentValue > 0 && marketPrice && marketPrice > 0) {
    quantity = Math.round((currentValue / marketPrice) * 1000) / 1000;
  }

  if (quantity <= 0 && currentValue <= 0) return { holding: null, endIdx };

  return {
    holding: {
      isin,
      companyName: schemeName.trim(),
      quantity,
      marketPrice,
      currentValue,
      faceValue: null,
      ticker: null,
      isMutualFund: true,
    },
    endIdx,
  };
}

type FixedIncomeType = CasFixedIncomeHolding["instrumentType"];

function parseNsdlFixedIncomeHolding(rows: TextRow[], startIdx: number, instrumentType: FixedIncomeType): { holding: CasFixedIncomeHolding | null; endIdx: number } {
  const row = rows[startIdx];
  const isin = extractIsin(row.line);
  if (!isin) return { holding: null, endIdx: startIdx + 1 };

  console.log(`[cas-parse] FI raw dump for ${isin} starting at row ${startIdx}:`);
  for (let d = startIdx; d < Math.min(startIdx + 15, rows.length); d++) {
    const r = rows[d];
    const itemTexts = r.items.map((it: any) => `"${it.text}"(x=${it.x || '?'})`).join(', ');
    console.log(`[cas-parse]   row[${d}] y=${r.y} line="${r.line.substring(0, 100)}" items=[${itemTexts}]`);
    if (r.line.includes("Sub Total") || (r.line.includes("Mutual Fund") && d > startIdx + 2)) break;
  }

  let preIsinName = "";
  for (let b = startIdx - 1; b >= Math.max(0, startIdx - 5); b--) {
    const bRow = rows[b];
    const bLine = bRow.line;
    if (/Corporate\s+Bond|Government\s+Sec|Sovereign\s+Gold|Money\s+Market|Securitised|Preference\s+Share|Sub\s+Total|Demat\s+Account|Total\b/i.test(bLine)) break;
    if (extractIsin(bLine)) break;
    // Skip column header rows (e.g. "ISIN Company Name Coupon Rate...")
    if (/\bISIN\b|Company Name|Coupon Rate|Face Value|Market Price|Per Bond/i.test(bLine)) continue;
    const cleaned = bLine.replace(/[`,\s]/g, "");
    if (/^-?[\d,]+\.?\d*$/.test(cleaned)) continue;
    if (bLine.length > 2 && !bLine.match(/^\d/)) {
      preIsinName = preIsinName ? `${bLine} ${preIsinName}` : bLine;
    }
  }

  const allItems: { text: string }[] = [...row.items];
  let endIdx = startIdx + 1;

  for (let j = startIdx + 1; j < Math.min(startIdx + 15, rows.length); j++) {
    const nextRow = rows[j];
    const nextLine = nextRow.line;
    if (extractIsin(nextLine)) {
      console.log(`[cas-parse] FI collect: break at row ${j} — found ISIN in "${nextLine.substring(0, 60)}"`);
      break;
    }
    if (nextLine.includes("Sub Total") || nextLine === "Total" || nextLine.match(/^Total\s/)) {
      for (const item of nextRow.items) {
        const cleaned = item.text.replace(/[`,\s]/g, "");
        if (/^[\d,]+\.?\d*$/.test(cleaned) && cleaned.length > 0) {
          allItems.push(item);
          console.log(`[cas-parse] FI collect: captured Sub Total value "${item.text}" before break`);
        }
      }
      endIdx = j + 1;
      console.log(`[cas-parse] FI collect: break at row ${j} — Sub Total/Total`);
      break;
    }
    if (nextLine.includes("Demat Account") || nextLine.includes("Mutual Fund Folios")) {
      console.log(`[cas-parse] FI collect: break at row ${j} — new section boundary`);
      break;
    }
    if (/^(Equities|Government Sec|Sovereign Gold|Preference Shares)/i.test(nextLine)) {
      console.log(`[cas-parse] FI collect: break at row ${j} — new asset section`);
      break;
    }
    if (/of which locked/i.test(nextLine)) {
      for (const item of nextRow.items) {
        const cleaned = item.text.replace(/[`,\s]/g, "");
        if (/^[\d,]+\.?\d*$/.test(cleaned) && cleaned.length > 0) {
          allItems.push(item);
          console.log(`[cas-parse] FI collect: captured locked-in quantity "${item.text}"`);
        }
      }
      endIdx = j + 1;
      continue;
    }
    console.log(`[cas-parse] FI collect: adding row ${j} items: "${nextLine.substring(0, 80)}"`);
    for (const item of nextRow.items) {
      allItems.push(item);
    }
    endIdx = j + 1;
  }

  const isinIdx = allItems.findIndex(p => p.text === isin || p.text.includes(isin));
  if (isinIdx < 0) return { holding: null, endIdx };

  const textParts = allItems.slice(isinIdx + 1);
  let companyName = "";
  const numberParts: string[] = [];
  const textFragments: string[] = [];

  for (const p of textParts) {
    const cleaned = p.text.replace(/[`,\s]/g, "");
    if (/^-?[\d,]+\.?\d*$/.test(cleaned) && cleaned.length > 0) {
      numberParts.push(p.text);
    } else if (/Not\s*Available/i.test(p.text) || p.text === "N/A") {
      numberParts.push("0");
    } else if (/of which locked/i.test(p.text)) {
      continue;
    } else {
      textFragments.push(p.text);
    }
  }

  let couponRate: string | null = null;
  let maturityDate: string | null = null;
  const nameFragments: string[] = [];

  for (const t of textFragments) {
    if (t.match(/^(Once|Twice|Semi|Annual|Quarter|Monthly|Half|Cumul)/i) || t.match(/\d+\.?\d*\s*%/)) {
      couponRate = couponRate ? `${couponRate} ${t}` : t;
    } else if (t.match(/(\d{2}[-/]\w{3,}[-/]\d{4})/)) {
      const dateMatch = t.match(/(\d{2}[-/]\w{3,}[-/]\d{4})/);
      if (dateMatch) maturityDate = dateMatch[1];
    } else if (/^(Fixed\s+Interest|Floating\s+Rate|Zero\s+Coupon|Variable\s+Rate)/i.test(t)) {
      couponRate = couponRate ? `${couponRate} ${t}` : t;
    } else if (t.match(/^(Bonds?|Debentures?|Securities?)$/i)) {
      couponRate = couponRate ? `${couponRate} ${t}` : t;
    } else if (t.length > 1 && !t.match(/^(ISIN|UCC|NAV|locked)/i)) {
      nameFragments.push(t);
    }
  }

  companyName = nameFragments.join(" ")
    .replace(/\b(Once|Twice|Semi|Annual|Quarter|Monthly|Half|Fixed Interest|Floating Rate)\b.*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!companyName && preIsinName) {
    companyName = preIsinName.trim();
    console.log(`[cas-parse] FI using pre-ISIN name for ${isin}: "${companyName}"`);
  }

  let quantity = 0;
  let faceValuePerUnit: number | null = null;
  let marketPrice: number | null = null;
  let currentValue = 0;

  const nums = numberParts.map(n => parseIndianNumber(n));
  console.log(`[cas-parse] FI number extraction for ${isin}: nums=[${nums.join(", ")}] (${nums.length} values), texts=[${textFragments.slice(0, 5).join("|")}], name="${companyName}"`);

  if (nums.length >= 4) {
    quantity = nums[0];
    faceValuePerUnit = nums[1] || null;
    marketPrice = nums[2] || null;
    currentValue = nums[3];
    if (nums.length >= 5 && nums[4] > currentValue) {
      currentValue = nums[4];
    }
  } else if (nums.length >= 3) {
    quantity = nums[0];
    faceValuePerUnit = nums[1] || null;
    currentValue = nums[2];
  } else if (nums.length >= 2) {
    quantity = nums[0];
    currentValue = nums[1];
  } else if (nums.length === 1) {
    currentValue = nums[0];
  }

  if (currentValue <= 0 && quantity > 0 && faceValuePerUnit && faceValuePerUnit > 0) {
    currentValue = quantity * faceValuePerUnit;
  }

  if (nums.length >= 2) {
    const maxNum = Math.max(...nums);
    if (maxNum > currentValue * 2 && maxNum > 1000) {
      currentValue = maxNum;
      console.log(`[cas-parse] FI value override: used max num ${maxNum} as currentValue for ${isin}`);
    }
  }

  if (quantity <= 0 && currentValue <= 0) {
    console.log(`[cas-parse] FI parse rejected for ${isin}: quantity=${quantity}, currentValue=${currentValue}`);
    return { holding: null, endIdx };
  }

  console.log(`[cas-parse] FI parse success: ${companyName} (${instrumentType}) ${isin}: qty=${quantity}, face=${faceValuePerUnit}, mktPrice=${marketPrice}, value=${currentValue}, coupon=${couponRate}, maturity=${maturityDate}`);

  return {
    holding: {
      isin,
      companyName: cleanCompanyName(companyName) || companyName,
      instrumentType,
      couponRate,
      maturityDate,
      quantity,
      faceValuePerUnit,
      marketPrice,
      currentValue,
    },
    endIdx,
  };
}

const NSDL_NOISE_PHRASES = [
  "National Securities", "Depository Limited", "Consolidated Account",
  "Account Statement", "Summary", "Holdings", "Transactions",
  "Your Account", "About NSDL", "Central Depository",
  "NSDL CAS", "Statement Period", "Nominee Details",
  "\\bStatement\\b", "\\bServices\\b(?=\\s+\\(India\\))", "Depository Participant",
  "\\bPage\\s*\\d+", "\\bSr\\.?\\s*No\\.?\\b",
];

function cleanEquityName(name: string): string {
  let n = name;
  // Remove "EQUITY SHARES" variants (before face value to avoid partial matches)
  n = n.replace(/[\s-]*#?(NEW\s+)?EQUITY\s+SHARES?(\s*OF\s*R[SE]S?\.?\s*[\d\/]+\/?[\d]*)?[\s-]*/gi, " ");
  // Remove face value mentions: "F.V. RS.2", "RS.1/-", "RS. 10", "RE 1", "RS 5" — only when trailing
  n = n.replace(/\s+(F\.?\s*V\.?\s*)?R[SE]S?\.?\s*[\d]+\s*\/?[-\s]*$/gi, "");
  // Remove "- EQ", "-EQ" suffixes
  n = n.replace(/\s*[-–]\s*EQ\b.*$/gi, "");
  // Remove trailing "-", "--", " -"
  n = n.replace(/\s*-+\s*$/, "").replace(/^-+\s*/, "");
  // Remove # and trailing punctuation
  n = n.replace(/\s*#\s*/g, " ").replace(/[,;]+$/, "");
  // Remove date patterns like "(27/09/2029)"
  n = n.replace(/\(\d{1,2}\/\d{1,2}\/\d{4}\)/g, "");
  // Collapse whitespace
  n = n.replace(/\s{2,}/g, " ").trim();
  // Fallback: if cleaning wiped out everything, return original
  return n.length >= 3 ? n : name.trim();
}

function cleanCompanyName(name: string): string {
  let cleaned = name;
  for (const noise of NSDL_NOISE_PHRASES) {
    cleaned = cleaned.replace(new RegExp(noise, "gi"), "");
  }
  cleaned = cleaned.replace(/\b\d{1,2}\s+\d{1,2}\b/g, "");
  cleaned = cleaned.replace(/\bStatement\b/gi, "");
  cleaned = cleaned.replace(/\bas\s+of\b.*$/i, "");
  cleaned = cleaned.replace(/\bDate\b\s*:?\s*\d{1,2}[-/]\w{3}[-/]\d{2,4}/gi, "");
  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  cleaned = cleaned.replace(/^[\s,.-]+|[\s,.-]+$/g, "").trim();
  return cleaned;
}

export async function parseNsdlCas(buffer: Buffer, password: string): Promise<CasParseResult> {
  const errors: string[] = [];
  const data = new Uint8Array(buffer);

  let allRows: TextRow[];
  try {
    allRows = await extractAllRows(data, password);
  } catch (err: any) {
    if (err.message?.includes("password") || err.message?.includes("Password")) {
      throw { code: "PASSWORD_REQUIRED", message: "Invalid password for CAS PDF" };
    }
    throw err;
  }

  if (isMfCentralSummary(allRows)) {
    return parseMfCentralSummary(allRows);
  }

  let holderName = "";
  let panNumber: string | null = null;
  let statementDate: string | null = null;
  let portfolioValue = 0;

  for (const row of allRows) {
    const panMatch = row.line.match(/\(PAN:([A-Z]{5}\d{4}[A-Z])\)/);
    if (panMatch && !panNumber) {
      panNumber = panMatch[1];
    }

    const dateMatch = row.line.match(/to\s+(\d{2}-[A-Za-z]{3}-\d{4})/i);
    if (dateMatch && !statementDate) {
      statementDate = dateMatch[1];
    }

    if (row.line.includes("PORTFOLIO VALUE")) {
      const valRow = allRows.find(r => r.pageIdx === row.pageIdx && r.y < row.y && r.y > row.y - 30);
      if (valRow) {
        const nums = valRow.line.match(/([\d,]+\.\d{2})/);
        if (nums) portfolioValue = parseIndianNumber(nums[1]);
      }
    }
  }

  for (const row of allRows) {
    if (row.line.includes("NSDL ID:")) {
      const nextRows = allRows.filter(r => r.pageIdx === row.pageIdx && r.y < row.y && r.y > row.y - 40);
      for (const nr of nextRows) {
        if (/^[A-Z][A-Z\s]+[A-Z]$/.test(nr.line) && !nr.line.includes("NSDL") && !nr.line.includes("PVT") && !nr.line.includes("BLDG")) {
          holderName = nr.line;
          break;
        }
      }
    }
  }

  const dpAccounts: CasDpAccount[] = [];
  const fixedIncomeHoldings: CasFixedIncomeHolding[] = [];
  let currentDpIdx = -1;
  let sectionType: "equity" | "mf_demat" | "aif" | "corporate_bond" | "govt_security" | "sgb" | "zero_coupon" | "money_market" | "securitised" | "preference_share" | "postal_saving" | "nps" | null = null;
  let isCdsl = false;

  for (let i = 0; i < allRows.length; i++) {
    const row = allRows[i];
    const line = row.line;

    if ((line.includes("NSDL Demat Account") || line.includes("CDSL Demat Account")) &&
        !line.includes("TOTAL") && !line.includes("Value in")) {

      const isSummaryRow = /\d{1,3}(?:,\d{2,3})*\.\d{2}\s*$/.test(line) ||
                           (/\b\d{1,3}\b/.test(line) && /[\d,]+\.\d{2}/.test(line) && line.split(/\s+/).length > 8);
      if (isSummaryRow) continue;

      const depository = line.includes("NSDL") ? "NSDL" as const : "CDSL" as const;

      let dpName = "";
      let dpId = "";
      let clientId = "";

      const currentLineDpMatch = line.match(/DP\s*ID:\s*(\S+)\s*Client\s*ID:\s*(\S+)/i);
      if (currentLineDpMatch) {
        dpId = currentLineDpMatch[1];
        clientId = currentLineDpMatch[2];
      }

      if (!dpId) {
        for (let j = i + 1; j < Math.min(i + 8, allRows.length); j++) {
          const nextLine = allRows[j].line;
          if (nextLine.includes("NSDL Demat Account") || nextLine.includes("CDSL Demat Account")) break;
          const dpIdMatch = nextLine.match(/DP\s*ID:\s*(\S+)\s*Client\s*ID:\s*(\S+)/i);
          if (dpIdMatch) {
            dpId = dpIdMatch[1];
            clientId = dpIdMatch[2];
            break;
          }
        }
      }

      if (currentLineDpMatch) {
        const nameMatch = line.match(/(?:NSDL|CDSL)\s+Demat\s+Account\s+(.*?)(?:\s+DP\s*ID)/i);
        if (nameMatch) dpName = nameMatch[1].trim();
      } else {
        for (let j = i + 1; j < Math.min(i + 6, allRows.length); j++) {
          const nextLine = allRows[j].line;
          if (nextLine.includes("DP ID") || nextLine.includes("ACCOUNT HOLDER") || nextLine.includes("PAN:")) continue;
          if (nextLine.includes("ISIN") || nextLine.includes("Equities") || nextLine.includes("Alternate")) continue;
          if (nextLine.includes("Demat Account") || nextLine.includes("Summary") || nextLine.includes("Holdings")) continue;
          if (nextLine.includes("Mutual") || nextLine.includes("National Securities")) continue;
          if (nextLine.match(/^[A-Z][A-Z\s&\-]+[A-Z]$/) || nextLine.match(/^[A-Z][A-Z\s&\-]+LIMITED$/i)) {
            if (!dpName && nextLine.length > 3) {
              dpName = nextLine;
              break;
            }
          }
        }
      }

      if (dpId) {
        const existingDpIdx = dpAccounts.findIndex(d => d.dpId === dpId);
        if (existingDpIdx >= 0) {
          currentDpIdx = existingDpIdx;
          sectionType = null;
        } else {
          const { classification, pmsName } = classifyDpAccount(dpName);

          isCdsl = depository === "CDSL";
          const nearbyRows = allRows.filter(r => r.pageIdx === row.pageIdx);
          if (nearbyRows.some(r => r.line.includes("Current Bal.") && r.line.includes("Safekeep Bal."))) {
            isCdsl = true;
          }

          dpAccounts.push({
            depository,
            dpName,
            dpId,
            clientId,
            classification,
            pmsName,
            holdings: [],
            totalValue: 0,
          });
          currentDpIdx = dpAccounts.length - 1;
          sectionType = null;
          console.log(`[cas-parse] Found DP account: ${dpName} (${dpId}/${clientId}) classified as ${classification}`);
        }
      }
    }

    // When the SOA folio section starts, stop the main loop from capturing those entries as demat MF
    // Also reset currentDpIdx so the !sectionType fallback doesn't capture folio entries into a DP account
    if ((line.includes("Mutual Fund Folios") && line.includes("(F)") && !line.includes("%") && !line.includes("Value in") && !/\d{1,3}(?:,\d{2,3})*\.\d{2}\s*$/.test(line)) ||
        (line.includes("MF Folios") && !line.includes("%"))) {
      sectionType = null;
      currentDpIdx = -1;
    }

    if (line.includes("Equity Shares") || (line.includes("Equities (E)") && !line.includes("Value"))) {
      sectionType = "equity";
    } else if (line.includes("Mutual Funds (M)") && currentDpIdx >= 0 && !line.includes("%") && !line.includes("Value in")) {
      sectionType = "mf_demat";
    } else if (line.includes("Alternate Investment Fund") && !line.includes("Value")) {
      sectionType = "aif";
    } else if (/Corporate\s+Bonds?\s*\(C\)/i.test(line) && !line.includes("%") && !line.includes("Portfolio Composition")) {
      sectionType = "corporate_bond";
      console.log(`[cas-parse] Detected Corporate Bonds section at line ${i}: "${line.substring(0, 100)}"`);
    } else if (/Government\s+Securities?\s*\(G\)/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "govt_security";
    } else if (/Sovereign\s+Gold\s+Bonds?\s*\(SGB\)/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "sgb";
    } else if (/Zero\s+Coupon\s+Zero\s+Principal/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "zero_coupon";
    } else if (/Money\s+Market\s+Instruments?\s*\(I\)/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "money_market";
    } else if (/Securitised\s+Instruments?\s*\(S\)/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "securitised";
    } else if (/Preference\s+Shares?\s*\(P\)/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "preference_share";
    } else if (/Postal\s+Saving\s+Scheme/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "postal_saving";
    } else if (/National\s+Pension\s+System/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "nps";
    } else if (/Specialized\s+Investment\s+Fund/i.test(line) && !line.includes("Value") && !line.includes("%")) {
      sectionType = "aif";
    }

    if (line.includes("Sub Total") || (line === "Total" || line.match(/^Total\s/))) {
      if ((sectionType === "nps" || sectionType === "postal_saving") && line.includes("Sub Total")) {
        const numMatches = line.match(/[\d,]+\.\d{2}/g);
        if (numMatches) {
          const value = parseIndianNumber(numMatches[numMatches.length - 1]);
          if (value > 0) {
            const label = sectionType === "nps" ? "National Pension System (NPS)" : "Postal Savings Scheme";
            console.log(`[cas-parse] ${label} Sub Total captured: ₹${value.toLocaleString()}`);
            fixedIncomeHoldings.push({
              isin: null,
              companyName: label,
              instrumentType: "OTHER",
              couponRate: null,
              maturityDate: null,
              quantity: 1,
              faceValuePerUnit: null,
              marketPrice: null,
              currentValue: value,
            });
          }
        }
      }
      continue;
    }

    const isin = extractIsin(line);
    if (!isin) continue;

    const fixedIncomeSections = ["corporate_bond", "govt_security", "sgb", "zero_coupon", "money_market", "securitised"] as const;
    if (fixedIncomeSections.includes(sectionType as any)) {
      if (isin.startsWith("INF")) {
        console.log(`[cas-parse] ISIN ${isin} starts with INF (mutual fund) in ${sectionType} section — resetting sectionType`);
        sectionType = null;
      } else {
        const typeMap: Record<string, FixedIncomeType> = {
          corporate_bond: "CORPORATE_BOND",
          govt_security: "GOVT_SECURITY",
          sgb: "SGB",
          zero_coupon: "ZERO_COUPON",
          money_market: "MONEY_MARKET",
          securitised: "SECURITISED",
        };
        const instrType = typeMap[sectionType!] || "OTHER";
        console.log(`[cas-parse] Parsing fixed income: ${isin} as ${instrType}, line: ${line.substring(0, 80)}`);
        const { holding, endIdx } = parseNsdlFixedIncomeHolding(allRows, i, instrType);
        if (holding) {
          console.log(`[cas-parse] Fixed income parsed: ${holding.companyName} (${instrType}) ${isin}: qty=${holding.quantity}, faceValue=${holding.faceValuePerUnit}, value=${holding.currentValue}`);
          fixedIncomeHoldings.push(holding);
        } else {
          console.log(`[cas-parse] Fixed income parse FAILED for ${isin}`);
        }
        i = endIdx - 1;
        continue;
      }
    }

    if (sectionType === "preference_share") {
      if (isin.startsWith("INF")) {
        sectionType = null;
      } else {
        const { holding, endIdx } = parseNsdlFixedIncomeHolding(allRows, i, "PREFERENCE_SHARE");
        if (holding) {
          fixedIncomeHoldings.push(holding);
        }
        i = endIdx - 1;
        continue;
      }
    }

    if (sectionType === "postal_saving" || sectionType === "nps") {
      i++;
      continue;
    }

    if (currentDpIdx < 0) continue;

    const isInfIsin = isin.startsWith("INF");

    if (sectionType === "mf_demat" || sectionType === "aif" || (sectionType === "equity" && isInfIsin)) {
      if (isCdsl) {
        const { holding, endIdx } = parseCdslHolding(allRows, i);
        if (holding) {
          holding.isMutualFund = true;
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      } else {
        const { holding, endIdx } = parseNsdlMfHolding(allRows, i);
        if (holding) {
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      }
    } else if (sectionType === "equity") {
      if (isCdsl) {
        const { holding, endIdx } = parseCdslHolding(allRows, i);
        if (holding) {
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      } else {
        const { holding, endIdx } = parseNsdlEquityHolding(allRows, i);
        if (holding) {
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      }
    } else if (!sectionType && currentDpIdx >= 0) {
      if (isInfIsin) {
        const { holding, endIdx } = parseNsdlMfHolding(allRows, i);
        if (holding) {
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      } else {
        const { holding, endIdx } = parseNsdlEquityHolding(allRows, i);
        if (holding) {
          holding.companyName = cleanCompanyName(holding.companyName);
          dpAccounts[currentDpIdx].holdings.push(holding);
        }
        i = endIdx - 1;
      }
    }
  }

  for (const dp of dpAccounts) {
    dp.totalValue = dp.holdings.reduce((sum, h) => sum + h.currentValue, 0);
  }

  const dematMfFolios: CasMutualFund[] = [];
  for (const dp of dpAccounts) {
    for (const h of dp.holdings) {
      if (h.isMutualFund) {
        dematMfFolios.push({
          isin: h.isin,
          schemeName: h.companyName,
          folioNo: null,
          units: h.quantity,
          avgCost: null,
          totalCost: null,
          currentNav: h.marketPrice,
          currentValue: h.currentValue,
          unrealisedGain: null,
          annualisedReturn: null,
        });
      }
    }
  }

  const mfFolios: CasMutualFund[] = [];

  function isMfFolioSectionHeader(l: string): boolean {
    if (l.includes("PORTFOLIO") || l.includes("%") || l.includes("Value in")) return false;
    if (/\d{1,3}(?:,\d{2,3})*\.\d{2}\s*$/.test(l)) return false;
    if (l.includes("Mutual Fund Folios") && l.includes("(F)")) return true;
    if (l.includes("Mutual Fund") && l.includes("Folio") && !l.includes("(M)")) return true;
    if (/Mutual\s+Fund.*\(F\)/i.test(l)) return true;
    if (l.includes("MF Folios")) return true;
    if (/Mutual\s+Funds?\s*[-–—]\s*Folio/i.test(l)) return true;
    return false;
  }

  const mfFolioStarts: number[] = [];
  for (let idx = 0; idx < allRows.length; idx++) {
    if (isMfFolioSectionHeader(allRows[idx].line)) {
      mfFolioStarts.push(idx);
    }
  }
  console.log(`[cas-parse] Found ${mfFolioStarts.length} MF folio section(s) at indices: ${mfFolioStarts.join(", ")}`);

  for (const mfFolioStart of mfFolioStarts) {
    for (let i = mfFolioStart; i < allRows.length; i++) {
      const row = allRows[i];

      if (i > mfFolioStart && (row.line.includes("Summary of value") || row.line.includes("PORTFOLIO COMPOSITION") ||
          row.line.includes("Demat Account") || row.line.includes("GRAND TOTAL") ||
          isMfFolioSectionHeader(row.line) ||
          // Stop at demat MF section headers to avoid picking up demat-form MF entries
          /^Mutual\s+Funds\s*\(M\)\s*$/.test(row.line.trim()) ||
          (row.line.includes("Mutual Funds") && row.line.includes("(M)") && !row.line.includes("Folios")))) break;

      const isin = extractIsin(row.line);
      if (!isin || !isin.startsWith("INF")) continue;

      const parts = row.items;
      const isinIdx = parts.findIndex(p => p.text.includes(isin));
      if (isinIdx < 0) continue;

      let schemeName = "";
      let folioNo: string | null = null;
      const numItems: string[] = [];

      function isFolioNumber(text: string): boolean {
        if (/^\d{5,}\/\d+/.test(text) || /^[A-Z0-9]{5,}\/\d+/.test(text)) return true;
        if (/^MF[A-Z]/.test(text)) return true;
        const cleanNum = text.replace(/[,\s]/g, "");
        if (/^\d{7,}$/.test(cleanNum) && !cleanNum.includes(".")) return true;
        return false;
      }

      let pendingFractionalDigits: string | null = null;

      for (let k = 0; k < parts.length; k++) {
        if (k === isinIdx) continue;
        const rawText = parts[k].text;
        const cleaned = rawText.replace(/[`,\s]/g, "");
        if (k < isinIdx) {
          if (isFolioNumber(rawText)) {
            folioNo = rawText;
          }
          continue;
        }

        // Handle combined "FOLIONUMBER UNITVALUE" text items (PDF layout artefact)
        // e.g. "91020562141 4,89,410.1" where folio and units are merged into one text chunk
        const combinedFolioUnits = rawText.match(/^(\d{7,})\s+([\d,]+\.\d*)$/);
        if (combinedFolioUnits) {
          folioNo = combinedFolioUnits[1];
          numItems.push(combinedFolioUnits[2]);
          continue;
        }

        if (isFolioNumber(rawText)) {
          folioNo = rawText;
        } else if (/^-?[\d,]+\.?\d*$/.test(cleaned) && cleaned.length > 0) {
          numItems.push(rawText);
        } else if (!rawText.match(/^IN[EF]/)) {
          schemeName += (schemeName ? " " : "") + rawText;
        }
      }

      for (let j = i + 1; j < Math.min(i + 4, allRows.length); j++) {
        const nextLine = allRows[j].line;
        if (extractIsin(nextLine) || nextLine.includes("Sub Total") || nextLine.includes("Total") ||
            nextLine.includes("Notes:") || nextLine.includes("Summary of") || nextLine.includes("PORTFOLIO") ||
            nextLine.includes("Grand Total") || nextLine.includes("Folio No")) break;

        const nextParts = allRows[j].items;
        let hasOnlyNumbers = true;
        for (const p of nextParts) {
          const cleaned = p.text.replace(/[`,\s]/g, "");
          if (isFolioNumber(p.text)) {
            folioNo = p.text;
          } else if (/Folio\s*(?:No)?\.?\s*:?\s*(\S+)/i.test(p.text)) {
            const fm = p.text.match(/Folio\s*(?:No)?\.?\s*:?\s*(\S+)/i);
            if (fm) folioNo = fm[1];
          } else if (/^-?[\d,]+\.?\d*$/.test(cleaned) && cleaned.length > 0) {
            numItems.push(p.text);
          } else if (/^[A-Z]/.test(p.text) && !p.text.includes("NOT ") && !p.text.match(/^MF/) && !p.text.match(/^IN[EF]/) && p.text.length > 1) {
            hasOnlyNumbers = false;
            if (numItems.length === 0) {
              schemeName += " " + p.text;
            }
          }
        }
      }

      let units = 0;
      let avgCost: number | null = null;
      let totalCost: number | null = null;
      let currentNav: number | null = null;
      let currentValue = 0;
      let unrealisedGain: number | null = null;
      let annualisedReturn: number | null = null;

      const validNums = numItems.filter(n => {
        const v = parseIndianNumber(n);
        return !isNaN(v) && Math.abs(v) < 1e10;
      });

      if (validNums.length >= 7) {
        units = parseIndianNumber(validNums[0]);
        avgCost = parseIndianNumber(validNums[1]);
        totalCost = parseIndianNumber(validNums[2]);
        currentNav = parseIndianNumber(validNums[3]);
        currentValue = parseIndianNumber(validNums[4]);
        unrealisedGain = parseIndianNumber(validNums[5]);
        annualisedReturn = parseIndianNumber(validNums[6]);
      } else if (validNums.length >= 5) {
        units = parseIndianNumber(validNums[0]);
        avgCost = parseIndianNumber(validNums[1]);
        totalCost = parseIndianNumber(validNums[2]);
        currentNav = parseIndianNumber(validNums[3]);
        currentValue = parseIndianNumber(validNums[4]);
      } else if (validNums.length >= 3) {
        units = parseIndianNumber(validNums[0]);
        currentNav = parseIndianNumber(validNums[1]);
        currentValue = parseIndianNumber(validNums[2]);
      } else if (validNums.length === 2) {
        units = parseIndianNumber(validNums[0]);
        currentValue = parseIndianNumber(validNums[1]);
      }

      if (currentNav && currentNav > 10000 && validNums.length >= 5 && currentValue > 0) {
        console.log(`[cas-parse] NAV sanity: ${schemeName.trim()} has NAV=${currentNav}, units=${units}, value=${currentValue} — reassigning from ${validNums.length} nums`);
        const allNums = validNums.map(v => parseIndianNumber(v));
        const smallNums = allNums.filter(n => n > 0 && n < 10000);
        const bigNums = allNums.filter(n => n >= 10000);
        if (smallNums.length >= 1 && bigNums.length >= 1) {
          const possibleNav = smallNums[smallNums.length - 1];
          const possibleValue = bigNums[bigNums.length - 1];
          if (possibleNav > 0 && possibleNav < 10000) {
            currentNav = possibleNav;
            currentValue = possibleValue;
            units = Math.round((currentValue / currentNav) * 1000) / 1000;
          }
        }
      }

      if (units > 0 && currentNav && currentNav > 0) {
        const expectedValue = units * currentNav;
        if (currentValue > 0 && (currentValue > expectedValue * 10 || currentValue < expectedValue * 0.1)) {
          if (expectedValue > 1) {
            currentValue = Math.round(expectedValue * 100) / 100;
          }
        }
      }

      if (units > 0 && currentNav && currentNav > 0 && currentValue > 0) {
        const expectedValue = units * currentNav;
        if (expectedValue > currentValue * 100 || expectedValue < currentValue * 0.01) {
          if (currentValue > 100) {
            units = Math.round((currentValue / currentNav) * 1000) / 1000;
          }
        }
      }

      if (units > 10000000) {
        if (currentNav && currentNav > 0 && currentValue > 0) {
          units = Math.round((currentValue / currentNav) * 1000) / 1000;
        } else {
          continue;
        }
      }

      if ((units > 0 || currentValue > 0) && currentValue > 1) {
        let cleanedScheme = schemeName.trim()
          .replace(/\bStatement\b/gi, "")
          .replace(/\bas\s+of\b.*$/i, "")
          .replace(/\s{2,}/g, " ")
          .replace(/^[\s,.-]+|[\s,.-]+$/g, "")
          .trim();

        if (/Folio\s*No/i.test(cleanedScheme) || /National\s+Securities/i.test(cleanedScheme) ||
            /Depository\s+Limited/i.test(cleanedScheme) || cleanedScheme.length < 3) {
          continue;
        }

        const alreadyExists = mfFolios.some(f => f.isin === isin && f.folioNo === folioNo);
        if (!alreadyExists) {
          mfFolios.push({
            isin,
            schemeName: cleanedScheme,
            folioNo,
            units,
            avgCost,
            totalCost,
            currentNav,
            currentValue,
            unrealisedGain,
            annualisedReturn,
          });
        }
      }
    }
  }

  const DEBT_KEYWORDS = /liquid|ultra short|short duration|low duration|money market|medium duration|medium term|long duration|long term|dynamic bond|corporate bond|corp bond|credit risk|banking.*psu|gilt|floater|overnight|debt|fixed income|income fund|constant maturity|short term|bond fund|sovereign|treasury|arbitrage/i;
  const EQUITY_KEYWORDS = /equity|mid\s*cap|large\s*cap|small\s*cap|flexi|multi\s*cap|index|nifty|sensex|bluechip|focused|contra|value\s+fund|dividend|growth\s+plan|elss|tax\s+sav/i;

  // Merge SOA folios and demat MF holdings
  // NOTE: The same ISIN can legitimately appear in both demat form AND SOA folio form
  // (e.g. INF754K01RS8 is held in ICICI demat AND has a separate SOA folio)
  // Do NOT deduplicate by ISIN alone — keep both entries
  const allMfFolios = [...mfFolios, ...dematMfFolios];

  for (const mf of allMfFolios) {
    const matchesDebt = DEBT_KEYWORDS.test(mf.schemeName);
    const matchesEquity = EQUITY_KEYWORDS.test(mf.schemeName);
    mf.isDebtFund = matchesDebt && !matchesEquity;
  }

  const mfTotalValue = allMfFolios.reduce((sum, f) => sum + f.currentValue, 0);

  const insurancePolicies: CasInsurancePolicy[] = [];

  function isInsuranceSectionHeader(l: string): boolean {
    if (/Insurance\s*[-–—]?\s*Policies/i.test(l)) return true;
    if (/Insurance\s+Policy/i.test(l) && !l.includes("PORTFOLIO")) return true;
    if (/ULIP.*Polic/i.test(l)) return true;
    if (/Life\s+Insurance.*Polic/i.test(l)) return true;
    if (/Insurance\s*\(I\)/i.test(l)) return true;
    return false;
  }

  const insuranceStarts: number[] = [];
  for (let idx = 0; idx < allRows.length; idx++) {
    if (isInsuranceSectionHeader(allRows[idx].line)) {
      insuranceStarts.push(idx);
    }
  }

  for (const insuranceStartIdx of insuranceStarts) {
    let currentInsurer = "";
    let currentPolicy: Partial<CasInsurancePolicy> = {};

    for (let i = insuranceStartIdx + 1; i < allRows.length; i++) {
      const row = allRows[i];
      const line = row.line;

      if (line.includes("Summary of value") || line.includes("PORTFOLIO COMPOSITION") ||
          line.includes("GRAND TOTAL") || line.includes("Demat Account") ||
          /Mutual\s+Fund/i.test(line) || isInsuranceSectionHeader(line)) break;

      const insurerMatch = line.match(/^(.*(?:Life|Insurance|LIC|HDFC|ICICI|SBI|MAX|BAJAJ|TATA|BIRLA|KOTAK|AVIVA|PNB|CANARA|STAR|RELIANCE|ADITYA).*(?:Insurance|Life|Assurance).*?)(?:\s*$)/i);
      if (insurerMatch && !line.includes("Policy") && line.length < 100) {
        currentInsurer = insurerMatch[1].trim();
        continue;
      }

      const policyMatch = line.match(/(?:Policy\s*(?:No)?\.?\s*:?\s*)([A-Z0-9][\w\-\/]+)/i);
      if (policyMatch) {
        if (currentPolicy.policyNumber && currentPolicy.currentValue && currentPolicy.currentValue > 0) {
          insurancePolicies.push({
            policyNumber: currentPolicy.policyNumber,
            policyName: currentPolicy.policyName || currentInsurer || "Insurance Policy",
            insurer: currentPolicy.insurer || currentInsurer || "Unknown",
            planName: currentPolicy.planName || null,
            premiumAmount: currentPolicy.premiumAmount || null,
            sumAssured: currentPolicy.sumAssured || null,
            currentValue: currentPolicy.currentValue,
            maturityDate: currentPolicy.maturityDate || null,
            units: currentPolicy.units || null,
            nav: currentPolicy.nav || null,
          });
        }
        currentPolicy = {
          policyNumber: policyMatch[1].trim(),
          insurer: currentInsurer,
        };
        continue;
      }

      if (currentPolicy.policyNumber) {
        const planMatch = line.match(/Plan\s*(?:Name)?\s*:?\s*(.+)/i);
        if (planMatch) {
          currentPolicy.planName = planMatch[1].trim();
          continue;
        }

        const sumMatch = line.match(/Sum\s*Assured\s*:?\s*₹?\s*([\d,]+\.?\d*)/i);
        if (sumMatch) {
          currentPolicy.sumAssured = parseIndianNumber(sumMatch[1]);
          continue;
        }

        const premiumMatch = line.match(/Premium\s*(?:Amount)?\s*:?\s*₹?\s*([\d,]+\.?\d*)/i);
        if (premiumMatch) {
          currentPolicy.premiumAmount = parseIndianNumber(premiumMatch[1]);
          continue;
        }

        const maturityMatch = line.match(/Maturity\s*(?:Date)?\s*:?\s*(\d{1,2}[-/]\w{3,}[-/]\d{2,4})/i);
        if (maturityMatch) {
          currentPolicy.maturityDate = maturityMatch[1];
          continue;
        }

        const nameMatch = line.match(/(?:Scheme|Fund|Product)\s*(?:Name)?\s*:?\s*(.+)/i);
        if (nameMatch && !currentPolicy.policyName) {
          currentPolicy.policyName = nameMatch[1].trim();
          continue;
        }

        const nums = row.items.filter(p => {
          const cl = p.text.replace(/[`,\s]/g, "");
          return /^-?[\d,]+\.?\d*$/.test(cl) && cl.length > 0;
        }).map(p => parseIndianNumber(p.text));

        if (nums.length >= 3 && !currentPolicy.currentValue) {
          currentPolicy.units = nums[0];
          currentPolicy.nav = nums[1];
          currentPolicy.currentValue = nums[2];
        } else if (nums.length >= 1 && !currentPolicy.currentValue) {
          const valueMatch = line.match(/(?:Fund\s*Value|Current\s*Value|NAV\s*Value|Total\s*Value)\s*:?\s*₹?\s*([\d,]+\.?\d*)/i);
          if (valueMatch) {
            currentPolicy.currentValue = parseIndianNumber(valueMatch[1]);
          } else if (nums[0] > 100) {
            currentPolicy.currentValue = nums[0];
          }
        }
      }
    }

    if (currentPolicy.policyNumber && currentPolicy.currentValue && currentPolicy.currentValue > 0) {
      insurancePolicies.push({
        policyNumber: currentPolicy.policyNumber,
        policyName: currentPolicy.policyName || currentInsurer || "Insurance Policy",
        insurer: currentPolicy.insurer || currentInsurer || "Unknown",
        planName: currentPolicy.planName || null,
        premiumAmount: currentPolicy.premiumAmount || null,
        sumAssured: currentPolicy.sumAssured || null,
        currentValue: currentPolicy.currentValue,
        maturityDate: currentPolicy.maturityDate || null,
        units: currentPolicy.units || null,
        nav: currentPolicy.nav || null,
      });
    }
  }

  const equityOnlyDpAccounts = dpAccounts
    .filter(dp => dp.holdings.length > 0)
    .map(dp => ({
      ...dp,
      holdings: dp.holdings.filter(h => !h.isMutualFund),
      totalValue: dp.holdings.filter(h => !h.isMutualFund).reduce((sum, h) => sum + h.currentValue, 0),
    }))
    .filter(dp => dp.holdings.length > 0);

  const fiTotal = fixedIncomeHoldings.reduce((s, h) => s + h.currentValue, 0);

  console.log(`[cas-parse] Summary: ${dpAccounts.length} DP accounts (${equityOnlyDpAccounts.length} with equities), ` +
    `${dematMfFolios.length} demat MF folios, ${mfFolios.length} folio-section MFs, ` +
    `${allMfFolios.length} total MFs, ${fixedIncomeHoldings.length} fixed income holdings (₹${fiTotal.toFixed(2)}), ` +
    `${insurancePolicies.length} insurance policies`);
  for (const dp of dpAccounts) {
    const eqCount = dp.holdings.filter(h => !h.isMutualFund).length;
    const mfCount = dp.holdings.filter(h => h.isMutualFund).length;
    console.log(`[cas-parse]   DP ${dp.dpName} (${dp.dpId}): ${dp.holdings.length} total holdings (${eqCount} eq, ${mfCount} mf), value=${dp.totalValue.toFixed(2)}`);
  }
  for (const fi of fixedIncomeHoldings) {
    console.log(`[cas-parse]   Fixed income: ${fi.companyName} (${fi.instrumentType}) ${fi.isin}: qty=${fi.quantity}, value=${fi.currentValue.toFixed(2)}`);
  }
  console.log(`[cas-parse] MF folio total: ${mfTotalValue.toFixed(2)}, equity DP total: ${equityOnlyDpAccounts.reduce((s, d) => s + d.totalValue, 0).toFixed(2)}, FI total: ${fiTotal.toFixed(2)}`);

  return {
    holderName,
    panNumber,
    statementDate,
    portfolioValue,
    dpAccounts: equityOnlyDpAccounts,
    mutualFunds: {
      folios: allMfFolios,
      totalValue: mfTotalValue,
    },
    fixedIncomeHoldings,
    insurancePolicies,
    errors,
  };
}
