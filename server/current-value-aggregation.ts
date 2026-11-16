import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import { isCurrentPrivateInvestment, isCurrentPrivateEquity, isCurrentRealEstate,
  currentPrivateInvestmentValue, currentPrivateEquityValue, currentRealEstateValue } from "@shared/current-asset-policy";
export { isCurrentPrivateInvestment, isCurrentPrivateEquity, isCurrentRealEstate } from "@shared/current-asset-policy";
import {
  applyLrsCurrentView,
  selectDashboardSnapshotForScope,
  selectLatestDashboardSnapshotForScope,
  type SnapshotEntry,
} from "./dashboard-snapshot-scope";

export type CanonicalAssetClass =
  | "Direct Equity" | "PMS" | "Mutual Funds" | "Private Investments"
  | "Private Equity" | "Insurance Investments" | "Debt Funds" | "Real Estate"
  | "Fixed Income" | "Promoter Investments" | "IIFL" | "Bank Cash" | "Kotak Securities"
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

export function canonicalPortfolioIdentityKey(portfolio: any): string {
  const entityPart = portfolio.type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
  const identityName = portfolio.type === "FOREIGN_STOCKS" &&
    portfolio.provenance === "LRS_MANUAL_PRICING"
    ? `POSITION:${portfolio.id}`
    : String(portfolio.name || "").trim().toUpperCase();
  return `${portfolio.type}::${identityName}::${entityPart}`;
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
    // Every manually-created LRS position is independent, even when owners use
    // the same display name. Revisions tombstone their predecessor, so retaining
    // its zero-value portfolio also prevents a backdated revision losing to it.
    const key = canonicalPortfolioIdentityKey(portfolio);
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
  portfolio: { entityId?: string | null; type?: string | null },
  entries: SnapshotEntry<TSnapshot, THolding>[],
  entityIds: Set<string> | null,
  includeUnassigned: boolean,
) {
  if (portfolio.type === "PMS") {
    return selectLatestDashboardSnapshotForScope(
      portfolio,
      entries,
      entityIds,
      includeUnassigned,
    );
  }
  return selectDashboardSnapshotForScope(portfolio, entries, entityIds, includeUnassigned);
}

/**
 * Split one canonical current portfolio projection into owner-attributed rows.
 * This keeps an all-owners total equal to Dashboard while preserving entity filters.
 */
