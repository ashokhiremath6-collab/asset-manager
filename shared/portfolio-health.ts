import type { InsightValuationBasis } from "./ai-insight-valuation";

export type ExposurePart = {
  identity: string | null;
  name: string;
  sector: string | null;
  weightPct: number;
  date: string;
};
export type HealthPosition = {
  id: string;
  name: string;
  valueInr: number | null;
  date: string | null;
  identity: string | null;
  sector: string | null;
  currency: string | null;
  kind: "stock" | "wrapper" | "unknown";
  instrumentType?: string | null;
  constituents?: ExposurePart[];
};
export type HealthAccount = {
  id: string;
  name: string;
  assetClass: string;
  valueInr: number;
  date: string | null;
  valuationSource?: string | null;
  positions: HealthPosition[];
};
export type ExposureContribution = {
  accountId: string; account: string; instrumentId: string; instrument: string;
  assetClass: string; valueInr: number; date: string; valuationDate: string;
};
export type CombinedExposure = {
  identity: string; name: string; valueInr: number; allocationPct: number | null;
  overlapping: boolean; contributions: ExposureContribution[];
};
export type PortfolioHealthReport = {
  version: 1;
  checks: { id: string; title: string; finding: string }[];
  observations: string[];
  actions: string[];
  gaps: string[];
  recordedInstruments?: {
    account: string; name: string; identity: string | null; sector: string | null;
    kind: HealthPosition["kind"]; instrumentType: string | null; valueInr: number; date: string;
  }[];
  overlap: {
    stocks: CombinedExposure[]; sectors: CombinedExposure[];
    allStocks?: CombinedExposure[]; allSectors?: CombinedExposure[];
    stockCoveredInr: number; sectorCoveredInr: number;
    stockCoveragePct: number | null; sectorCoveragePct: number | null;
    missingAccountCount: number; rejectedEvidenceCount: number;
  };
};

const money = (n: number) => `₹${(n / 1e7).toFixed(2)} Cr`;
const pct = (n: number, total: number) => total > 0 ? n / total * 100 : null;
const pctText = (n: number | null) => n == null ? "unavailable" : `${n.toFixed(2)}%`;
const validDate = (date: string | null, asOf: string): date is string => {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date && date <= asOf;
};

