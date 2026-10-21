import { snapshotDateToIso } from "@shared/snapshot-date";
import { latestValuationDate } from "./valuationFreshness";

export type AuthoritativeLrsRow = {
  name?: string | null;
  investmentType?: string | null;
  id?: string;
  portfolioId?: string | null;
  portfolioName?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  currency?: string | null;
  currentValue?: number | null;
  currentValueInr?: number | null;
  nativeValueReviewReason?: string | null;
  asOfDate?: string | null;
  valuationSource?: "cached" | "statement";
  priceDate?: string | null;
  valuationStale?: boolean;
};

export type LrsHeadlineScope = {
  entityIds: ReadonlySet<string> | null;
  includeUnassigned: boolean;
};

export type LrsHeadlinePortfolio = {
  portfolioId: string;
  portfolioName: string;
  currency: string;
  value: number;
  valueInr: number;
  snapshotDate: string | null;
  valuationComplete: boolean;
  valuationSource: "cached" | "statement" | "mixed";
  priceDate: string | null;
  valuationStale: boolean;
  rows: AuthoritativeLrsRow[];
};

export type LrsHeadline = {
  valueInr: number;
  valuationComplete: boolean;
  missingInrValuations: number;
  nativeValueReviewCount: number;
  nativeValueReviewInr: number;
  portfolioCount: number;
  rows: AuthoritativeLrsRow[];
  portfolios: LrsHeadlinePortfolio[];
};

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function authoritativePriceDate(row: AuthoritativeLrsRow, statementDate: string | null): string | null {
  if (row.valuationSource === "cached") return row.priceDate || statementDate;
  return snapshotDateToIso(row.priceDate) || statementDate;
}

/**
 * The LRS register rows are authoritative: supersession, tombstones, ledger
 * corrections, persisted quotes and persisted FX have already been applied
 * while building them. Both consumers must only scope and sum those rows.
 *
 * Deliberately no snapshot-header residual is added for FOREIGN_STOCKS.
 */
export function calculateAuthoritativeLrsHeadline(
  authoritativeRows: readonly AuthoritativeLrsRow[],
  scope: LrsHeadlineScope = { entityIds: null, includeUnassigned: false },
): LrsHeadline {
  const rows = authoritativeRows.filter((row) => {
    if (!scope.entityIds) return true;
    return row.entityId
      ? scope.entityIds.has(row.entityId)
      : scope.includeUnassigned;
  });
  let valueInr = 0;
  let missingInrValuations = 0;
  let nativeValueReviewCount = 0;
  let nativeValueReviewInr = 0;
  const grouped = new Map<string, LrsHeadlinePortfolio>();
  for (const row of rows) {
    const currentValueInr = finite(row.currentValueInr);
    const currentValue = finite(row.currentValue) ?? 0;
    if (currentValueInr != null) valueInr += currentValueInr;
    else if (currentValue !== 0) missingInrValuations++;
    if (row.nativeValueReviewReason && currentValueInr != null) {
      nativeValueReviewCount++;
      nativeValueReviewInr += currentValueInr;
    }

    const portfolioId = row.portfolioId || "__unassigned_portfolio__";
    const currency = String(row.currency || "INR").toUpperCase();
    // A portfolio can contain instruments with distinct native currencies.
    // Keep native totals meaningful while INR remains the cross-currency total.
    const portfolioCurrencyKey = `${portfolioId}:${currency}`;
    const rowDate = snapshotDateToIso(row.asOfDate);
    const rowPriceDate = authoritativePriceDate(row, rowDate);
    let portfolio = grouped.get(portfolioCurrencyKey);
    if (!portfolio) {
      portfolio = {
        portfolioId,
        portfolioName: row.portfolioName || "LRS",
        currency,
        value: 0,
        valueInr: 0,
        snapshotDate: rowDate,
        valuationComplete: true,
        valuationSource: row.valuationSource || "statement",
        priceDate: rowPriceDate,
        valuationStale: row.valuationStale ?? false,
        rows: [],
      };
      grouped.set(portfolioCurrencyKey, portfolio);
    }
    portfolio.rows.push(row);
    if (portfolio.valuationSource !== (row.valuationSource || "statement")) {
      portfolio.valuationSource = "mixed";
    }
    portfolio.priceDate = latestValuationDate([portfolio.priceDate, rowPriceDate]);
    portfolio.valuationStale ||= row.valuationStale ?? false;
    portfolio.value += currentValue;
    if (currentValueInr != null) portfolio.valueInr += currentValueInr;
    else if (currentValue !== 0) portfolio.valuationComplete = false;
    if (rowDate && (!portfolio.snapshotDate || rowDate > portfolio.snapshotDate)) {
      portfolio.snapshotDate = rowDate;
    }
  }
  return {
    valueInr,
    valuationComplete: missingInrValuations === 0,
    missingInrValuations,
    nativeValueReviewCount,
    nativeValueReviewInr,
    portfolioCount: new Set(rows.map((row) => row.portfolioId || "__unassigned_portfolio__")).size,
    rows,
    portfolios: Array.from(grouped.values()),
  };
}