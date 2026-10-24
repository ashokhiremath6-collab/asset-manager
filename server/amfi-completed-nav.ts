import { assetDateToIso } from "@shared/asset-date";
import type { AmfiNavEntry } from "./mf-data";

/** The dated AMFI report has a different column order from NAVAll.txt. */
export function parseAmfiDatedReport(text: string, through: string): Map<string, AmfiNavEntry> {
  const result = new Map<string, AmfiNavEntry>();
  for (const line of text.split("\n")) {
    const p = line.split(";").map(value => value.trim());
    if (p.length !== 8 || !/^\d+$/.test(p[0])) continue;
    const date = assetDateToIso(p[7]);
    const nav = Number(p[6]);
    if (!date || date > through || !p[6] || !Number.isFinite(nav) || nav <= 0) continue;
    const previousDate = assetDateToIso(result.get(p[0])?.date);
    if (previousDate && previousDate > date) continue;
    result.set(p[0], {
      nav, date: p[7], schemeName: p[1],
      isinGrowth: p[4] && p[4] !== "-" ? p[4] : null,
      isinDiv: p[5] && p[5] !== "-" ? p[5] : null,
    });
  }
  return result;
}

/** Keep real completed observations; never relabel a future NAV with today's date. */
export function completedAmfiSnapshot(
  incoming: Map<string, AmfiNavEntry>,
  previous: Map<string, AmfiNavEntry>,
  history: Map<string, AmfiNavEntry>,
  through: string,
): Map<string, AmfiNavEntry> {
  const result = new Map(incoming);
  for (const [code, current] of incoming) {
    let chosen: AmfiNavEntry | undefined;
    for (const candidate of [previous.get(code), history.get(code), current]) {
      if (!candidate) continue;
      const date = assetDateToIso(candidate.date);
      if (!date || date > through || !Number.isFinite(candidate.nav) || candidate.nav <= 0) continue;
      // A historical row must not substitute another plan/security.
      const currentIsins = [current.isinGrowth, current.isinDiv].filter(Boolean);
      const candidateIsins = [candidate.isinGrowth, candidate.isinDiv].filter(Boolean);
      if (currentIsins.length && candidateIsins.length
          && !currentIsins.some(isin => candidateIsins.includes(isin))) continue;
      if (!chosen || date >= assetDateToIso(chosen.date)!) chosen = candidate;
    }
    if (chosen) result.set(code, { ...current, nav: chosen.nav, date: chosen.date });
  }
  return result;
}

/** One bounded source request for all advance-dated schemes, only in the refresh worker. */
export async function fetchCompletedAmfiHistory(through: string): Promise<Map<string, AmfiNavEntry>> {
  const end = new Date(`${through}T00:00:00Z`);
  const start = new Date(end.getTime() - 7 * 86_400_000);
  const format = (date: Date) => date.toLocaleDateString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
  }).replace(/ /g, "-");
  const params = new URLSearchParams({ frmdt: format(start), todt: format(end) });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?${params}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AMFI dated report HTTP ${response.status}`);
    return parseAmfiDatedReport(await response.text(), through);
  } finally {
    clearTimeout(timer);
  }
}
