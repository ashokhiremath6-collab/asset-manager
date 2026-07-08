/**
 * APMI (Association of Portfolio Managers in India) Live Data Integration
 *
 * APMI publishes a monthly "Industry Compendium" PDF at:
 *   https://www.apmiindia.org/apmi/
 *
 * IMPORTANT DATA SCOPE NOTE:
 * The APMI compendium contains ONLY industry-level aggregate statistics:
 *   - Total AUM (discretionary + advisory)
 *   - Number of registered portfolio managers and clients
 *   - Category-wise flows
 * It does NOT contain individual PMS scheme performance data (returns, alpha,
 * sharpe, etc.). Scheme-level data is published by each portfolio manager as
 * SEBI-mandated quarterly disclosures on their own websites.
 *
 * This module fetches and parses what APMI DOES publish, making it available
 * via the admin refresh endpoint and the PMS League Table industry context panel.
 */

const APMI_BASE_URL = "https://www.apmiindia.org";
const APMI_COMPENDIUM_PAGE = "https://www.apmiindia.org/apmi/compendium";
const APMI_STATS_TTL = 12 * 60 * 60 * 1000; // 12 hours — monthly data, but check twice daily

export interface ApmiIndustryStats {
  totalAumCr: number | null;
  discretionaryAumCr: number | null;
  advisoryAumCr: number | null;
  totalClients: number | null;
  totalPortfolioManagers: number | null;
  asOfDate: string | null;
  fetchedAt: string;
  source: "live" | "cached" | "unavailable";
  sourceUrl: string;
}

let apmiStatsCache: { data: ApmiIndustryStats; ts: number } | null = null;
let apmiStatsFetchPromise: Promise<ApmiIndustryStats> | null = null;

/**
 * Parse AUM value from text like "₹29,42,145" or "29,42,145.31" → crores.
 * APMI reports AUM in ₹ Crores in the compendium.
 */
function parseApmiAmount(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[₹,\s]/g, "").trim();
  const val = parseFloat(cleaned);
  return isFinite(val) && val > 0 ? val : null;
}

/**
 * Attempt to extract industry stats from an APMI HTML page or compendium page.
 * Parses known text patterns: total AUM, client counts, manager counts.
 */
function extractStatsFromHtml(html: string): Partial<ApmiIndustryStats> {
  const stats: Partial<ApmiIndustryStats> = {};

  // Try to extract total AUM — APMI typically uses patterns like
  // "Total AUM: ₹XX,XX,XXX Crore" or tables with AUM headers
  const aumPatterns = [
    /total\s+aum[:\s]*₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)?/i,
    /assets\s+under\s+management[:\s]*₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)?/i,
    /aum\s*(?:as\s+of[^:]*)?[:\s]*₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)?/i,
  ];
  for (const pat of aumPatterns) {
    const m = html.match(pat);
    if (m) {
      const v = parseApmiAmount(m[1]);
      if (v) { stats.totalAumCr = v; break; }
    }
  }

  // Discretionary AUM
  const discPatterns = [
    /discretionary[:\s]*₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)?/i,
  ];
  for (const pat of discPatterns) {
    const m = html.match(pat);
    if (m) {
      const v = parseApmiAmount(m[1]);
      if (v) { stats.discretionaryAumCr = v; break; }
    }
  }

  // Advisory AUM
  const advPatterns = [
    /advisory[:\s]*₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)?/i,
  ];
  for (const pat of advPatterns) {
    const m = html.match(pat);
    if (m) {
      const v = parseApmiAmount(m[1]);
      if (v) { stats.advisoryAumCr = v; break; }
    }
  }

  // Client count
  const clientPatterns = [
    /(?:total\s+)?(?:no\.?\s+of\s+)?clients?[:\s]*([\d,]+)/i,
    /investors?[:\s]*([\d,]+)/i,
  ];
  for (const pat of clientPatterns) {
    const m = html.match(pat);
    if (m) {
      const v = parseInt(m[1].replace(/,/g, ""), 10);
      if (isFinite(v) && v > 0) { stats.totalClients = v; break; }
    }
  }

  // Portfolio manager count
  const pmPatterns = [
    /portfolio\s+managers?[:\s]*([\d,]+)/i,
    /registered\s+(?:sebi\s+)?pms[:\s]*([\d,]+)/i,
  ];
  for (const pat of pmPatterns) {
    const m = html.match(pat);
    if (m) {
      const v = parseInt(m[1].replace(/,/g, ""), 10);
      if (isFinite(v) && v > 0) { stats.totalPortfolioManagers = v; break; }
    }
  }

  // Date extraction
  const datePatterns = [
    /(?:as\s+of|as\s+at|data\s+as\s+of)[:\s]*([A-Za-z]+\s+\d{4})/i,
    /(?:as\s+of|as\s+at|data\s+as\s+of)[:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /(?:march|april|may|june|july|august|september|october|november|december|january|february)\s+\d{4}/i,
  ];
  for (const pat of datePatterns) {
    const m = html.match(pat);
    if (m) { stats.asOfDate = m[1] || m[0]; break; }
  }

  return stats;
}

