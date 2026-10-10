import { calculateXIRR } from "../shared/xirr";
import { assetDateToIso } from "../shared/asset-date";
import { fullHistoryScope, reviewedFullStockHistories } from "./reviewed-full-stock-histories";

/** Attach performance after pricing; never write to the approved holding or ledger. */
export function attachReviewedPromoterXirr<T extends Record<string, any>>(
  holdings: T[], ledger: Record<string, any>[], tenantId: string,
): T[] {
  if (tenantId !== fullHistoryScope.tenantId) return holdings;
  const history = reviewedFullStockHistories[0];
  return holdings.map(holding => {
    if (holding.bucket !== "PROMOTER" || !history.holdingIds.includes(holding.id)
      || holding.tenantId !== tenantId) return holding;
    const date = assetDateToIso(holding.valuation?.asOfDate || holding.asOfDate);
    const rows = ledger.filter(row => row.reviewedScreenshotHistory === history.key
      && row.tenantId === tenantId && row.entityId === fullHistoryScope.entityId
      && row.currency === "INR" && row.isin === history.isin);
    const complete = history.receipts.every((_, ordinal) =>
      rows.some(row => row.reviewedScreenshotOrdinal === ordinal))
      && rows.every(row => !row.positionLinkBlocked && !row.correctionOfTransactionId
        && !row.reversalOfTransactionId && Number.isFinite(row.amount));
    const units = rows.reduce((sum, row) => sum
      + (row.action === "BUY" ? row.quantity : row.action === "SELL" ? -row.quantity : 0), 0);
    const usable = complete && date && rows.every(row => row.tradeDate <= date)
      && units === holding.quantity && Number.isFinite(holding.currentValue)
      && holding.currentValue >= 0;
    const rate = usable ? calculateXIRR([
      ...rows.map(row => ({ date: new Date(`${row.tradeDate}T00:00:00Z`),
        amount: row.action === "BUY" ? -row.amount : row.amount })),
      { date: new Date(`${date}T00:00:00Z`), amount: holding.currentValue },
    ]) : null;
    const irrPct = rate == null ? null : rate * 100;
    return { ...holding, irrPct, performance: {
      rateUnit: "percentage-points",
      presentation: "calculated-only",
      reportedXirr: holding.reportedXirr ?? null,
      calculatedXirr: irrPct,
      asOfDate: date,
      includedFlowCount: rows.length,
      calculationStatus: irrPct == null ? "incomplete" : "ok",
      calculationBasis: "Approved full purchase, sale and dividend history plus the displayed dated remaining value.",
      unavailableReason: irrPct == null ? "Reviewed history and dated ending value must reconcile." : null,
    } };
  });
}
