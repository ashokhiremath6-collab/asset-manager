import { assetDateToIso } from "@shared/asset-date";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import type { HistoricalHoldingValue } from "./historical-gains-valuation";
import { normalizeSecurityIsin } from "./security-master";
import { stockHoldingValuation } from "./stock-holding-performance";

/**
 * Exact saved position evidence only. No name matching, inferred zero balances,
 * purchase-cost prices or writes to the financial register.
 */
export function datedStockFallbackValue(input: {
  security: CompleteHistorySecurity; quantity: number; date: string; today: string;
  current: any[]; currentValues?: Map<string, HistoricalHoldingValue | null>;
}): HistoricalHoldingValue | null {
  const { security, quantity, date, today } = input;
  if (!security.securityKey.startsWith("holding:") || !(quantity > 0)) return null;
  const id = security.securityKey.slice(8);
  const holding = input.current.find(h => h.id === id &&
    (h.entityId || null) === security.entityId &&
    h.portfolioId === security.workingHistory?.portfolioId &&
    h.currency === security.currency && !h.workingHistoryIssue);
  if (!holding || !Number.isFinite(holding.quantity) || holding.quantity <= 0) return null;
  const securityIsin = normalizeSecurityIsin(security.workingHistory?.isin);
  const holdingIsin = normalizeSecurityIsin(holding.isin);
  if (securityIsin && holdingIsin && securityIsin !== holdingIsin) return null;
  // Explicit user approval applies to Triveni Power alone, not other securities.
  if (holdingIsin === "INE2WKE01011" && securityIsin === holdingIsin) {
    const mark = input.currentValues?.get(id);
    if (mark && mark.marketValue > 0 && Number.isFinite(mark.marketValue) &&
      assetDateToIso(mark.priceDate) === mark.priceDate && mark.priceDate <= today) {
      return {
        marketValue: quantity * mark.marketValue / holding.quantity,
        priceDate: mark.priceDate,
        source: "approved_current_stock_estimate",
      };
    }
  }
  // Other unpriced positions can use an actual earlier saved statement mark,
  // but never a future mark or acquisition cost disguised as a valuation.
  const mark = stockHoldingValuation({
    holding, currency: holding.currency, snapshotDate: holding.snapshotDate,
  });
  if (!mark.date || mark.date > date || !Number.isFinite(mark.value) || !(mark.value! > 0)) return null;
  return {
    marketValue: quantity * mark.value! / holding.quantity, priceDate: mark.date,
    source: "saved_stock_statement",
  };
}
