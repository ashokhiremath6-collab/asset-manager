import { eq } from "drizzle-orm";
import { equityHoldings, equityLineHoldings, portfolios, snapshots } from "@shared/schema";
import { storage } from "./storage";
import { withTenantDbContext } from "./tenantContext";
import type { RecognitionRecord } from "./import-recognition-review";

/** Read-only, tenant-scoped suggestions; never creates global security data. */
export async function loadImportRecognitionCatalog(path: string, tenantId: string, userId: string): Promise<RecognitionRecord[]> {
  let records: any[];
  if (path.includes("/private-investments/")) records = await storage.getPrivateInvestments(undefined, tenantId);
  else if (path.includes("/private-equity/")) records = await storage.getPrivateEquityFunds(undefined, tenantId);
  else if (path.includes("/debt-funds/")) records = await storage.getDebtFunds(undefined, tenantId);
  else if (path.includes("/fixed-income/")) records = await storage.getFixedIncomeHoldings(undefined, tenantId);
  else if (path.includes("/real-estate/")) records = await storage.getRealEstateProperties(undefined, tenantId);
  else {
    records = await withTenantDbContext(userId, tenantId, async tx => {
      const [positions, lines, managers] = await Promise.all([
        tx.select({
          companyName: equityHoldings.companyName, isin: equityHoldings.isin, ticker: equityHoldings.ticker,
          entityId: equityHoldings.entityId, currency: equityHoldings.currency,
          accountId: equityHoldings.accountId,
        }).from(equityHoldings).innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
          .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
          .where(eq(portfolios.tenantId, tenantId)),
        tx.select({
          name: equityLineHoldings.name, entityName: equityLineHoldings.entityName,
        }).from(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId)),
        tx.select({
          portfolioName: portfolios.name, entityId: portfolios.entityId,
          type: portfolios.type, currency: portfolios.currency,
        }).from(portfolios).where(eq(portfolios.tenantId, tenantId)),
      ]);
      return [...positions, ...lines.map(row => ({ ...row, companyName: row.name, fundName: row.name, currency: "INR" })),
        ...managers.map(row => ({ ...row, fundName: row.portfolioName }))];
    });
  }
  // Only identity/classification evidence goes into the review fingerprint.
  // Prices changing in the background do not invalidate a name decision.
  const fields = ["companyName", "fundName", "instrumentName", "propertyName", "portfolioName", "schemeName",
    "category", "subCategory", "subcategory", "instrumentType", "assetType", "isin", "schemeCode", "ticker",
    "symbol", "policyNumber", "entityId", "entityName", "currency", "accountId"];
  const unique = new Map<string, RecognitionRecord>();
  for (const record of records) {
    const evidence = Object.fromEntries(fields.filter(field => record[field] != null).map(field => [field, record[field]]));
    unique.set(JSON.stringify(evidence), evidence);
  }
  return [...unique.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, record]) => record);
}
