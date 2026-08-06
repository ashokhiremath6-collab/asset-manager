/**
 * Live AMFI NAV overlay for mutual fund holdings.
 *
 * Shared by /api/portfolios/mf-consolidated, /api/dashboard and
 * /api/family-groups/summary so all three surfaces reprice MF holdings the
 * same way: match by ISIN (rawRowJson.isin / ticker "INF…") first, then by
 * stored scheme code via company name; reprice units × latest NAV; totals
 * stay snapshot base + live delta so unmatched holdings keep statement values.
 */
import { fetchAmfiCurrentNavs } from "./mf-data";
import { storage } from "./storage";

export interface LiveNavHit {
  nav: number;
  date: string;
}

export interface MfLiveNavOverlay {
  /** false when AMFI is unreachable — callers keep statement values */
  active: boolean;
  /** Live NAV for a holding, or null when the fund can't be matched. */
  lookup(h: {
    quantity?: number | null;
    ticker?: string | null;
    companyName?: string | null;
    rawRowJson?: unknown;
  }): LiveNavHit | null;
}

/** AMFI dates are "DD-Mon-YYYY" free text — parse before comparing, never lexically. */
export function parseAmfiDate(s: string): number {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) return 0;
  const months: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const mo = months[m[2].toLowerCase()];
  return mo === undefined ? 0 : Date.UTC(+m[3], mo, +m[1]);
}

/**
 * Build the overlay once per request and reuse it across portfolios.
 * Never throws — on AMFI failure returns an inactive overlay.
 */
export async function buildMfLiveNavOverlay(): Promise<MfLiveNavOverlay> {
  const isinIndex = new Map<string, LiveNavHit>();
  let amfiNavMap: Map<string, { nav: number; date: string }> = new Map();
  try {
    amfiNavMap = await fetchAmfiCurrentNavs();
    amfiNavMap.forEach((entry: any) => {
      if (entry.isinGrowth && entry.isinGrowth !== "-") isinIndex.set(entry.isinGrowth.toUpperCase(), { nav: entry.nav, date: entry.date });
      if (entry.isinDiv && entry.isinDiv !== "-") isinIndex.set(entry.isinDiv.toUpperCase(), { nav: entry.nav, date: entry.date });
    });
  } catch {
    /* fall back to statement values */
  }
  if (amfiNavMap.size === 0) {
    return { active: false, lookup: () => null };
  }

  // Fallback match: company name → stored scheme code (populated by MF Research).
  let schemeCodeByName: Map<string, string> | null = null;
  try {
    const [allCompanies, allMfData] = await Promise.all([
      storage.getCompanies(),
      storage.getAllMutualFundData(),
    ]);
    const codeByCompanyId = new Map<string, string>();
    for (const d of allMfData) {
      if (d.schemeCode && /^\d+$/.test(d.schemeCode)) codeByCompanyId.set(d.companyId, d.schemeCode);
    }
    schemeCodeByName = new Map();
    for (const c of allCompanies) {
      const code = codeByCompanyId.get(c.id);
      if (code) schemeCodeByName.set(c.name.toLowerCase().trim(), code);
    }
  } catch {
    schemeCodeByName = null;
  }

  return {
    active: true,
    lookup(h) {
      const units = typeof h.quantity === "number" && h.quantity > 0 ? h.quantity : null;
      if (!units) return null;
      const isin: string | undefined = (h.rawRowJson as any)?.isin || h.ticker || undefined;
      if (isin && /^INF/i.test(isin)) {
        const hit = isinIndex.get(isin.toUpperCase());
        if (hit) return hit;
      }
      if (schemeCodeByName && h.companyName) {
        const code = schemeCodeByName.get(h.companyName.toLowerCase().trim());
        if (code) {
          const entry = amfiNavMap.get(code);
          if (entry) return { nav: entry.nav, date: entry.date };
        }
      }
      return null;
    },
  };
}

export interface LiveDeltaResult {
  /** Sum of (units × liveNAV − stored currentValue) across matched holdings. */
  delta: number;
  pricedLive: number;
  latestNavDate: string | null;
}

/**
 * Live repricing delta for a set of holdings: add to a snapshot-based total so
 * partially-matched portfolios keep snapshot residuals. Optionally mutates
 * each matched holding's currentValue/marketPrice in place (mirrors the
 * dashboard's live-equity behavior so downstream breakdowns stay consistent).
 */
export function computeMfLiveDelta(
  overlay: MfLiveNavOverlay,
  holdings: any[],
  opts: { mutateHoldings?: boolean } = {},
): LiveDeltaResult {
  let delta = 0;
  let pricedLive = 0;
  let latestNavDate: string | null = null;
  if (!overlay.active) return { delta, pricedLive, latestNavDate };
  for (const h of holdings) {
    const hit = overlay.lookup(h);
    if (!hit) continue;
    const liveValue = h.quantity * hit.nav;
    delta += liveValue - (h.currentValue || 0);
    pricedLive++;
    if (!latestNavDate || parseAmfiDate(hit.date) > parseAmfiDate(latestNavDate)) latestNavDate = hit.date;
    if (opts.mutateHoldings) {
      h.currentValue = Math.round(liveValue * 100) / 100;
      h.marketPrice = hit.nav;
    }
  }
  return { delta, pricedLive, latestNavDate };
}
