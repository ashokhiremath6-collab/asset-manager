import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { isEquityEtfHolding } from "@shared/equity-etf";
import type { AssetPerformanceComparison } from "@shared/asset-performance";
import { calculateXIRR, type XirrCashFlow } from "@shared/xirr";
import { parseLenientNumber } from "./excel-parser";
import {
  buildHoldingLedgerCashFlows, holdingCashFlowIdentityKey, tradeCashFlowIdentityKey,
  selectCurrentLedgerVersions, selectHoldingLedgerRows, projectHoldingLedger,
} from "./holding-xirr-cashflows";
import { explicitInvestmentLinkIssue, matchesInvestmentHistoryRow } from "./investment-history-association";

type LedgerOptions = Parameters<typeof buildHoldingLedgerCashFlows>[0];
export const MF_ROUNDOFF_UNIT_LIMIT = 0.1;
export const MF_ROUNDOFF_VALUE_LIMIT_INR = 2;

export type MfPositionRoundoff = {
  savedUnits: number;
  savedValue: number;
  savedPurchaseValue: number;
  ledgerUnits: number;
  terminalDate: string;
};

type MfClosureOptions = LedgerOptions & {
  holding: LedgerOptions["holding"] & { currentValue?: number | null; purchaseValue?: number | null };
  portfolioCurrency?: string | null;
  currentValue: number | null;
};

/** A zero holding is dated by its complete exit ledger, not an older statement/NAV. */
export function qualifyMfClosedPosition(options: MfClosureOptions): { terminalDate: string; ledgerUnits: number } | null {
  if (options.holding.quantity !== 0 || options.holding.currentValue !== 0
    || options.holding.purchaseValue !== 0 || options.currentValue !== 0
    || isEquityEtfHolding({ companyName: options.holding.companyName })
    || String(options.holding.currency || "").toUpperCase() !== "INR"
    || String(options.portfolioCurrency || options.holding.currency || "").toUpperCase() !== "INR") return null;
  const closure = qualifyMfLedgerClosure(options, 1e-6);
  return closure ? { terminalDate: closure.terminalDate, ledgerUnits: closure.ledgerUnits } : null;
}

/** Approve only a fully evidenced, nearly-zero INR MF position for read-time closure. */
export function qualifyMfPositionRoundoff(options: MfClosureOptions): MfPositionRoundoff | null {
  const { holding, currentValue } = options;
  const savedUnits = Number(holding.quantity);
  const pricedValue = Number(currentValue);
  const savedValue = Number(holding.currentValue);
  const savedPurchaseValue = Number(holding.purchaseValue);
  if (isEquityEtfHolding({ companyName: holding.companyName })
    || String(holding.currency || "").toUpperCase() !== "INR"
    || String(options.portfolioCurrency || holding.currency || "").toUpperCase() !== "INR"
    || !Number.isFinite(savedUnits) || savedUnits <= 0 || savedUnits > MF_ROUNDOFF_UNIT_LIMIT
    || !Number.isFinite(pricedValue) || pricedValue <= 0 || pricedValue > MF_ROUNDOFF_VALUE_LIMIT_INR
    || !Number.isFinite(savedValue) || savedValue <= 0 || savedValue > MF_ROUNDOFF_VALUE_LIMIT_INR
    || !Number.isFinite(savedPurchaseValue) || savedPurchaseValue <= 0
    || savedPurchaseValue > MF_ROUNDOFF_VALUE_LIMIT_INR) return null;
  return qualifyMfLedgerClosure(options, MF_ROUNDOFF_UNIT_LIMIT);
}

