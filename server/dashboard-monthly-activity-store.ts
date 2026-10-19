import { eq } from "drizzle-orm";
import * as s from "@shared/schema";
import { storage } from "./storage";

/** Tenant predicates on every native source; no per-holding queries or market requests. */
export async function loadDashboardMonthlyActivitySources(tx: any, tenantId: string) {
  const [trades, entities, portfolios, portfolioFlows, assetFlows, debt, fixed, realEstate, insurance, pe, privateRows, equityLines, manualTrades] = await Promise.all([
    storage.getTradeTransactions(tenantId, tx),
    tx.select({ id: s.entities.id, name: s.entities.name }).from(s.entities).where(eq(s.entities.tenantId, tenantId)),
    tx.select({ id: s.portfolios.id, name: s.portfolios.name, type: s.portfolios.type, entityId: s.portfolios.entityId }).from(s.portfolios).where(eq(s.portfolios.tenantId, tenantId)),
    tx.select().from(s.pmsCashFlows).where(eq(s.pmsCashFlows.tenantId, tenantId)),
    tx.select().from(s.manualAssetCashFlows).where(eq(s.manualAssetCashFlows.tenantId, tenantId)),
    tx.select({ id: s.debtFunds.id, name: s.debtFunds.fundName, entityId: s.debtFunds.entityId }).from(s.debtFunds).where(eq(s.debtFunds.tenantId, tenantId)),
    tx.select({ id: s.fixedIncomeHoldings.id, name: s.fixedIncomeHoldings.instrumentName, entityId: s.fixedIncomeHoldings.entityId, movedTo: s.fixedIncomeHoldings.reclassifiedToPortfolioId }).from(s.fixedIncomeHoldings).where(eq(s.fixedIncomeHoldings.tenantId, tenantId)),
    tx.select({ id: s.realEstateProperties.id, name: s.realEstateProperties.propertyName, entityId: s.realEstateProperties.entityId }).from(s.realEstateProperties).where(eq(s.realEstateProperties.tenantId, tenantId)),
    tx.select({ id: s.insurancePolicies.id, name: s.insurancePolicies.policyName, entityId: s.insurancePolicies.entityId }).from(s.insurancePolicies).where(eq(s.insurancePolicies.tenantId, tenantId)),
    tx.select({ id: s.privateEquityFunds.id, name: s.privateEquityFunds.fundName, entityId: s.privateEquityFunds.entityId }).from(s.privateEquityFunds).where(eq(s.privateEquityFunds.tenantId, tenantId)),
    tx.select({ id: s.privateInvestments.id, name: s.privateInvestments.companyName, entityId: s.privateInvestments.entityId }).from(s.privateInvestments).where(eq(s.privateInvestments.tenantId, tenantId)),
    tx.select({ id: s.equityLineHoldings.id, name: s.equityLineHoldings.name, bucket: s.equityLineHoldings.bucket }).from(s.equityLineHoldings).where(eq(s.equityLineHoldings.tenantId, tenantId)),
    tx.select({ transaction: s.manualTransactions, portfolio: s.manualPortfolios })
      .from(s.manualTransactions).innerJoin(s.manualPortfolios, eq(s.manualTransactions.portfolioId, s.manualPortfolios.id))
      .where(eq(s.manualPortfolios.tenantId, tenantId)),
  ]);
  const assets = [
    ...debt.map((a: any) => ({ ...a, assetClass: "DEBT_FUND" })),
    ...fixed.map((a: any) => ({ ...a, assetClass: "FIXED_INCOME",
      displayAssetClass: a.movedTo ? portfolios.find((p: any) => p.id === a.movedTo)?.type : undefined })),
    ...realEstate.map((a: any) => ({ ...a, assetClass: "REAL_ESTATE" })),
    ...insurance.map((a: any) => ({ ...a, assetClass: "INSURANCE_INVESTMENT" })),
    ...pe.map((a: any) => ({ ...a, assetClass: "PRIVATE_EQUITY" })),
    ...privateRows.map((a: any) => ({ ...a, assetClass: "PRIVATE_INVESTMENT" })),
    ...equityLines.filter((a: any) => a.bucket !== "CASH").map((a: any) => ({ ...a, assetClass: a.bucket === "IIFL" ? "IIFL" : a.bucket === "PROMOTER" ? "PROMOTER" : "SHORT_TERM_FUNDS" })),
  ];
  // Native fixed-income flows remain source-owned, not duplicated in Alternatives.
  return {
    trades: [...trades, ...manualTrades.map(({ transaction: t, portfolio: p }: any) => ({
      ...t, id: `manual:${t.id}`, tenantId, portfolioType: "My Portfolio",
      portfolioName: p.name, tradeDate: t.date, action: t.transactionType.toUpperCase(),
      amount: t.amount ?? t.quantity * t.pricePerUnit, charges: t.brokerage,
      entityId: null, entityName: null,
    }))],
    entities, portfolios, flows: [...portfolioFlows, ...assetFlows], assets,
  };
}
