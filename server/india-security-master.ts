import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";
import {
  normalizedInstrumentAlias,
  type IdentityCandidate,
} from "./instrument-identity";

export const NSE_EQUITY_MASTER_URL =
  "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";
export const BSE_EQUITY_MASTER_URL =
  "https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active";

export type IndianListedSecurity = {
  symbol: string;
  aliases: string[];
  companyName: string;
  series: string;
  isin: string;
  exchange: "NSE" | "BSE";
  sourceUrl: string;
};

type MasterCache = {
  expiresAt: number;
  securities: IndianListedSecurity[];
};

let masterCache: MasterCache | null = null;

export function canonicalIndianSecurityName(value: string): string {
  return value
    .normalize("NFKD")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/\bLTD\b\.?/g, " LIMITED ")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\bLIMITED\b(?=\s*$)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function comparableIndianSecurityTokens(value: string): string[] {
  const singular = new Map([
    ["HOTELS", "HOTEL"],
    ["INDUSTRIES", "INDUSTRY"],
    ["INVESTMENTS", "INVESTMENT"],
    ["WIRES", "WIRE"],
  ]);
  return canonicalIndianSecurityName(value)
    .split(" ")
    .filter((token) => token && token !== "THE" && token !== "AND")
    .map((token) => singular.get(token) || token);
}

function compactIndianSecurityName(value: string): string {
  return comparableIndianSecurityTokens(value).join("");
}

function boundedEditDistance(left: string, right: string, maximum: number): number {
  if (Math.abs(left.length - right.length) > maximum) return maximum + 1;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    let rowMinimum = current[0];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      const cost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      current[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        current[rightIndex - 1] + 1,
        previous[rightIndex - 1] + cost,
      );
      rowMinimum = Math.min(rowMinimum, current[rightIndex]);
    }
    if (rowMinimum > maximum) return maximum + 1;
    previous = current;
  }
  return previous[right.length];
}

export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      fields.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field.trim());
  return fields;
}

export function parseNseEquityMaster(csv: string): IndianListedSecurity[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]).map((value) => value.trim().toUpperCase());
  const symbolIndex = header.indexOf("SYMBOL");
  const nameIndex = header.indexOf("NAME OF COMPANY");
  const seriesIndex = header.indexOf("SERIES");
  const isinIndex = header.indexOf("ISIN NUMBER");
  if ([symbolIndex, nameIndex, seriesIndex, isinIndex].some((index) => index < 0)) {
    throw new Error("NSE equity master has an unexpected format");
  }
  return lines.slice(1).flatMap((line) => {
    const fields = parseCsvLine(line);
    const symbol = (fields[symbolIndex] || "").trim().toUpperCase();
    const companyName = (fields[nameIndex] || "").trim();
    const series = (fields[seriesIndex] || "").trim().toUpperCase();
    const isin = (fields[isinIndex] || "").trim().toUpperCase();
    if (!symbol || !companyName || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return [];
    return [{
      symbol,
      aliases: [symbol],
      companyName,
      series,
      isin,
      exchange: "NSE" as const,
      sourceUrl: NSE_EQUITY_MASTER_URL,
    }];
  });
}

export function parseBseEquityMaster(value: unknown): IndianListedSecurity[] {
  if (!Array.isArray(value)) throw new Error("BSE equity master has an unexpected format");
  return value.flatMap((raw) => {
    const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const symbol = String(row.SCRIP_CD || "").trim();
    const companyName = String(row.Issuer_Name || row.Scrip_Name || "").trim();
    const aliases = [
      String(row.scrip_id || "").trim(),
      String(row.Scrip_Name || "").trim(),
      companyName,
    ].filter(Boolean);
    const series = String(row.GROUP || "").trim().toUpperCase();
    const isin = String(row.ISIN_NUMBER || "").trim().toUpperCase();
    const segment = String(row.Segment || "").trim().toUpperCase();
    if (
      !/^\d{6}$/.test(symbol)
      || !companyName
      || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)
      || (segment && segment !== "EQUITY")
    ) return [];
    return [{
      symbol,
      aliases,
      companyName,
      series,
      isin,
      exchange: "BSE" as const,
      sourceUrl: BSE_EQUITY_MASTER_URL,
    }];
  });
}

async function fetchNseEquityMaster(): Promise<IndianListedSecurity[]> {
  if (masterCache && masterCache.expiresAt > Date.now()) return masterCache.securities;
  const commonHeaders = {
    "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
  };
  const [nseResult, bseResult] = await Promise.allSettled([
    fetch(NSE_EQUITY_MASTER_URL, {
      headers: { ...commonHeaders, accept: "text/csv,*/*" },
      signal: AbortSignal.timeout(20_000),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`NSE equity master request failed (${response.status})`);
      const rows = parseNseEquityMaster(await response.text());
      if (rows.length < 500) throw new Error("NSE equity master returned too few securities");
      return rows;
    }),
    fetch(BSE_EQUITY_MASTER_URL, {
      headers: {
        ...commonHeaders,
        accept: "application/json,text/plain,*/*",
        origin: "https://www.bseindia.com",
        referer: "https://www.bseindia.com/",
      },
      signal: AbortSignal.timeout(25_000),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`BSE equity master request failed (${response.status})`);
      const rows = parseBseEquityMaster(await response.json());
      if (rows.length < 500) throw new Error("BSE equity master returned too few securities");
      return rows;
    }),
  ]);
  const securities = [
    ...(nseResult.status === "fulfilled" ? nseResult.value : []),
    ...(bseResult.status === "fulfilled" ? bseResult.value : []),
  ];
  if (!securities.length) {
    throw new Error([
      nseResult.status === "rejected" ? String(nseResult.reason) : "",
      bseResult.status === "rejected" ? String(bseResult.reason) : "",
    ].filter(Boolean).join("; "));
  }
  masterCache = {
    securities,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  };
  return securities;
}

