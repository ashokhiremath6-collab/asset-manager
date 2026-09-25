import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import type { AssetPerformanceComparison } from "@shared/asset-performance";
import { calculateXIRR, type XirrCashFlow } from "@shared/xirr";
import { parseLenientNumber } from "./excel-parser";
import { buildHoldingLedgerCashFlows, holdingCashFlowIdentityKey, tradeCashFlowIdentityKey, selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { explicitInvestmentLinkIssue, matchesInvestmentHistoryRow } from "./investment-history-association";

type LedgerOptions = Parameters<typeof buildHoldingLedgerCashFlows>[0];
export function calculateMfHoldingPerformance(options: LedgerOptions & {
  holding: LedgerOptions["holding"] & {
    purchaseDate?: string | null; purchaseValue?: number | null; irr?: number | null;
    rawRowJson?: unknown;
    correction?: { sourceValues?: { quantity?: number | null; purchaseValue?: number | null } } | null;
  };
  currentValue: number | null;
  valuationDate: string | null;
  statementDate: string | null;
  sourceName?: string | null;
}): AssetPerformanceComparison & { calculationBasis: string; aggregateFlows: Array<{ date: string; amount: number }> | null; ledgerIds: string[] } {
  const { holding } = options;
  const terminalDate = assetDateToIso(options.valuationDate);
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? Object.entries(holding.rawRowJson) : [];
  const rowValuationDate = raw.find(([key]) => /^\s*valuation\s+date\s*$/i.test(key))?.[1];
  const sourceDate = typeof rowValuationDate === "string" ? assetDateToIso(rowValuationDate) : null;
  const sourceName = options.sourceName || "Imported holding data";
  const returnColumn = raw.find(([key]) => /^\s*x?irr\b/i.test(key))?.[0];
  let reported = typeof holding.irr === "number" && Number.isFinite(holding.irr) ? holding.irr : null;
  if (reported == null && holding.rawRowJson && typeof holding.rawRowJson === "object") {
    for (const [key, value] of Object.entries(holding.rawRowJson)) {
      if (/^\s*x?irr\b/i.test(key)) {
        reported = parseLenientNumber(value);
        if (reported != null) break;
      }
    }
  }
  const result: AssetPerformanceComparison & { calculationBasis: string; aggregateFlows: Array<{ date: string; amount: number }> | null; ledgerIds: string[] } = {
    aggregateFlows: null, ledgerIds: [],
    presentation: "calculated-only",
    rateUnit: "percentage-points", reportedXirr: reported,
    reportedAsOfDate: reported == null ? null : sourceDate,
    reportedSource: sourceName,
    reportedReturnLabel: "Imported return (unverified)",
    reportedReturnComparable: false,
    reportedSourceDetail: reported == null ? "No imported return recorded." : [
      `Source: ${sourceName}${holding.irr == null && returnColumn ? ` · Original column: ${returnColumn}` : ""}.`,
      sourceDate ? `Source row valuation: ${formatAssetDate(sourceDate)}.` : "Source row valuation date not recorded.",
      options.statementDate ? `Import snapshot: ${formatAssetDate(options.statementDate)} (not a document date).` : "",
      "Not a verified personal XIRR. This figure does not establish that an original document is stored in the vault.",
    ].filter(Boolean).join(" "),
    calculatedXirr: null, calculatedPostTaxXirr: null,
    calculationStatus: "incomplete", includedFlowCount: 0, afterValuationFlowCount: 0,
    asOfDate: terminalDate, calculationBasis: "Calculated from the currently saved investment history and dated NAV valuation. Updates when you change the saved history.",
    benchmark: {
      name: /^nippon india large cap fund\b/i.test(holding.companyName || "") ? "BSE 100 TRI" : "Official fund benchmark",
      xirr: null, asOfDate: terminalDate, matchedCashFlows: false,
      unavailableReason: "Official total-return index history is not connected. No price-index or index-fund proxy is used.",
    },
    unavailableReason: "A valid purchase date, purchase value and dated valuation are required.",
  };
  if (!terminalDate || options.currentValue == null || !Number.isFinite(options.currentValue)
    || options.currentValue < 0 || !holding.currency) return result;
   const current = selectCurrentLedgerVersions(options.transactions);
   const issue = current.map(trade => explicitInvestmentLinkIssue(trade, holding, options.portfolioId)).find(Boolean);
   if (issue) return { ...result, unavailableReason: issue };
   const active = current.filter(trade =>
     matchesInvestmentHistoryRow(trade, holding, options.portfolioId, options.allowIdentityMatch));
   result.ledgerIds = active.flatMap(trade => trade.id ? [trade.id] : []);
  const eligible = active.filter(trade => {
    const date = assetDateToIso(trade.valueDate || trade.tradeDate);
    return !date || date <= terminalDate;
  });
  result.afterValuationFlowCount = active.length - eligible.length;
  let flows: XirrCashFlow[] | null = null;
  if (active.length) {
    result.calculationBasis = "Calculated from the currently saved transactions and dated NAV valuation. Updates when you change the saved history.";
    result.unavailableReason = "The saved transactions contain a units, currency or date inconsistency. Correct the affected records to calculate XIRR.";
    if (eligible.every(trade => trade.currency?.toUpperCase() === holding.currency?.toUpperCase())) {
      flows = buildHoldingLedgerCashFlows({ ...options, transactions: eligible }, diagnostic => {
        if (diagnostic.reasonCode === "purchase_cash_flow_missing") {
          result.unavailableReason = "No purchase is linked to this holding's XIRR history. Open Reconcile history with statement and explicitly keep the existing purchase and valid redemptions. Do not re-enter them.";
        }
      });
    }
    // A source-backed holding can predate the first recorded redemption. Use
    // the original saved balance as opening evidence ONLY when every linked
    // movement follows that snapshot and the units reconcile within one
    // float32 tick (the database stores quantities as REAL). This is a
    // read-time assumption, not a newly recorded purchase transaction.
    const source = holding.correction?.sourceValues;
    const purchaseDate = assetDateToIso(holding.purchaseDate);
    const snapshotDate = assetDateToIso(options.statementDate);
    const sourceUnits = Number(source?.quantity);
    const sourceCost = Number(source?.purchaseValue);
    const sales = active.reduce((sum, trade) => sum + Number(trade.quantity), 0);
    const unitTick = sourceUnits > 0 ? 2 ** (Math.floor(Math.log2(sourceUnits)) - 23) : 0;
    const unitTolerance = Math.max(1e-6, unitTick);
    if (!flows && source && purchaseDate && snapshotDate && purchaseDate < snapshotDate
      && snapshotDate < terminalDate && sourceUnits > 0 && sourceCost > 0
      && Number.isFinite(sourceUnits) && Number.isFinite(sourceCost)
      && active.length === eligible.length
      && active.every(trade => ["SELL", "REDEMPTION"].includes(trade.action || "")
        && !!assetDateToIso(trade.tradeDate) && assetDateToIso(trade.tradeDate)! > snapshotDate
        && trade.currency?.toUpperCase() === holding.currency?.toUpperCase())
      && Number.isFinite(sales) && Number.isFinite(holding.quantity)
      && Math.abs(sourceUnits - sales - Number(holding.quantity)) <= unitTolerance) {
      flows = buildHoldingLedgerCashFlows({
        ...options, transactions: [
          { action: "BUY", appliedHoldingId: holding.id, portfolioId: options.portfolioId,
            entityId: holding.entityId, currency: holding.currency, tradeDate: purchaseDate,
            quantity: sourceUnits, amount: sourceCost },
          ...eligible,
        ], quantityTolerance: unitTolerance,
      });
      if (flows) {
        result.calculationBasis = "Calculated from the saved single-date purchase and original cost, linked redemptions, and dated NAV. The purchase is stored on the imported holding rather than as a separate transaction row.";
        result.historyReviewNote = "The imported holding supplies one opening purchase; the transaction list contains the later redemptions. No duplicate purchase was added.";
      }
    }
  } else {
    const purchaseDate = assetDateToIso(holding.purchaseDate);
    const purchaseValue = holding.purchaseValue;
    if (purchaseDate && purchaseDate < terminalDate && purchaseValue != null
      && Number.isFinite(purchaseValue) && purchaseValue > 0) {
      flows = [{ date: new Date(`${purchaseDate}T00:00:00Z`), amount: -purchaseValue }];
      result.calculationBasis = "Calculated from the saved purchase date and purchase value, plus the dated NAV valuation. Updates when you add or change transactions.";
    }
  }
  if (!flows?.length) return result;
  const withTerminal = [...flows, { date: new Date(`${terminalDate}T00:00:00Z`), amount: options.currentValue }];
  result.aggregateFlows = withTerminal.map(flow => ({ date: flow.date.toISOString().slice(0, 10), amount: flow.amount }));
  const rate = calculateXIRR(withTerminal);
  if (rate == null || !Number.isFinite(rate)) return result;
  return {
    ...result, calculatedXirr: rate * 100, calculationStatus: "ok", unavailableReason: null,
    includedFlowCount: withTerminal.length,
    variancePercentagePoints: null,
  };
}