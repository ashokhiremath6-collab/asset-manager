import { and, eq, inArray, desc } from "drizzle-orm";
import * as schema from "@shared/schema";
import { INVESTOR_CATEGORIES, type InvestorPosition, type InvestorCategory } from "@shared/investor-view";
import { isEquityEtfHolding } from "@shared/equity-etf";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import { overlayHoldingRows, type HoldingFamily } from "./holding-corrections";
import { isCanonicalPortfolio, projectCanonicalPortfolios, selectCanonicalSnapshot } from "./current-value-aggregation";
import { buildMfLiveNavOverlay } from "./mfLiveNav";
import { investorOwnsRow } from "./investor-access-policy";
import type { TenantDbTx } from "./tenantContext";
import { valueInvestorStocks, type InvestorStockPricing } from "./investor-stock-valuation";

const number = (value: unknown): number | null =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value : null;

// The only serializer exposed to recipients. Never spread source records,
// correction metadata, raw import evidence, account numbers, or owner objects.
export function investorPosition(
  category: InvestorCategory, row: any, fields: Partial<InvestorPosition> & { name: string },
): InvestorPosition {
  return {
    id: `${category}:${row.id}`, category, name: fields.name,
    section: fields.section || category, currency: fields.currency || row.currency || "INR",
    quantity: number(fields.quantity ?? row.quantity),
    purchaseValue: number(fields.purchaseValue), currentValue: number(fields.currentValue),
    purchaseDate: text(fields.purchaseDate), valuationDate: text(fields.valuationDate),
    reportedXirr: number(fields.reportedXirr),
    valuationBasis: fields.valuationBasis || "Last recorded value",
  };
}

