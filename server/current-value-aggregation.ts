import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import {
  applyLrsCurrentView,
  selectDashboardSnapshotForScope,
  type SnapshotEntry,
} from "./dashboard-snapshot-scope";

export type CanonicalAssetClass =
  | "Direct Equity" | "PMS" | "Mutual Funds" | "Private Investments"
  | "Private Equity" | "Insurance Investments" | "Debt Funds" | "Real Estate"
  | "Fixed Income" | "Promoter Investments" | "IIFL" | "Bank Cash"
  | "Short Term Funds" | "LRS" | `Alternatives — ${string}`
  | "Alternatives (uncategorized)";

export type CanonicalSlice = {
  assetClass: CanonicalAssetClass;
  sourceType: string;
  valueInr: number;
  entityId?: string | null;
  entityName?: string | null;
  sourceId?: string | null;
};

export const isCurrentPrivateInvestment = (row: any) => row.status === "Active";
export const isCurrentPrivateEquity = (row: any) =>
  row.status === "Active" || row.status === "Partially Realized";
export const isCurrentRealEstate = (row: any) =>
  String(row.status || "").trim().toLowerCase() !== "sold";
export const isCurrentInsuranceInvestment = (row: any) =>
  !row.archivedAt && resolvedInsurancePurpose(row) === "INVESTMENT";
export const isCanonicalPortfolio = (portfolio: any) => {
  const name = String(portfolio.name || "").trim().toUpperCase();
  return !(name.startsWith("ALL ") || name.includes("CONSOLIDATED") ||
    name.includes("COMBINED") || name === "ALL");
};

export function canonicalPortfolioClass(portfolio: any): CanonicalAssetClass {
  switch (portfolio.type) {
    case "DIRECT_EQUITY": return "Direct Equity";
    case "PMS": return "PMS";
    case "MUTUAL_FUND": return "Mutual Funds";
    case "PRIVATE_INVESTMENT": return "Private Investments";
    case "PRIVATE_EQUITY": return "Private Equity";
    case "FOREIGN_STOCKS": return "LRS";
    case "ALTERNATIVES": {
      const category = String(portfolio.category || "").trim();
      return category ? `Alternatives — ${category}` : "Alternatives (uncategorized)";
    }
    default: return portfolio.type as CanonicalAssetClass;
  }
}