/** Read-time attribution only. A wrapper is replaced by evidenced portions, never added to them. */
export function buildPortfolioHealth(basis: InsightValuationBasis, accounts: HealthAccount[]): PortfolioHealthReport {
  const stocks = new Map<string, CombinedExposure>();
  const sectors = new Map<string, CombinedExposure>();
  const seenAccounts = new Set<string>();
  const accountBudgets = new Map<string, number>();
  let stockCovered = 0, sectorCovered = 0, missing = 0, rejected = 0;
  const recordedInstruments: NonNullable<PortfolioHealthReport["recordedInstruments"]> = [];
  const currencies = new Map<string, number>();
  const largestAccounts: HealthAccount[] = [];
  const add = (map: Map<string, CombinedExposure>, key: string, name: string, contribution: ExposureContribution) => {
    const row = map.get(key) || { identity: key, name, valueInr: 0, allocationPct: null, overlapping: false, contributions: [] };
    row.valueInr += contribution.valueInr;
    row.contributions.push(contribution);
    map.set(key, row);
  };
  const classValues = new Map(basis.assetClasses.map(row => [row.name, row.valueInr]));
  for (const account of accounts) {
    if (seenAccounts.has(account.id)) continue;
    seenAccounts.add(account.id);
    if (!Number.isFinite(account.valueInr) || account.valueInr <= 0) continue;
    // The adapter may only attribute money already owned by the canonical class.
    const budget = classValues.get(account.assetClass);
    const used = accountBudgets.get(account.assetClass) || 0;
    if (budget == null || used + account.valueInr > budget + 0.02) { rejected++; continue; }
    accountBudgets.set(account.assetClass, used + account.valueInr);
    largestAccounts.push(account);
    const positions = [...new Map(account.positions.map(row => [row.id, row])).values()];
    const valued = positions.filter(row => row.valueInr != null && Number.isFinite(row.valueInr) && row.valueInr > 0);
    if (valued.reduce((sum, row) => sum + row.valueInr!, 0) > account.valueInr + 0.02) {
      rejected++; missing++; continue;
    }
    let accountStock = 0;
    for (const position of valued) {
      if (!validDate(position.date, basis.asOf)) { rejected++; continue; }
      recordedInstruments.push({
        account: account.name, name: position.name, identity: position.identity, sector: position.sector,
        kind: position.kind, instrumentType: position.instrumentType || null,
        valueInr: position.valueInr!, date: position.date!,
      });
      if (position.kind === "stock" && position.currency) {
        currencies.set(position.currency, (currencies.get(position.currency) || 0) + position.valueInr!);
      }
      const parts: ExposurePart[] = position.kind === "stock"
        ? [{ identity: position.identity, name: position.name, sector: position.sector, weightPct: 100, date: position.date }]
        : position.kind === "wrapper" ? position.constituents || [] : [];
      const sum = parts.reduce((total, part) => total + part.weightPct, 0);
      if (parts.some(part => !Number.isFinite(part.weightPct) || part.weightPct < 0 || part.weightPct > 100
        || !validDate(part.date, basis.asOf) || part.date > position.date!) || sum > 100 + 1e-8) { rejected++; continue; }
      // Duplicate security rows inside a published weight table are ambiguous, not extra ownership.
      const identities = parts.map(part => part.identity).filter(Boolean);
      if (new Set(identities).size !== identities.length) { rejected++; continue; }
      for (const part of parts) {
        const valueInr = position.valueInr! * part.weightPct / 100;
        if (valueInr <= 0) continue;
        const contribution: ExposureContribution = {
          accountId: account.id, account: account.name, instrumentId: position.id, instrument: position.name,
          assetClass: account.assetClass, valueInr, date: part.date, valuationDate: position.date,
        };
        if (part.identity) {
          add(stocks, part.identity, part.name, contribution);
          stockCovered += valueInr; accountStock += valueInr;
        }
        if (part.sector?.trim()) {
          // Case/whitespace normalization only; no guessed sector equivalences.
          add(sectors, part.sector.trim().toLowerCase(), part.sector.trim(), contribution);
          sectorCovered += valueInr;
        }
      }
    }
    if (accountStock + 0.02 < account.valueInr) missing++;
  }
  const finish = (map: Map<string, CombinedExposure>, limit: number) => [...map.values()].map(row => ({
    ...row, allocationPct: pct(row.valueInr, basis.totalValueInr),
    overlapping: new Set(row.contributions.map(c => `${c.accountId}:${c.instrumentId}`)).size > 1,
  })).sort((a, b) => b.valueInr - a.valueInr || a.identity.localeCompare(b.identity)).slice(0, limit);
  // Display limits must never limit the inventory used for portfolio advice.
  const allStocks = finish(stocks, stocks.size), allSectors = finish(sectors, sectors.size);
  const stockRows = allStocks.slice(0, 5), sectorRows = allSectors.slice(0, 3);
  const biggest = [...basis.assetClasses].sort((a, b) => b.valueInr - a.valueInr)[0];
  largestAccounts.sort((a, b) => b.valueInr - a.valueInr);
  const liquid = basis.assetClasses.filter(row => row.name === "Bank Cash" || row.name === "Short Term Funds")
    .reduce((sum, row) => sum + row.valueInr, 0);
  const datedAccounts = largestAccounts.filter(row => validDate(row.date, basis.asOf));
  const sourceCounts = new Map<string, number>();
  for (const account of largestAccounts) {
    const source = account.valuationSource || "unspecified";
    sourceCounts.set(source, (sourceCounts.get(source) || 0) + 1);
  }
  const stockCoveragePct = pct(stockCovered, basis.totalValueInr), sectorCoveragePct = pct(sectorCovered, basis.totalValueInr);
  const gaps = [
    "Underlying coverage is partial unless every relevant investment has a dated, identifier-linked holding list. Uncovered value is not zero exposure.",
    "Withdrawal availability, lock-ins and full economic currency exposure are not established by account totals or reporting currency.",
    "Fund look-through is limited to already cached, scheme-code-linked provider holdings. Missing caches or identifiers are not resolved through searches or name matching.",
  ];
  if (rejected) gaps.push(`${rejected} evidence group(s) could not be attributed safely; no balancing or rescaling was applied.`);
  if (!basis.valuationComplete) gaps.push("The Dashboard itself has unavailable valuations; this review uses its known subtotal.");
  const observations = [
    biggest ? `Largest recorded asset class: ${biggest.name}, ${money(biggest.valueInr)} (${pctText(biggest.allocationPct)} of the Dashboard total).` : "No valued asset classes are available.",
    `Recorded bank cash and short-term funds: ${money(liquid)}. This is not a guarantee of immediate liquidity.`,
    `Identifier-linked stock coverage: ${money(stockCovered)} (${pctText(stockCoveragePct)}); sector coverage: ${money(sectorCovered)} (${pctText(sectorCoveragePct)}).`,
  ];
  const actions = [
    "Review the largest recorded allocations against your own agreed targets; no target weights or trades have been inferred.",
    "For investments without look-through coverage, review their dated underlying holdings before drawing stock or sector concentration conclusions.",
  ];
  return {
    version: 1,
    recordedInstruments,
    checks: [
      { id: "allocation", title: "Allocation", finding: `${basis.assetClasses.length} asset classes reconcile to the Dashboard total of ${money(basis.totalValueInr)}. Percentages use that same denominator.` },
      { id: "concentration", title: "Concentration", finding: largestAccounts[0]
        ? `Largest evidenced account: ${largestAccounts[0].name}, ${money(largestAccounts[0].valueInr)} (${pctText(pct(largestAccounts[0].valueInr, basis.totalValueInr))}). Combined stock exposures below are a covered subset, not a whole-portfolio ranking.`
        : "No reconciled account-level evidence is available. Asset-class allocation remains available." },
      { id: "liquidity", title: "Liquidity", finding: `Bank cash and short-term fund registers total ${money(liquid)}. Lock-ins, withdrawal restrictions and spending needs are not verified here.` },
      { id: "currency", title: "Currency", finding: currencies.size
        ? `Dated direct-stock denominations: ${[...currencies].sort(([a], [b]) => a.localeCompare(b)).map(([currency, value]) => `${currency}: ${money(value)}`).join("; ")}. Fund/account reporting currency is not treated as economic exposure. Remaining currency exposure is unavailable.`
        : "Economic currency exposure is unavailable from the supplied evidence. INR reporting does not establish INR exposure." },
      { id: "valuation", title: "Valuation coverage", finding: `${datedAccounts.length} of ${largestAccounts.length} evidenced accounts have usable recorded dates. Sources: ${[...sourceCounts].map(([source, count]) => `${source}: ${count}`).join("; ") || "unavailable"}. The basis was captured on ${basis.asOf}; individual statement/price dates remain attached. Manual or unspecified marks are not verified market prices. Capturing the basis today does not make older marks current.` },
      { id: "overlap", title: "Stock and sector overlap", finding: `Top five stocks and top three sectors use dated constituents only. Identified stock exposure is ${pctText(stockCoveragePct)} of the Dashboard; identified sector exposure is ${pctText(sectorCoveragePct)}. These are not coverage percentages of the unknown equity universe. Wrappers are not counted again. Fund exposure is an estimate using the investment value multiplied by its dated reported weights, not proof of today's constituents.` },
    ],
    observations, actions, gaps,
    overlap: {
      stocks: stockRows, sectors: sectorRows, stockCoveredInr: stockCovered, sectorCoveredInr: sectorCovered,
      allStocks, allSectors,
      stockCoveragePct, sectorCoveragePct, missingAccountCount: missing, rejectedEvidenceCount: rejected,
    },
  };
}

/** Fixed report, not an open-ended model search. Every financial number above is engine-owned. */
export function portfolioHealthMarkdown(report: PortfolioHealthReport): string {
  return [
    "## Portfolio Health — six recorded-data checks",
    ...report.checks.flatMap(check => [`### ${check.title}`, check.finding]),
    "### Three material observations", ...report.observations.map(text => `- ${text}`),
    "### Review actions", ...report.actions.slice(0, 3).map(text => `- ${text}`),
    "### Evidence gaps", ...report.gaps.map(text => `- ${text}`),
  ].join("\n");
}
