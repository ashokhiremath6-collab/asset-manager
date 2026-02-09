const MF_API_BASE = "https://api.mfapi.in/mf";

interface NavEntry {
  date: string;
  nav: string;
}

interface MfApiResponse {
  meta: {
    fund_house: string;
    scheme_type: string;
    scheme_category: string;
    scheme_code: number;
    scheme_name: string;
  };
  data: NavEntry[];
  status: string;
}

interface MfSearchResult {
  schemeCode: number;
  schemeName: string;
}

const navCache = new Map<string, { data: MfApiResponse; ts: number }>();
const NAV_CACHE_TTL = 30 * 60 * 1000;

export async function searchMutualFunds(query: string): Promise<MfSearchResult[]> {
  try {
    const res = await fetch(`${MF_API_BASE}/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data || []).slice(0, 20).map((item: any) => ({
      schemeCode: item.schemeCode,
      schemeName: item.schemeName,
    }));
  } catch (err) {
    console.error("MF search error:", err);
    return [];
  }
}

export async function fetchNavHistory(schemeCode: string): Promise<MfApiResponse | null> {
  const cached = navCache.get(schemeCode);
  if (cached && Date.now() - cached.ts < NAV_CACHE_TTL) return cached.data;

  try {
    const res = await fetch(`${MF_API_BASE}/${schemeCode}`);
    if (!res.ok) return null;
    const data: MfApiResponse = await res.json();
    if (data.status === "SUCCESS" && data.data?.length > 0) {
      navCache.set(schemeCode, { data, ts: Date.now() });
      return data;
    }
    return null;
  } catch (err) {
    console.error(`NAV fetch error for ${schemeCode}:`, err);
    return null;
  }
}

function parseNavDate(dateStr: string): Date {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    const day = parseInt(parts[0]);
    const monthStr = parts[1];
    const year = parseInt(parts[2]);
    const months: Record<string, number> = {
      "01": 0, "02": 1, "03": 2, "04": 3, "05": 4, "06": 5,
      "07": 6, "08": 7, "09": 8, "10": 9, "11": 10, "12": 11,
      "Jan": 0, "Feb": 1, "Mar": 2, "Apr": 3, "May": 4, "Jun": 5,
      "Jul": 6, "Aug": 7, "Sep": 8, "Oct": 9, "Nov": 10, "Dec": 11,
    };
    const month = months[monthStr] ?? parseInt(monthStr) - 1;
    return new Date(year, month, day);
  }
  return new Date(dateStr);
}

function getNavOnOrBefore(entries: NavEntry[], targetDate: Date): number | null {
  for (const entry of entries) {
    const d = parseNavDate(entry.date);
    if (d <= targetDate) return parseFloat(entry.nav);
  }
  return null;
}

export interface MfPerformance {
  return6m: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  navLatest: number | null;
  navDate: string | null;
  sharpeRatio: number | null;
  stdDeviation: number | null;
  maxDrawdown: number | null;
  navHistory: { date: string; nav: number }[];
  fundHouse: string | null;
  category: string | null;
  schemeName: string | null;
}

export async function calculateMfPerformance(schemeCode: string): Promise<MfPerformance | null> {
  const data = await fetchNavHistory(schemeCode);
  if (!data || !data.data || data.data.length === 0) return null;

  const entries = data.data;
  const latestNav = parseFloat(entries[0].nav);
  const latestDate = entries[0].date;

  const now = new Date();
  const sixMonthsAgo = new Date(now); sixMonthsAgo.setMonth(now.getMonth() - 6);
  const oneYearAgo = new Date(now); oneYearAgo.setFullYear(now.getFullYear() - 1);
  const threeYearsAgo = new Date(now); threeYearsAgo.setFullYear(now.getFullYear() - 3);
  const fiveYearsAgo = new Date(now); fiveYearsAgo.setFullYear(now.getFullYear() - 5);

  const nav6m = getNavOnOrBefore(entries, sixMonthsAgo);
  const nav1y = getNavOnOrBefore(entries, oneYearAgo);
  const nav3y = getNavOnOrBefore(entries, threeYearsAgo);
  const nav5y = getNavOnOrBefore(entries, fiveYearsAgo);

  const calcReturn = (oldNav: number | null, years: number) => {
    if (!oldNav || oldNav <= 0) return null;
    if (years <= 1) return ((latestNav - oldNav) / oldNav) * 100;
    return (Math.pow(latestNav / oldNav, 1 / years) - 1) * 100;
  };

  const return6m = nav6m ? ((latestNav - nav6m) / nav6m) * 100 : null;
  const return1y = calcReturn(nav1y, 1);
  const return3y = calcReturn(nav3y, 3);
  const return5y = calcReturn(nav5y, 5);

  const dailyReturns: number[] = [];
  const recentEntries = entries.slice(0, Math.min(252, entries.length));
  for (let i = 0; i < recentEntries.length - 1; i++) {
    const curr = parseFloat(recentEntries[i].nav);
    const prev = parseFloat(recentEntries[i + 1].nav);
    if (prev > 0) dailyReturns.push((curr - prev) / prev);
  }

  let stdDeviation: number | null = null;
  let sharpeRatio: number | null = null;
  if (dailyReturns.length > 20) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / dailyReturns.length;
    const dailyStd = Math.sqrt(variance);
    stdDeviation = dailyStd * Math.sqrt(252) * 100;
    const riskFreeRate = 0.065 / 252;
    sharpeRatio = dailyStd > 0 ? ((mean - riskFreeRate) / dailyStd) * Math.sqrt(252) : null;
  }

  let maxDrawdown: number | null = null;
  if (recentEntries.length > 10) {
    let peak = 0;
    let maxDd = 0;
    for (let i = recentEntries.length - 1; i >= 0; i--) {
      const nav = parseFloat(recentEntries[i].nav);
      if (nav > peak) peak = nav;
      const dd = (peak - nav) / peak;
      if (dd > maxDd) maxDd = dd;
    }
    maxDrawdown = -maxDd * 100;
  }

  const navHistory = entries
    .slice(0, Math.min(756, entries.length))
    .filter((_: any, i: number) => i % 5 === 0)
    .map((e: NavEntry) => ({ date: e.date, nav: parseFloat(e.nav) }))
    .reverse();

  return {
    return6m,
    return1y,
    return3y,
    return5y,
    navLatest: latestNav,
    navDate: latestDate,
    sharpeRatio,
    stdDeviation,
    maxDrawdown,
    navHistory,
    fundHouse: data.meta?.fund_house || null,
    category: data.meta?.scheme_category || null,
    schemeName: data.meta?.scheme_name || null,
  };
}

export async function searchAndMatchScheme(fundName: string): Promise<MfSearchResult | null> {
  const cleanName = fundName
    .replace(/\b(direct|growth|dividend|plan|option|regular|idcw|reinvestment)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  let results = await searchMutualFunds(cleanName);
  if (results.length === 0) {
    const shorter = cleanName.split(" ").slice(0, 3).join(" ");
    results = await searchMutualFunds(shorter);
  }

  if (results.length === 0) return null;

  const nameWords = fundName.toLowerCase().split(/\s+/);
  const directGrowth = results.find((r) => {
    const sn = r.schemeName.toLowerCase();
    return sn.includes("direct") && sn.includes("growth");
  });

  if (directGrowth) return directGrowth;

  const directPlan = results.find((r) => r.schemeName.toLowerCase().includes("direct"));
  if (directPlan) return directPlan;

  let bestMatch: MfSearchResult | null = null;
  let bestScore = 0;
  for (const r of results) {
    const resultWords = r.schemeName.toLowerCase().split(/\s+/);
    const overlap = nameWords.filter((w) => resultWords.includes(w)).length;
    const score = overlap / Math.max(nameWords.length, resultWords.length);
    if (score > bestScore) {
      bestScore = score;
      bestMatch = r;
    }
  }

  return bestMatch;
}