function qualifyMfLedgerClosure(options: MfClosureOptions, unitTolerance: number): MfPositionRoundoff | null {
  const { holding } = options;
  const savedUnits = Number(holding.quantity);
  const current = selectCurrentLedgerVersions(options.transactions);
  const identity = holdingCashFlowIdentityKey(holding);
  const related = current.filter(trade =>
    trade.appliedHoldingId === holding.id
    || (trade.portfolioId === options.portfolioId
      && (trade.entityId || null) === (holding.entityId || null)
      && tradeCashFlowIdentityKey(trade) === identity));
  if (!related.length || related.some(trade =>
    explicitInvestmentLinkIssue(trade, holding, options.portfolioId)
    || trade.appliedHoldingId !== holding.id
    || trade.positionLinkBlocked
    || trade.positionLinkHistorical
    || trade.legKind === "CASH"
    || String(trade.currency || "").toUpperCase() !== "INR"
     || !["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT",
       "DIVIDEND", "INTEREST", "FEE"].includes(trade.action || ""))) {
    return null;
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  for (const trade of related) {
    if (!trade.tradeDate || !/^\d{4}-\d{2}-\d{2}$/.test(trade.tradeDate)
      || assetDateToIso(trade.tradeDate) !== trade.tradeDate
      || (trade.valueDate && assetDateToIso(trade.valueDate) !== trade.valueDate)
      || trade.tradeDate > today || (trade.valueDate && trade.valueDate > today)) return null;
    const quantity = Number(trade.quantity);
    if (!Number.isFinite(quantity)
       || (["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT"].includes(trade.action || "") && quantity <= 0)
      || (["DIVIDEND", "INTEREST", "FEE"].includes(trade.action || "") && quantity !== 0)) return null;
  }
  const ledgerOptions = { ...options, transactions: related, allowIdentityMatch: false };
  const selected = selectHoldingLedgerRows(ledgerOptions).rows;
  if (selected.length !== related.length) return null;
  const projection = projectHoldingLedger(ledgerOptions);
  if (!projection || projection.purchasedQuantity <= 0 || projection.soldQuantity <= 0
    || projection.soldQuantity < projection.purchasedQuantity - unitTolerance
    || Math.abs(projection.netQuantity) > unitTolerance
    || Math.abs(projection.netQuantity - savedUnits) > unitTolerance
    || projection.cashFlows.length !== related.length) return null;
  const terminalDate = projection.cashFlows
    .map(flow => flow.date.toISOString().slice(0, 10)).sort().at(-1);
  if (!terminalDate || terminalDate > today) return null;

  // Transactions on one date are reconciled as a daily batch. A tiny final
  // precision residual is allowed; an earlier oversell is not.
  const daily = new Map<string, number>();
  for (const trade of selected) {
    const action = trade.action || "";
    const delta = ["BUY", "SUBSCRIPTION", "SWITCH_IN"].includes(action) ? Number(trade.quantity)
      : ["SELL", "REDEMPTION", "SWITCH_OUT"].includes(action) ? -Number(trade.quantity) : 0;
    daily.set(trade.tradeDate!, (daily.get(trade.tradeDate!) || 0) + delta);
  }
  let running = 0;
  for (const [date, delta] of [...daily].sort(([a], [b]) => a.localeCompare(b))) {
    running += delta;
    if (running < -(date === terminalDate ? unitTolerance : 0.0001)) return null;
  }
  return { savedUnits, savedValue: Number(holding.currentValue), savedPurchaseValue: Number(holding.purchaseValue),
    ledgerUnits: projection.netQuantity, terminalDate };
}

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
  roundoff?: MfPositionRoundoff | null;
}): AssetPerformanceComparison & { calculationBasis: string; aggregateFlows: Array<{ date: string; amount: number }> | null; ledgerIds: string[] } {
  const { holding } = options;
  const terminalDate = options.roundoff?.terminalDate
    || qualifyMfClosedPosition(options)?.terminalDate || assetDateToIso(options.valuationDate);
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
     result.unavailableReason = "The saved transactions cannot be reconciled with this holding. Review its dated history.";
     if (eligible.every(trade => trade.currency?.toUpperCase() === holding.currency?.toUpperCase())) {
      // Large imported MF quantities are stored as REAL. Compare separately
      // recorded lots against the corrected balance within one source tick.
      const sourceUnits = Number(holding.correction?.sourceValues?.quantity);
      const quantityTolerance = options.roundoff ? MF_ROUNDOFF_UNIT_LIMIT
        : Number.isFinite(sourceUnits) && sourceUnits > 0
          ? Math.max(1e-6, 2 ** (Math.floor(Math.log2(sourceUnits)) - 23))
          : undefined;
      flows = buildHoldingLedgerCashFlows({ ...options, transactions: eligible, quantityTolerance,
        terminalUnitValue: Number(holding.quantity) > 0 && options.currentValue != null
          ? options.currentValue / Number(holding.quantity) : holding.marketPrice }, diagnostic => {
        if (diagnostic.reasonCode === "purchase_cash_flow_missing") {
           result.unavailableReason = "No purchase is linked to this holding's XIRR history. Import or reconcile the dated purchase transactions from a statement; do not duplicate the saved redemptions.";
         } else if (diagnostic.reasonCode === "terminal_quantity_mismatch"
           && diagnostic.terminalQuantity != null && diagnostic.projectedQuantity != null) {
           const units = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 3 });
           result.unavailableReason = `Saved transactions net to ${units(diagnostic.projectedQuantity)} units, but the current holding has ${units(diagnostic.terminalQuantity)} units. Reconcile the missing or incorrect transactions with a statement to calculate XIRR.`;
         } else if (diagnostic.reasonCode === "invalid_trade_date" || diagnostic.reasonCode === "invalid_cash_date") {
           result.unavailableReason = `A saved ${diagnostic.failingRow?.action || "transaction"} has an invalid date. Correct that transaction to calculate XIRR.`;
         } else if (diagnostic.reasonCode === "invalid_unit_quantity" || diagnostic.reasonCode === "invalid_cash_amount") {
           result.unavailableReason = `A saved ${diagnostic.failingRow?.action || "transaction"} on ${diagnostic.failingRow?.tradeDate || "an unknown date"} has an invalid ${diagnostic.reasonCode === "invalid_unit_quantity" ? "unit quantity" : "cash amount"}. Correct it to calculate XIRR.`;
        }
      });
     } else {
       result.unavailableReason = `Saved transactions use a different currency from this ${holding.currency} holding. Correct their currency to calculate XIRR.`;
    }
    // A position summary can aggregate several purchase lots while retaining
    // only the earliest purchase date. Never synthesize one BUY from its total.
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