/**
 * Fetch live APMI industry statistics from apmiindia.org.
 * Falls back to cached data if the live fetch fails.
 * Cached for 12 hours (APMI updates monthly).
 */
export async function fetchApmiIndustryStats(): Promise<ApmiIndustryStats> {
  if (apmiStatsCache && Date.now() - apmiStatsCache.ts < APMI_STATS_TTL) {
    return apmiStatsCache.data;
  }
  if (apmiStatsFetchPromise) return apmiStatsFetchPromise;

  apmiStatsFetchPromise = (async () => {
    const urlsToTry = [
      "https://www.apmiindia.org/apmi/compendium",
      "https://www.apmiindia.org/apmi/",
      "https://apmiindia.org/apmi/compendium",
    ];

    for (const url of urlsToTry) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; EquityDecisionDesk/1.0; +https://equitydecisiondesk.com)",
            "Accept": "text/html,application/xhtml+xml",
          },
        });
        clearTimeout(timeout);

        if (!res.ok) {
          console.warn(`[apmi] ${url} returned HTTP ${res.status}, trying next`);
          continue;
        }

        const html = await res.text();
        const extracted = extractStatsFromHtml(html);

        const result: ApmiIndustryStats = {
          totalAumCr: extracted.totalAumCr ?? null,
          discretionaryAumCr: extracted.discretionaryAumCr ?? null,
          advisoryAumCr: extracted.advisoryAumCr ?? null,
          totalClients: extracted.totalClients ?? null,
          totalPortfolioManagers: extracted.totalPortfolioManagers ?? null,
          asOfDate: extracted.asOfDate ?? null,
          fetchedAt: new Date().toISOString(),
          source: "live",
          sourceUrl: url,
        };

        apmiStatsCache = { data: result, ts: Date.now() };
        console.log(`[apmi] Fetched industry stats from ${url}:`, {
          totalAumCr: result.totalAumCr,
          clients: result.totalClients,
          pms: result.totalPortfolioManagers,
          asOf: result.asOfDate,
        });
        return result;
      } catch (err: any) {
        if (err.name === "AbortError") {
          console.warn(`[apmi] Fetch timed out: ${url}`);
        } else {
          console.warn(`[apmi] Fetch failed for ${url}:`, err.message);
        }
      }
    }

    // All URLs failed — return unavailable with cached data if any
    console.warn("[apmi] All APMI endpoints unreachable; returning unavailable");
    const unavailable: ApmiIndustryStats = {
      totalAumCr: apmiStatsCache?.data.totalAumCr ?? null,
      discretionaryAumCr: apmiStatsCache?.data.discretionaryAumCr ?? null,
      advisoryAumCr: apmiStatsCache?.data.advisoryAumCr ?? null,
      totalClients: apmiStatsCache?.data.totalClients ?? null,
      totalPortfolioManagers: apmiStatsCache?.data.totalPortfolioManagers ?? null,
      asOfDate: apmiStatsCache?.data.asOfDate ?? null,
      fetchedAt: new Date().toISOString(),
      source: "unavailable",
      sourceUrl: APMI_COMPENDIUM_PAGE,
    };

    if (apmiStatsCache) {
      unavailable.source = "cached";
    }
    return unavailable;
  })().finally(() => {
    apmiStatsFetchPromise = null;
  });

  return apmiStatsFetchPromise;
}

/**
 * Force-refresh the APMI stats cache (used by admin refresh endpoint).
 * Invalidates the cache before fetching.
 */
export async function refreshApmiStats(): Promise<ApmiIndustryStats> {
  apmiStatsCache = null;
  apmiStatsFetchPromise = null;
  return fetchApmiIndustryStats();
}