export function resolveIndianListedSecurity(
  sourceName: string,
  securities: IndianListedSecurity[],
): IndianListedSecurity | null {
  const alias = canonicalIndianSecurityName(sourceName);
  if (!alias) return null;
  const compactAlias = compactIndianSecurityName(sourceName);
  const sourceTokenList = comparableIndianSecurityTokens(sourceName);
  const sourceTokens = new Set(sourceTokenList);
  const chooseUnique = (candidates: IndianListedSecurity[]): IndianListedSecurity | null => {
    const byIsin = new Map<string, IndianListedSecurity[]>();
    for (const candidate of candidates) {
      if (!byIsin.has(candidate.isin)) byIsin.set(candidate.isin, []);
      byIsin.get(candidate.isin)!.push(candidate);
    }
    if (byIsin.size !== 1) return null;
    const sameIsin = Array.from(byIsin.values())[0];
    return sameIsin.find((security) => security.exchange === "NSE") || sameIsin[0];
  };

  const exactCandidates = securities.filter((security) => {
    const publicNames = [security.companyName, ...security.aliases];
    return publicNames.some((name) =>
      canonicalIndianSecurityName(name) === alias
      || compactIndianSecurityName(name) === compactAlias)
      || canonicalIndianSecurityName(security.symbol) === alias;
  });
  if (exactCandidates.length) return chooseUnique(exactCandidates);
  if (sourceTokens.size < 2) return null;

  const relaxedCandidates = securities.filter((security) =>
    [security.companyName, ...security.aliases].some((name) => {
      const publicTokenList = comparableIndianSecurityTokens(name);
      const publicTokens = new Set(comparableIndianSecurityTokens(name));
      if (publicTokens.size < 2) return false;
      const intersection = Array.from(sourceTokens).filter((token) => publicTokens.has(token));
      const smaller = Math.min(sourceTokens.size, publicTokens.size);
      const larger = Math.max(sourceTokens.size, publicTokens.size);
      const containedShortName = intersection.length === smaller
        && intersection.length >= 2
        && smaller / larger >= 0.6;
      const sameDistinctivePrefix = sourceTokenList.length >= 2
        && publicTokenList.length >= 2
        && sourceTokenList[0] === publicTokenList[0]
        && sourceTokenList[1] === publicTokenList[1]
        && intersection.length >= 2
        && intersection.length / new Set([...sourceTokens, ...publicTokens]).size >= 0.5;
      const publicCompact = compactIndianSecurityName(name);
      const boundedTypo = compactAlias.length >= 10
        && publicCompact.length >= 10
        && boundedEditDistance(compactAlias, publicCompact, 2) <= 2;
      return containedShortName || sameDistinctivePrefix || boundedTypo;
    }));
  return chooseUnique(relaxedCandidates);
}

export async function collectIndianPublicIdentityCandidates(
  entries: { portfolio: GainsPortfolio; holdings: GainsHolding[] }[],
): Promise<IdentityCandidate[]> {
  const unresolved = entries.flatMap(({ portfolio, holdings }) =>
    portfolio.type === "DIRECT_EQUITY"
      ? holdings
        .filter((holding) => !holding.isin && !holding.ticker)
        .map((holding) => ({ portfolio, holding }))
      : []);
  if (!unresolved.length) return [];

  let securities: IndianListedSecurity[];
  try {
    securities = await fetchNseEquityMaster();
  } catch (error) {
    console.warn("[india-security-master] Automatic ISIN lookup unavailable:", error);
    return [];
  }

  return unresolved.flatMap(({ portfolio, holding }) => {
    const match = resolveIndianListedSecurity(holding.companyName, securities);
    if (!match) return [];
    return [{
      assetClass: "DIRECT_EQUITY" as const,
      sourceScope: portfolio.id,
      aliasKey: normalizedInstrumentAlias(holding.companyName),
      displayName: holding.companyName,
      currency: (holding.currency || portfolio.currency || "INR").toUpperCase(),
      isin: match.isin,
      ticker: match.symbol,
      schemeCode: null,
      exchange: match.exchange,
      evidenceKind: "PUBLIC_REFERENCE" as const,
      evidenceId: `${match.sourceUrl}#${match.symbol}:${match.series}:${match.isin}`,
      publicEvidence: {
        sourceUrl: match.sourceUrl,
        sourceName: `${match.exchange} Equity Securities Master`,
        referenceCompanyName: match.companyName,
        symbol: match.symbol,
        series: match.series,
        isin: match.isin,
      },
    }];
  });
}