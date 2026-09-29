import { and, eq, inArray } from "drizzle-orm";
import { entities, portfolios, snapshots } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { buildAlternativesHistory } from "./alternatives-dated-history";
import { storage } from "./storage";

export async function loadAlternativesHistory(userId: string, tenantId: string,
  from: string, to: string, today: string, bridgeAsOf = false) {
  return withTenantDbContext(userId, tenantId, async tx => {
    const [alternatives, owners] = await Promise.all([
      tx.select().from(portfolios).where(and(
        eq(portfolios.tenantId, tenantId), eq(portfolios.type, "ALTERNATIVES"))),
      tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
    ]);
    const ids = alternatives.map(portfolio => portfolio.id);
    const [datedSnapshots, cashFlows] = ids.length ? await Promise.all([
      tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids)),
      Promise.all(ids.map(id => storage.getPmsCashFlows(id, tx))).then(rows => rows.flat()),
    ]) : [[], []];
    return buildAlternativesHistory({
      from, to, today, bridgeAsOf, portfolios: alternatives, snapshots: datedSnapshots, cashFlows,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])),
    });
  });
}