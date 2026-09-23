import { and, eq, inArray } from "drizzle-orm";
import { entities, pmsCashFlows, portfolios, snapshots } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { buildAlternativesHistory } from "./alternatives-dated-history";

export async function loadAlternativesHistory(userId: string, tenantId: string,
  from: string, to: string, today: string) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [alternatives, owners] = await Promise.all([
      tx.select().from(portfolios).where(and(
        eq(portfolios.tenantId, tenantId), eq(portfolios.type, "ALTERNATIVES"))),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
    ]);
    const ids = alternatives.map(portfolio => portfolio.id);
    const [datedSnapshots, cashFlows] = ids.length ? await Promise.all([
      tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids)),
      tx.select().from(pmsCashFlows).where(and(
        eq(pmsCashFlows.tenantId, tenantId), inArray(pmsCashFlows.portfolioId, ids))),
    ]) : [[], []];
    return buildAlternativesHistory({
      from, to, today, portfolios: alternatives, snapshots: datedSnapshots, cashFlows,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])),
    });
  });
}