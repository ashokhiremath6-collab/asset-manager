import { assetDateToIso } from "@shared/asset-date";
import type { ChevronRow } from "@/components/ChevronHoldingsTable";

export const DIRECT_STOCKS_FIRST_DATE = "2026-04-01";

export function isValidDirectStockDatedViewDate(date: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    && assetDateToIso(date) === date
    && date >= DIRECT_STOCKS_FIRST_DATE
    && date <= today;
}

/**
 * Convert only the dated-history response into rows accepted by the normal
 * holdings table. Owner metadata is matched by exact entity id; names are
 * display-only and are never used to infer an identity.
 */
export function mapDirectStockDatedRows(
  investments: any[],
  entityIds: string[] | null,
  includeUnassigned: boolean,
  listing: "alphabetical" | "industry",
): Array<ChevronRow & {
  companyName: string;
  sector: string;
  scopeLabel: string;
  portfolioName?: string;
  portfolioId?: string;
  ticker?: string;
  incompleteHistoricalCoverage: boolean;
}> {
  return (investments || []).flatMap((investment: any, index: number) => {
    if (investment.closingQuantity === 0 && investment.quantityStatus === "verified") return [];

    const metadata = investment.displayHolding || {};
    const entityId = investment.entityId || metadata.entityId || null;
    if (entityIds != null && (entityId
      ? !entityIds.includes(entityId)
      : !includeUnassigned)) return [];

    const name = metadata.companyName || investment.name || "Unnamed stock";
    const entityName = investment.entityName ?? metadata.entityName ?? null;
    const sector = metadata.sector || "Other";
    const quantity = typeof investment.closingQuantity === "number" && Number.isFinite(investment.closingQuantity)
      ? investment.closingQuantity
      : null;
    const value = typeof investment.endValue === "number" && Number.isFinite(investment.endValue)
      ? investment.endValue
      : null;
    const key = String(investment.key ?? investment.currentHoldingId ?? index);
    const currency = investment.currency || "INR";
    const reasons = Array.isArray(investment.reasons) ? investment.reasons.filter(Boolean) : [];
    const unavailable = investment.status === "unavailable"
      || investment.quantityStatus !== "verified"
      || quantity == null
      || reasons.length > 0
      || value == null;
    const price = value != null && quantity != null && quantity > 0 ? value / quantity : null;

    return [{
      id: key,
      entityId,
      name,
      companyName: name,
      sector,
      scopeLabel: entityName || "Unassigned",
      portfolioName: metadata.portfolioName,
      portfolioId: metadata.portfolioId,
      ticker: metadata.ticker,
      subLabel: [entityName || "Unassigned", metadata.portfolioName].filter(Boolean).join(" · "),
      groupId: listing === "industry" ? `industry:${sector}` : "all-holdings",
      groupLabel: listing === "industry" ? sector : "All Holdings",
      purchaseDate: metadata.purchaseDate ?? null,
      quantity,
      avgCost: null,
      marketPrice: price,
      priceDate: investment.endValuationDate ?? null,
      priceNote: investment.valuationEstimated
        ? "Estimated using an earlier available close"
        : investment.endValuationDate ? "Dated closing price" : "Price unavailable",
      priceStatus: investment.endValuationDate ? "statement" : "unavailable",
      purchaseValue: null,
      currentValue: value,
      gainValue: null,
      gainPct: null,
      irr: null,
      currentHoldingsXirr: null,
      currency,
      isin: metadata.isin ?? null,
      folio: metadata.accountId ?? null,
      entityName,
      extraFields: {
        Ticker: metadata.ticker,
        Portfolio: metadata.portfolioName,
        Account: metadata.accountId,
        "Source holding ID": metadata.id,
      },
      currentValueNote: value == null
        ? reasons[0] || "Dated valuation unavailable"
        : undefined,
      nameCaption: investment.quantityStatus !== "verified"
        ? "Historical quantity unverified"
        : reasons.length ? reasons[0] : value == null ? "Dated valuation unavailable" : undefined,
      incompleteHistoricalCoverage: unavailable,
      // Historical positions are read-only. In particular, do not open the
      // current holding detail dialog, which loads present-day trade history.
      onClick: () => undefined,
    } satisfies ChevronRow & {
      companyName: string;
      sector: string;
      scopeLabel: string;
      portfolioName?: string;
      portfolioId?: string;
      ticker?: string;
      incompleteHistoricalCoverage: boolean;
    }];
  });
}

export function summarizeDirectStockDatedRows(rows: ChevronRow[]) {
  const summaries = new Map<string, {
    currency: string;
    count: number;
    valuedCount: number;
    knownValue: number;
    missingCoverage: number;
  }>();
  for (const row of rows) {
    const currency = (row.currency || "INR").toUpperCase();
    const summary = summaries.get(currency) || { currency, count: 0, valuedCount: 0, knownValue: 0, missingCoverage: 0 };
    summary.count += 1;
    if (row.currentValue == null) summary.missingCoverage += 1;
    else {
      summary.valuedCount += 1;
      summary.knownValue += row.currentValue;
    }
    if ((row as ChevronRow & { incompleteHistoricalCoverage?: boolean }).incompleteHistoricalCoverage
      && row.currentValue != null) summary.missingCoverage += 1;
    summaries.set(currency, summary);
  }
  return Array.from(summaries.values()).sort((a, b) => a.currency.localeCompare(b.currency));
}