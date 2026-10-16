import { assetDateToIso } from "@shared/asset-date";
import { calculateXIRR } from "@shared/xirr";
import type { ChevronRow } from "@/components/ChevronHoldingsTable";

export const DIRECT_STOCKS_FIRST_DATE = "2026-04-01";

export function isValidDirectStockDatedViewDate(date: string, today: string, minimum = DIRECT_STOCKS_FIRST_DATE): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    && assetDateToIso(date) === date
    && date >= minimum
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
  period?: { from: string; to: string },
): Array<ChevronRow & {
  companyName: string;
  sector: string;
  scopeLabel: string;
  portfolioName?: string;
  portfolioId?: string;
  ticker?: string;
  incompleteHistoricalCoverage: boolean;
  historicalPerformance: any;
}> {
  return (investments || []).flatMap((investment: any, index: number) => {
    if (!period && investment.closingQuantity === 0 && investment.quantityStatus === "verified") return [];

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
    const performance = investment.performance;
    const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : null;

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
      purchaseDate: performance?.purchaseDate ?? null,
      demergerAllotmentDate: metadata.demergerAllotmentDate ?? null,
      quantity,
      avgCost: finite(performance?.avgCost),
      marketPrice: price,
      priceDate: investment.endValuationDate ?? null,
      priceNote: investment.valuationEstimated
        ? "Estimated using an earlier available close"
        : investment.endValuationDate ? "Dated closing price" : "Price unavailable",
      priceStatus: investment.endValuationDate ? "statement" : "unavailable",
      purchaseValue: finite(performance?.purchaseValue),
      currentValue: value,
      gainValue: finite(performance?.unrealizedGain),
      gainPct: finite(performance?.gainPct),
      irr: finite(period ? investment.irrPct : performance?.xirrPct),
      currentHoldingsXirr: finite(performance?.currentHoldingsXirrPct),
      currentHoldingsXirrReason: performance?.currentHoldingsXirrReason,
      historicalPerformance: period ? {
        ...performance,
        periodReturnGroupId: investment.periodReturnGroupId,
        periodReturnGroupSide: investment.periodReturnGroupSide,
        periodReturnReason: investment.historyEvidenceNote,
        xirrFlows: investment.status === "ok" ? [
          { date: investment.periodStartDate || period.from, amount: -(investment.startValue || 0) },
          ...(investment.flows || []),
          { date: period.to, amount: investment.endValue || 0 },
        ] : null,
        currentHoldingsXirrReason: "Period view uses the selected start and end dates.",
        returnReasons: investment.reasons || [],
        periodStartValue: investment.startValue,
        periodStartDate: investment.periodStartDate || period.from,
        periodEstimated: !!investment.valuationEstimated || !!investment.historyEstimated,
        periodEndValue: investment.endValue,
        periodFlows: investment.flows || [],
      } : performance,
      currency,
      isin: metadata.isin ?? null,
      folio: metadata.accountId ?? null,
      entityName,
      extraFields: {
        "Period return evidence": period ? investment.historyEvidenceNote : undefined,
        Ticker: metadata.ticker,
        Portfolio: metadata.portfolioName,
        Account: metadata.accountId,
        "Source holding ID": metadata.id,
        "Realized gain": finite(performance?.realizedGain),
        "Total gain including income less fees": finite(performance?.totalGain),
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
      historicalPerformance: any;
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

/** Cash-flow aggregates for displayed positions, never weighted holding returns. */
export function directStockDatedGroupXirr(rows: ReturnType<typeof mapDirectStockDatedRows>, period = false) {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = row.groupId.startsWith("industry:") ? row.sector : row.groupId;
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return Object.fromEntries([...groups].map(([key, entries]) => {
    const mixedCurrency = new Set(entries.map(e => e.currency)).size > 1;
    // A missing unrelated position must not suppress supported period returns.
    // Keep corporate-action pairs indivisible: never include just one side.
    const pairs = new Map<string, typeof entries>();
    for (const entry of entries) {
      const id = entry.historicalPerformance?.periodReturnGroupId;
      if (id) pairs.set(id, [...(pairs.get(id) || []), entry]);
    }
    const usable = (entry: typeof entries[number]) => {
      const flows = entry.historicalPerformance?.xirrFlows;
      return Array.isArray(flows) && flows.length > 0 &&
        flows.every((f: any) => assetDateToIso(f.date) === f.date && Number.isFinite(f.amount));
    };
    const supported = period ? entries.filter(entry => {
      if (!usable(entry)) return false;
      const id = entry.historicalPerformance?.periodReturnGroupId;
      if (!id) return true;
      const pair = pairs.get(id)!;
      return pair.length === 2 && pair.every(usable) &&
        new Set(pair.map(e => e.historicalPerformance.periodReturnGroupSide)).size === 2 &&
        pair.some(e => e.historicalPerformance.periodReturnGroupSide === "SOURCE") &&
        pair.some(e => e.historicalPerformance.periodReturnGroupSide === "RECEIVING");
    }) : entries;
    const combine = (cycle: boolean) => {
      if (!supported.length || mixedCurrency || supported.some(e => !e.historicalPerformance?.xirrFlows ||
        (cycle && e.historicalPerformance?.currentHoldingsXirrReason))) return null;
      const flows = supported.flatMap(e => cycle
        ? e.historicalPerformance.currentCycleFlows : e.historicalPerformance.xirrFlows);
      const rate = calculateXIRR(flows.map((f: any) => ({
        date: new Date(`${f.date}T00:00:00Z`), amount: f.amount,
      })));
      return rate == null ? null : rate * 100;
    };
    const value = combine(false), current = combine(true);
    const reason = mixedCurrency ? "Different currencies cannot be combined without dated FX."
      : "Every displayed position requires verified dated cash flows and an ending valuation.";
    return [key, {
      status: value == null ? "unavailable" as const : "calculated" as const,
      value, reason: value == null ? reason : null,
      includedCount: supported.length,
      excludedCount: entries.length - supported.length,
      complete: supported.length === entries.length,
      estimatedCount: supported.filter(e => e.historicalPerformance?.periodEstimated).length,
      description: period ? `${supported.length < entries.length ? `Partial return: ${supported.length} positions included, ${entries.length - supported.length} excluded. ` : ""}Combined opening values, recorded period cash flows and closing values. Not an average.`
        : "Combined lifetime cash flows of the displayed positions, including their prior cycles. Not an average.",
      currentHoldingsXirr: current,
      currentHoldingsXirrReason: current == null ? reason : null,
    }];
  }));
}

/** A crossing demerger has a valid joint return, not two standalone returns. */
export function directStockDatedPairReturns(rows: ReturnType<typeof mapDirectStockDatedRows>) {
  const pairs = new Map<string, typeof rows>();
  for (const row of rows) {
    const id = row.historicalPerformance?.periodReturnGroupId;
    if (id) pairs.set(id, [...(pairs.get(id) || []), row]);
  }
  return [...pairs].flatMap(([id, entries]) => {
    const result = directStockDatedGroupXirr(entries.map(e => ({ ...e, groupId: "pair" })), true).pair;
    return result?.complete && result.value != null ? [{
      id, currency: entries[0].currency, entityName: entries[0].entityName || "Unassigned",
      names: entries.map(e => e.name).join(" + "), value: result.value,
    }] : [];
  });
}