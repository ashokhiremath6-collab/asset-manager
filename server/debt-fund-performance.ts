import { and, eq, inArray, or } from "drizzle-orm";
import { assetValuationObservations, manualAssetCashFlows, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { calculatePmsXirrComparison, cashFlowScopeIssue } from "./pms-cash-flow-xirr";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";

const dateOf = (value: any) => assetDateToIso(value instanceof Date ? value.toISOString() : value);

/** Explicit one-purchase policy for Debt Funds only; never fabricate ledger rows. */
export function debtFundPerformance(fund: any, flows: any[] = [], valuations: any[] = [], hasTrades = false) {
  const selected = selectLatestActiveManualValuation(valuations);
  const navDate = fund.valuation?.source === "nav" ? dateOf(fund.valuation.asOfDate) : null;
  const useNav = !!navDate && (!selected.latest || navDate >= selected.latest.valuationDate);
  const terminalDate = (useNav ? navDate : null) || selected.latest?.valuationDate
    || dateOf(fund.sourceAsOfDate || fund.updatedAt);
  const currentValue = selected.latest && !useNav ? Number(selected.latest.amount) : fund.currentValue;
  const basis = flows.length ? "Recorded cash flows" : "One-time purchase";
  const unavailable = (reason: string) => ({
    reportedXirr: null, calculatedXirr: null, rateUnit: "fraction" as const,
    calculationStatus: "incomplete" as const, unavailableReason: reason,
    asOfDate: terminalDate, basis,
  });
  if (selected.malformed) return unavailable("Correct the invalid dated valuation before calculating XIRR.");
  const valuationIssue = selected.latest ? cashFlowScopeIssue({
    ...selected.latest, date: selected.latest.valuationDate, type: "VALUATION", amount: Number(selected.latest.amount),
  }, { currency: "INR", entityId: fund.entityId || null }) : null;
  if (valuationIssue) return unavailable(valuationIssue);
  if (hasTrades) return unavailable("Recorded trades or redemptions require reconciled cash-flow history; a one-time purchase return would be misleading.");
  if (!terminalDate || currentValue == null || !Number.isFinite(Number(currentValue)) || Number(currentValue) < 0) {
    return unavailable("A valid dated current valuation is required.");
  }
  const purchaseDate = dateOf(fund.purchaseDate);
  if (!flows.length && (!purchaseDate || purchaseDate >= terminalDate
    || fund.investedAmount == null || !Number.isFinite(Number(fund.investedAmount)) || Number(fund.investedAmount) <= 0)) {
    return unavailable("A positive invested amount and a purchase date before the valuation date are required.");
  }
  const comparison = calculatePmsXirrComparison({
    scope: { currency: "INR", entityId: fund.entityId || null },
    flows: flows.length ? flows.map(flow => ({
      ...flow, amount: Number(flow.amount),
      grossAmount: flow.grossAmount == null ? null : Number(flow.grossAmount),
    })) : [{ date: purchaseDate!, amount: Number(fund.investedAmount), type: "INVESTMENT" }],
    currentValue: Number(currentValue), terminalDate,
  });
  if (comparison.linkageIssue) return unavailable(comparison.linkageIssue);
  if (comparison.calculatedXirr == null) return unavailable(
    flows.length
      ? "The recorded cash flows cannot support XIRR. Check the opening investment, dates and amounts; the one-time assumption is not used when history exists."
      : "These purchase and valuation amounts cannot produce a valid XIRR.",
  );
  return {
    ...comparison, rateUnit: "fraction" as const, calculationStatus: "ok" as const,
    unavailableReason: null, asOfDate: terminalDate, basis, terminalValue: Number(currentValue),
  };
}

/** Three tenant-scoped reads for the complete list, not per-fund queries. */
export async function addDebtFundPerformance(tx: any, tenantId: string, funds: any[]) {
  if (!funds.length) return funds;
  const ids = funds.map(f => f.id);
  const [flows, valuations, trades] = await Promise.all([
    tx.select().from(manualAssetCashFlows).where(and(
      eq(manualAssetCashFlows.tenantId, tenantId), eq(manualAssetCashFlows.assetClass, "DEBT_FUND"),
      inArray(manualAssetCashFlows.assetId, ids),
      eq(manualAssetCashFlows.sourceType, "MANUAL"),
    )),
    tx.select().from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, tenantId), eq(assetValuationObservations.assetClass, "DEBT_FUND"),
      inArray(assetValuationObservations.assetId, ids),
      eq(assetValuationObservations.sourceType, "MANUAL"),
    )),
    tx.select({
      id: tradeTransactions.id, holdingId: tradeTransactions.appliedHoldingId,
      name: tradeTransactions.name, entityId: tradeTransactions.entityId,
    }).from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
      or(eq(tradeTransactions.portfolioType, "DEBT_FUND"), eq(tradeTransactions.assetType, "debt_fund")))),
  ]);
  return funds.map(fund => ({
    ...fund,
    performance: debtFundPerformance(fund,
      flows.filter((flow: any) => flow.assetId === fund.id),
      valuations.filter((valuation: any) => valuation.assetId === fund.id),
      trades.some((trade: any) => trade.holdingId === fund.id
        || (!trade.holdingId && trade.name === fund.fundName && trade.entityId === (fund.entityId || null)))),
  }));
}