function snapshotDateMs(value: unknown): number {
  const parsed = Date.parse(String(value || "").replace(/-/g, " "));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The one portfolio identity/current-copy policy used by every aggregate. */
export function dedupeCurrentPortfolioEntries<T extends { portfolio: any; latest: any }>(
  entries: T[],
): T[] {
  const byKey = new Map<string, T>();
  for (const entry of entries) {
    const portfolio = entry.portfolio;
    const entityPart = portfolio.type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
    const key = `${portfolio.type}::${String(portfolio.name || "").trim().toUpperCase()}::${entityPart}`;
    const previous = byKey.get(key);
    if (!previous) {
      byKey.set(key, entry);
      continue;
    }
    const previousDate = snapshotDateMs(previous.latest?.asOfDate);
    const currentDate = snapshotDateMs(entry.latest?.asOfDate);
    const previousCreated = new Date(previous.portfolio.createdAt || 0).getTime();
    const currentCreated = new Date(portfolio.createdAt || 0).getTime();
    if (currentDate > previousDate ||
        (currentDate === previousDate && currentCreated > previousCreated)) {
      byKey.set(key, entry);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Canonical current snapshot projection. Keeping this delegation here makes
 * statement ordering, HISTORY_ONLY handling and the existing LRS/DBS
 * supersession projection inseparable from aggregate construction.
 */
export function selectCanonicalSnapshot<TSnapshot extends {
  id: string; asOfDate?: string | null; createdAt?: string | Date | null;
  sourceName?: string | null; evidenceKind?: string | null;
}, THolding extends {
  entityId?: string | null;
}>(
  portfolio: { entityId?: string | null },
  entries: SnapshotEntry<TSnapshot, THolding>[],
  entityIds: Set<string> | null,
  includeUnassigned: boolean,
) {
  return selectDashboardSnapshotForScope(portfolio, entries, entityIds, includeUnassigned);
}

export function projectCanonicalPortfolios<T extends {
  portfolio: { type?: string | null; name?: string | null; entityId?: string | null };
  latest: any;
  holdings: Array<{
    entityId?: string | null; accountId?: string | null;
    companyName?: string | null; rawHoldingText?: string | null;
  }>;
}>(entries: T[]): T[] {
  return applyLrsCurrentView(dedupeCurrentPortfolioEntries(entries)) as T[];
}

/** Apply effective tenant correction rows before *any* current-state operation. */
export function applyCanonicalHoldingCorrections<T extends {
  holdings: Array<{ id?: string | null }>;
}>(entries: T[], correctedHoldings: Array<{ id?: string | null }>): T[] {
  const byId = new Map(correctedHoldings
    .filter((holding) => !!holding.id)
    .map((holding) => [holding.id!, holding]));
  return entries.map((entry) => ({
    ...entry,
    holdings: entry.holdings.map((holding) => byId.get(holding.id || "") ?? holding),
  }));
}

/** Make a portfolio-level owner explicit before entries from several records merge. */
export function materializePortfolioHoldingOwners<
  THolding extends { entityId?: string | null },
  TEntry extends { holdings: THolding[] },
>(entries: TEntry[], portfolioEntityId: string | null | undefined): TEntry[] {
  if (!portfolioEntityId) return entries;
  return entries.map((entry) => ({
    ...entry,
    holdings: entry.holdings.map((holding) =>
      holding.entityId ? holding : { ...holding, entityId: portfolioEntityId }),
  }));
}

export type FxLookup = (currency: string) => Promise<number | null | undefined>;

/** Resolve each currency once. Unknown foreign currencies are excluded, never treated 1:1. */
export async function resolveCanonicalInrRates(
  currencies: Iterable<string | null | undefined>,
  lookup: FxLookup,
): Promise<{ rates: Map<string, number>; unavailable: string[] }> {
  const normalized = new Set(Array.from(currencies, (c) => String(c || "INR").trim().toUpperCase()));
  const rates = new Map<string, number>([["INR", 1]]);
  const unavailable: string[] = [];
  await Promise.all(Array.from(normalized).filter((c) => c !== "INR").map(async (currency) => {
    const rate = await lookup(currency);
    if (rate != null && Number.isFinite(rate) && rate > 0 && rate !== 1) rates.set(currency, rate);
    else unavailable.push(currency);
  }));
  return { rates, unavailable: unavailable.sort() };
}

export function canonicalInrValue(
  value: number | null | undefined,
  currency: string | null | undefined,
  rates: ReadonlyMap<string, number>,
): number | null {
  const code = String(currency || "INR").trim().toUpperCase();
  const rate = rates.get(code);
  return rate == null ? null : (value || 0) * rate;
}

export type CanonicalRowsInput = {
  privateInvestments?: any[];
  privateEquity?: any[];
  insurance?: any[];
  debtFunds?: any[];
  realEstate?: any[];
  fixedIncome?: any[];
  promoter?: any[];
  iifl?: any[];
  bankCash?: any[];
  shortTermFunds?: any[];
};

/** Canonical status inclusion, value field and FX policy for non-portfolio assets. */
export function buildCanonicalRowSlices(
  input: CanonicalRowsInput,
  rates: ReadonlyMap<string, number>,
): { slices: CanonicalSlice[]; excludedCurrencies: string[] } {
  const slices: CanonicalSlice[] = [];
  const excluded = new Set<string>();
  const add = (rows: any[], assetClass: CanonicalAssetClass, sourceType: string,
    valueOf: (row: any) => number, include: (row: any) => boolean = () => true) => {
    for (const row of rows) {
      if (!include(row)) continue;
      const currency = String(row.currency || "INR").trim().toUpperCase();
      const valueInr = canonicalInrValue(valueOf(row), currency, rates);
      if (valueInr == null) {
        excluded.add(currency);
        continue;
      }
      if (!valueInr) continue;
      slices.push({
        assetClass, sourceType, valueInr,
        entityId: row.entityId ?? null,
        entityName: row.entityName ?? null,
        sourceId: row.id ?? null,
      });
    }
  };
  add(input.privateInvestments || [], "Private Investments", "PRIVATE_INVESTMENT",
    (r) => r.currentValuation || 0, isCurrentPrivateInvestment);
  add(input.privateEquity || [], "Private Equity", "PRIVATE_EQUITY",
    (r) => r.nav || 0, isCurrentPrivateEquity);
  add(input.insurance || [], "Insurance Investments", "INSURANCE_INVESTMENT",
    insuranceInvestmentValue, isCurrentInsuranceInvestment);
  add(input.debtFunds || [], "Debt Funds", "DEBT_FUND", (r) => r.currentValue || 0);
  add(input.realEstate || [], "Real Estate", "REAL_ESTATE",
    (r) => r.currentValue || 0, isCurrentRealEstate);
  add(input.fixedIncome || [], "Fixed Income", "FIXED_INCOME", (r) => r.currentValue || 0);
  add(input.promoter || [], "Promoter Investments", "PROMOTER", (r) => r.currentValue || 0);
  add(input.iifl || [], "IIFL", "IIFL", (r) => r.currentValue || 0);
  add(input.bankCash || [], "Bank Cash", "CASH", (r) => r.currentValue || 0);
  add(input.shortTermFunds || [], "Short Term Funds", "STF", (r) => r.currentValue || 0);
  return { slices, excludedCurrencies: Array.from(excluded).sort() };
}

export function canonicalClassTotals(slices: CanonicalSlice[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const slice of slices) totals[slice.assetClass] = (totals[slice.assetClass] || 0) + slice.valueInr;
  return totals;
}