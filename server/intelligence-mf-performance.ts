import { addDaysIso } from "./gains-statement";
import { normalizeIntelligenceName, matchIntelligenceName } from "./intelligence-name-match";
import { fetchAmfiSchemeMaster, fetchNavHistory, type AmfiScheme } from "./mf-data";

export interface ScopedFund {
  name: string; isin?: string | null; schemeCode?: string | null;
  statementDate: string; purchaseDate?: string | null;
}
export interface FundPerformanceQuery {
  target: string; months: number; openingDate: string | null; endDate: string | null;
  equityOnly: boolean; offset: number;
}
type Nav = { date: string; nav: string };
const plan = (name: string) => /\bdirect\b/i.test(name) ? "direct"
  : /\b(regular|reg)\b/i.test(name) ? "regular" : null;
const income = (name: string) => /\b(idcw|dividend|payout|reinvestment)\b/i.test(name);
function isoNavDate(date: string): string | null {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(date);
  const iso = match ? `${match[3]}-${match[2]}-${match[1]}` : date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}
/** NAV-only scheme return: never a personal XIRR or cash-flow reconstruction. */
export function navPeriodReturn(history: Nav[], opening: string, closing: string) {
  const points = history.flatMap(p => {
    const date = isoNavDate(p.date), nav = Number(p.nav);
    return date && Number.isFinite(nav) && nav > 0 ? [{ date, nav }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const latest = points.filter(p => p.date <= closing).at(-1);
  if (!latest) return { status: "unavailable", reason: "No NAV on or before the requested closing date." };
  const start = points.filter(p => p.date <= opening).at(-1);
  if (!start || start.date < addDaysIso(opening, -7)) return {
    status: "unavailable", reason: "NAV history does not cover the requested opening date.",
    earliestNavDate: points[0]?.date, latestNavDate: latest.date,
  };
  if (latest.date <= start.date) return { status: "unavailable", reason: "Two distinct NAV dates are required." };
  const years = (+new Date(latest.date) - +new Date(start.date)) / (365.25 * 86400000);
  const totalReturnPct = (latest.nav / start.nav - 1) * 100;
  return {
    status: "ok", openingDate: start.date, closingDate: latest.date,
    openingNav: start.nav, closingNav: latest.nav, totalReturnPct,
    annualizedReturnPct: years >= 1 ? (Math.pow(latest.nav / start.nav, 1 / years) - 1) * 100 : null,
    closingLagDays: Math.round((+new Date(closing) - +new Date(latest.date)) / 86400000),
  };
}

export async function calculateScopedFundPerformance(
  funds: ScopedFund[], query: FundPerformanceQuery, today: string,
  deps = { master: fetchAmfiSchemeMaster, history: (code: string) => fetchNavHistory(code, 0) },
) {
  const closing = query.endDate || today;
  if (isoNavDate(closing) !== closing) throw new SyntaxError("Invalid closing date");
  const trailing = new Date(`${closing}T00:00:00Z`);
  const day = trailing.getUTCDate();
  trailing.setUTCDate(1); trailing.setUTCMonth(trailing.getUTCMonth() - query.months);
  const lastDay = new Date(Date.UTC(trailing.getUTCFullYear(), trailing.getUTCMonth() + 1, 0)).getUTCDate();
  trailing.setUTCDate(Math.min(day, lastDay));
  const opening = query.openingDate || trailing.toISOString().slice(0, 10);
  if (isoNavDate(opening) !== opening || isoNavDate(closing) !== closing || opening >= closing || closing > today)
    throw new SyntaxError("Invalid NAV performance dates");
  const master = await deps.master();
  if (!master.size) return { status: "unavailable", reason: "The scheme identity directory is temporarily unavailable. This is not missing portfolio history." };
  const match = query.target ? matchIntelligenceName(query.target, funds.map(f => f.name)) : null;
  const matches = new Set(match?.names.map(normalizeIntelligenceName));
  const selected = query.target ? funds.filter(f => matches.has(normalizeIntelligenceName(f.name))) : funds;
  if (match && matches.size > 1) return { status: "clarification_required", candidates: match.names };
  const unique = Array.from(new Map(selected.map(f => [JSON.stringify([normalizeIntelligenceName(f.name), f.isin || "", f.schemeCode || ""]), f])).values());
  const resolved = unique.map(fund => {
    let candidates: AmfiScheme[];
    if (fund.isin) candidates = Array.from(master.values()).filter(s =>
      [s.isinGrowth, s.isinPayout, s.isinReinvestment].some(i => i?.toUpperCase() === fund.isin!.toUpperCase()));
    else if (fund.schemeCode) candidates = Array.from(master.values()).filter(s => s.code === fund.schemeCode);
    else candidates = Array.from(master.values()).filter(s =>
      [s.schemeName, s.navName].some(n => normalizeIntelligenceName(n) === normalizeIntelligenceName(fund.name)));
    const scheme = candidates.length === 1 ? candidates[0] : undefined;
    const sourcePlan = plan(fund.name), resolvedPlan = scheme && plan(`${scheme.schemeName} ${scheme.navName}`);
    const mismatch = sourcePlan && resolvedPlan && sourcePlan !== resolvedPlan;
    return { fund, scheme: mismatch ? undefined : scheme, reason: mismatch
      ? "The saved scheme link conflicts with the holding's direct/regular plan; identity needs review."
      : "No unique verified scheme link. Confirm the scheme code or ISIN; no statement upload is necessarily needed." };
  });
  const excludedNonEquity = resolved.filter(r => r.scheme && query.equityOnly && !/^Equity Scheme\b/i.test(r.scheme.schemeCategory)).length;
  const eligible = resolved.filter(r => !r.scheme || !query.equityOnly || /^Equity Scheme\b/i.test(r.scheme.schemeCategory));
  const page = eligible.slice(query.offset, query.offset + 10);
  const rows = [];
  // Small bounded batches avoid saturating the upstream NAV provider.
  for (let i = 0; i < page.length; i += 3) {
    rows.push(...await Promise.all(page.slice(i, i + 3).map(async ({ fund, scheme, reason }) => {
      const base = { name: fund.name, statementDate: fund.statementDate };
      if (!scheme) return { ...base, status: "unavailable", reason };
      if (income(fund.name) || income(scheme.navName) || income(scheme.schemeName) ||
          (fund.isin && fund.isin !== scheme.isinGrowth)) return {
        ...base, status: "unavailable", reason: "Distribution-option fund: NAV change alone omits distributions and is not a total return.",
      };
      const history = await deps.history(scheme.code);
      if (!history || history.status !== "SUCCESS" || String(history.meta.scheme_code) !== scheme.code)
        return { ...base, status: "unavailable", reason: "Historical NAV service unavailable or returned a different scheme. This is not missing investor history." };
      return { ...base, schemeName: scheme.navName, schemeCode: scheme.code,
        ...navPeriodReturn(history.data, opening, closing) };
    })));
  }
  return {
    basis: "Scheme NAV performance of funds in the selected scope's latest saved holdings. NOT personal XIRR, not a portfolio return, and not historical membership of the portfolio.",
    requestedOpeningDate: opening, requestedClosingDate: closing,
    rows, excludedNonEquity, matchedSpelling: match?.fuzzy ? match.names : undefined,
    nextOffset: query.offset + 10 < eligible.length ? query.offset + 10 : null,
    limitations: "Do not average these returns or infer investment profit. Use each row's actual NAV dates; stale closing NAVs must be disclosed. Do not rank different measured windows together. Personal XIRR needs verified opening units and complete intervening cash flows, not merely scheme NAV history.",
  };
}