export function selectCanonicalOwnerSlices(
  portfolio: { entityId?: string | null; type?: string | null },
  entries: SnapshotEntry<any, any>[],
): Array<{
  entityId: string | null;
  latest: any;
  holdings: any[];
  partial?: boolean;
  authoritativeValue?: number;
}> {
  const groupSelection = selectCanonicalSnapshot(portfolio, entries, null, false);
  if (!groupSelection) return [];
  const ownerIds = new Set<string | null>(
    groupSelection.holdings.map((holding: any) => holding.entityId || null),
  );
  if (ownerIds.size === 0) ownerIds.add(portfolio.entityId || null);

  const slices: Array<{
    entityId: string | null;
    latest: any;
    holdings: any[];
    partial?: boolean;
    authoritativeValue?: number;
  }> = [];
  for (const entityId of ownerIds) {
    const ownerEntries = entries
      .map((entry) => ({
        latest: entry.latest,
        holdings: entry.holdings.filter(
          (holding: any) => (holding.entityId || null) === entityId,
        ),
      }))
      .filter((entry) => entry.holdings.length > 0);
    const selected = ownerEntries.length > 0
      ? selectCanonicalSnapshot({ ...portfolio, entityId }, ownerEntries, null, false)
      : groupSelection;
    if (!selected) continue;
    const sourceEntry = entries.find((entry) => entry.latest.id === selected.latest.id);
    const partial = !!groupSelection.partial || !!selected.partial ||
      !!sourceEntry && sourceEntry.holdings.length !== selected.holdings.length;
    slices.push({ entityId, ...selected, partial });
  }

  // A complete shared snapshot's headline remains authoritative. Allocate any
  // residual versus its owner-tagged holdings to the portfolio owner fallback,
  // matching Family Summary. A cross-date merged selection is holdings-only.
  if (!groupSelection.partial && slices.length > 1) {
    const groupValue = canonicalSnapshotBaseValue(groupSelection);
    const holdingsValue = slices.reduce(
      (sum, slice) =>
        sum + slice.holdings.reduce(
          (ownerSum: number, holding: any) => ownerSum + (holding.currentValue || 0),
          0,
        ),
      0,
    );
    const residual = groupValue - holdingsValue;
    const fallbackIndex = Math.max(
      0,
      slices.findIndex((slice) => slice.entityId === (portfolio.entityId || null)),
    );
    slices.forEach((slice, index) => {
      const ownerValue = slice.holdings.reduce(
        (sum: number, holding: any) => sum + (holding.currentValue || 0),
        0,
      );
      slice.authoritativeValue = ownerValue + (index === fallbackIndex ? residual : 0);
    });
  }
  return slices;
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
    holdings: entry.holdings.map((holding: any) => {
      const effective = byId.get(holding.id || "") ?? holding;
      // A removal must still claim the *effective* owner/account/instrument.
      // Dropping identity corrections lets an older snapshot reclaim that owner.
      return holding.__lrsRemovalTombstone
        ? { ...holding, ...effective, __lrsRemovalTombstone: true, quantity: 0, currentValue: 0 }
        : effective;
    }),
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

/** Snapshot headline unless selection/owner merging made holdings authoritative. */
export function canonicalSnapshotBaseValue(entry: {
  latest: { totalValue?: number | null };
  holdings: Array<{
    currentValue?: number | null;
    correction?: {
      correctedFields?: string[];
      sourceValues?: { currentValue?: number | null };
    };
  }>;
  partial?: boolean;
  authoritativeValue?: number;
}): number {
  if (typeof entry.authoritativeValue === "number") return entry.authoritativeValue;
  if (entry.partial) {
    return entry.holdings.reduce((sum, holding) => sum + (holding.currentValue || 0), 0);
  }
  // The statement headline is source evidence, not a recalculated sum. Keep
  // its legitimate residual but apply explicit corrections to listed rows.
  const correctionDelta = entry.holdings.reduce((sum, holding) => {
    if (!holding.correction?.correctedFields?.includes("currentValue")) return sum;
    const before = holding.correction.sourceValues?.currentValue;
    const after = holding.currentValue;
    return typeof before === "number" && Number.isFinite(before)
      && typeof after === "number" && Number.isFinite(after)
      ? sum + after - before : sum;
  }, 0);
  return (entry.latest.totalValue || 0) + correctionDelta;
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
  brokerCash?: any[];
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
    currentPrivateInvestmentValue, isCurrentPrivateInvestment);
  add(input.privateEquity || [], "Private Equity", "PRIVATE_EQUITY",
    currentPrivateEquityValue, isCurrentPrivateEquity);
  add(input.insurance || [], "Insurance Investments", "INSURANCE_INVESTMENT",
    insuranceInvestmentValue, isCurrentInsuranceInvestment);
  add(input.debtFunds || [], "Debt Funds", "DEBT_FUND", (r) => r.currentValue || 0);
  add(input.realEstate || [], "Real Estate", "REAL_ESTATE",
    currentRealEstateValue, isCurrentRealEstate);
  add(input.fixedIncome || [], "Fixed Income", "FIXED_INCOME", (r) => r.currentValue || 0);
  add(input.promoter || [], "Promoter Investments", "PROMOTER", (r) => r.currentValue || 0);
  add(input.iifl || [], "IIFL", "IIFL", (r) => r.currentValue || 0);
  add(input.bankCash || [], "Bank Cash", "CASH", (r) => r.currentValue || 0);
  add(input.brokerCash || [], "Kotak Securities", "BROKER_CASH", (r) => r.currentValue);
  add(input.shortTermFunds || [], "Short Term Funds", "STF", (r) => r.currentValue || 0);
  return { slices, excludedCurrencies: Array.from(excluded).sort() };
}

export function canonicalClassTotals(slices: CanonicalSlice[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const slice of slices) totals[slice.assetClass] = (totals[slice.assetClass] || 0) + slice.valueInr;
  return totals;
}