export async function readInvestorPortfolio(tx: TenantDbTx, tenantId: string, entityId: string, stockPricing?: InvestorStockPricing) {
  const [entity] = await tx.select({ id: schema.entities.id, name: schema.entities.name }).from(schema.entities)
    .where(and(eq(schema.entities.tenantId, tenantId), eq(schema.entities.id, entityId)));
  if (!entity) return null;
  const positions: InvestorPosition[] = [];
  const scoped = async (table: any, family?: HoldingFamily) => {
    const rows: any[] = await tx.select().from(table).where(eq(table.tenantId, tenantId));
    const effective = family ? await overlayHoldingRows(tx, tenantId, family, rows) : rows;
    return effective.filter(row => investorOwnsRow(row, entityId));
  };
  const add = (category: InvestorCategory, row: any, fields: Partial<InvestorPosition> & { name: string }) =>
    positions.push(investorPosition(category, row, fields));

  for (const row of await scoped(schema.privateInvestments, "private_investment")) {
    add("Private Investments", row, { name: row.companyName, section: row.sector || "Other",
      purchaseValue: row.amountInvested, currentValue: row.currentValuation, purchaseDate: row.investmentDate,
      reportedXirr: row.correction ? null : row.irr });
  }
  for (const row of await scoped(schema.privateEquityFunds, "private_equity")) {
    add("Private Equity", row, { name: row.fundName, section: row.strategy || "Funds",
      purchaseValue: row.calledCapital ?? row.committedCapital, currentValue: row.nav,
      purchaseDate: row.investmentDate, reportedXirr: row.irr });
  }
  for (const row of await scoped(schema.debtFunds, "debt_fund")) {
    add("Debt Funds", row, { name: row.fundName, section: row.category || "Debt Funds",
      purchaseValue: row.investedAmount, currentValue: row.currentValue, quantity: row.units,
      purchaseDate: row.purchaseDate, valuationDate: row.sourceAsOfDate });
  }
  for (const row of await scoped(schema.fixedIncomeHoldings, "fixed_income")) {
    // Retain the fixed-income total/unit convention used in the main register.
    const cost = number(row.purchasePrice);
    const quantity = number(row.quantity);
    const purchaseValue = cost != null && quantity != null && row.faceValuePerUnit && cost <= row.faceValuePerUnit * 2
      ? cost * quantity : cost;
    add("Fixed Income", row, { name: row.instrumentName, section: row.instrumentType || "Fixed Income",
      purchaseValue, currentValue: row.currentValue, purchaseDate: row.purchaseDate });
  }
  for (const row of await scoped(schema.realEstateProperties, "real_estate")) {
    add("Real Estate", row, { name: row.propertyName, section: row.propertyType || "Properties",
      purchaseValue: row.purchasePrice, currentValue: row.currentValue, purchaseDate: row.purchaseDate });
  }
  for (const row of await scoped(schema.insurancePolicies)) {
    if (row.archivedAt) continue;
    const investment = resolvedInsurancePurpose(row) === "INVESTMENT";
    add("Insurance Policies", row, { name: row.policyName, section: investment ? "Investment-linked" : "Protection",
      currentValue: investment ? insuranceInvestmentValue(row) : null,
      purchaseDate: row.startDate, valuationBasis: investment ? "Recorded fund / surrender value" : "Protection policy — not an investment value" });
  }

  const accounts = await tx.select().from(schema.bankCashAccounts)
    .where(and(eq(schema.bankCashAccounts.tenantId, tenantId), eq(schema.bankCashAccounts.entityId, entityId)));
  if (accounts.length) {
    const balances = await tx.select().from(schema.bankCashBalances).where(and(
      eq(schema.bankCashBalances.tenantId, tenantId), inArray(schema.bankCashBalances.accountId, accounts.map(a => a.id)),
    )).orderBy(desc(schema.bankCashBalances.balanceDate), desc(schema.bankCashBalances.createdAt));
    for (const account of accounts) {
      const balance = balances.find(b => b.accountId === account.id);
      add("Bank Cash", account, { name: `${account.bankName} · ${account.accountType || "Account"}`,
        section: account.bankName, currentValue: number(balance?.latestBalance), valuationDate: balance?.balanceDate || null });
    }
  }

  // Legacy equity-line registers have free-text owner names. Accept only an
  // exact, unique tenant-local name match; never fuzzy-match or use branch scope.
  const entityNames = await tx.select({ name: schema.entities.name }).from(schema.entities).where(eq(schema.entities.tenantId, tenantId));
  const normalizeName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
  const ownerName = normalizeName(entity.name);
  if (entityNames.filter(e => normalizeName(e.name) === ownerName).length === 1) {
    const lines = await tx.select().from(schema.equityLineHoldings).where(eq(schema.equityLineHoldings.tenantId, tenantId));
    for (const row of await overlayHoldingRows(tx, tenantId, "equity_line", lines)) {
      if (!row.entityName || normalizeName(row.entityName) !== ownerName) continue;
      const category = ({ PROMOTER: "Promoter Investments", IIFL: "IIFL", STF: "Short Term Funds" } as const)[row.bucket as "PROMOTER"];
      if (!category) continue; // Legacy CASH never duplicates canonical bank balances.
      add(category, row, { name: row.name, purchaseValue: row.purchaseValue, currentValue: row.currentValue,
        purchaseDate: row.purchaseDate, reportedXirr: row.irrPct });
    }
  }

  const portfolios = (await tx.select().from(schema.portfolios).where(eq(schema.portfolios.tenantId, tenantId)))
    .filter(isCanonicalPortfolio).filter(p => ["DIRECT_EQUITY", "MUTUAL_FUND", "PMS", "ALTERNATIVES", "FOREIGN_STOCKS"].includes(p.type));
  if (portfolios.length) {
    const snapshots = await tx.select().from(schema.snapshots).where(inArray(schema.snapshots.portfolioId, portfolios.map(p => p.id)));
    const holdings = snapshots.length ? await tx.select().from(schema.equityHoldings)
      .where(inArray(schema.equityHoldings.snapshotId, snapshots.map(s => s.id))) : [];
    const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", holdings);
    const selected: any[] = [];
    for (const portfolio of portfolios) {
      const entries = snapshots.filter(s => s.portfolioId === portfolio.id)
        .map(latest => ({ latest, holdings: effective.filter(h => h.snapshotId === latest.id) }));
      const current = selectCanonicalSnapshot(portfolio, entries, new Set([entityId]), false);
      if (current) selected.push({ portfolio, ...current });
    }
    const navs = await buildMfLiveNavOverlay();
    for (const entry of projectCanonicalPortfolios(selected)) {
      const p = entry.portfolio;
      const owned = entry.holdings.filter((h: any) => !isRemovedStockHolding(h) && investorOwnsRow(h, entityId, p.entityId));
      const category: InvestorCategory = ({
        DIRECT_EQUITY: "Direct Stocks", MUTUAL_FUND: "Equity Mutual Funds",
        PMS: "PMS", ALTERNATIVES: "Alternatives", FOREIGN_STOCKS: "LRS",
      } as const)[p.type as "DIRECT_EQUITY"];
      if (["PMS", "ALTERNATIVES"].includes(p.type) && p.entityId === entityId && !entry.partial) {
        add(category, p, { name: p.name, section: p.category || category,
          purchaseValue: owned.length && owned.every((h: any) => h.purchaseValue != null)
            ? owned.reduce((sum: number, h: any) => sum + Number(h.purchaseValue), 0) : p.acquisitionCost,
          currentValue: entry.latest.totalValue, purchaseDate: p.purchaseDate,
          valuationDate: entry.latest.asOfDate, reportedXirr: entry.latest.rSI });
        continue;
      }
      const displayHoldings = p.type === "DIRECT_EQUITY" && stockPricing
        ? await valueInvestorStocks(owned, p, entry.latest.asOfDate, stockPricing) : owned;
      for (const h of displayHoldings) {
        const hit = p.type === "MUTUAL_FUND" && (h.currency || p.currency || "INR") === "INR" && h.quantity > 0 ? navs.lookup(h) : null;
        const marketPriced = h.valuation?.source === "market-close";
        add(category === "Direct Stocks" && isEquityEtfHolding(h) ? "Equity ETFs" : category, h, {
          name: h.companyName, section: p.category || category, currency: h.currency || p.currency || "INR",
          purchaseValue: h.purchaseValue, currentValue: hit ? h.quantity * hit.nav : h.currentValue,
          purchaseDate: h.purchaseDate, valuationDate: hit?.date || h.valuation?.asOfDate || entry.latest.asOfDate,
          reportedXirr: hit || marketPriced ? null : h.irr,
          valuationBasis: hit ? "Persisted AMFI NAV" : marketPriced ? "Cached dated market close" : "Last recorded statement value",
        });
      }
    }
  }
  return {
    positions,
    categories: INVESTOR_CATEGORIES.filter(category => positions.some(p => p.category === category)),
    notice: "Only records unambiguously assigned to this investment owner are shared. Values use cached dated market closes, cached AMFI NAV where matched, or the last recorded evidence when market pricing is unavailable or protected. These are not guaranteed live quotes. Statement XIRRs are not verified cash-flow returns. Unassigned records and portfolios without entity ownership are not shared.",
  };
}