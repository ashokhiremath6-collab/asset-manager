import { and, eq, inArray } from "drizzle-orm";
import { entities, portfolios, snapshots } from "@shared/schema";
import { withTenantDbContext } from "./tenantContext";
import { buildAlternativesHistory } from "./alternatives-dated-history";
import { storage } from "./storage";
import { nearestRecordedHistory } from "./nearest-recorded-history";
import { parseSnapshotAsOf } from "./gains-statement";
import { alternativePortfolioGroups } from "@shared/alternative-portfolio-groups";

export async function loadAlternativesHistory(userId: string, tenantId: string,
  from: string, to: string, today: string, bridgeAsOf = false, nearestStatements = false,
  allowRegisterEstimates = false) {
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
    const groups = alternativePortfolioGroups(alternatives);
    const representative = new Map(groups.flatMap(group => group.map(p => [p.id, group[0].id] as const)));
    const groupedSnapshots = datedSnapshots.map(s => ({ ...s, portfolioId: representative.get(s.portfolioId!) || s.portfolioId }));
    const groupedFlows = cashFlows.map(f => ({ ...f, portfolioId: representative.get(f.portfolioId) || f.portfolioId }));
    const build = (from: string, to: string) => buildAlternativesHistory({
      from, to, today, bridgeAsOf: nearestStatements ? false : bridgeAsOf, portfolios: groups.map(group => group[0]), snapshots: groupedSnapshots, cashFlows: groupedFlows,
      ownerNames: new Map(owners.map(owner => [owner.id, owner.name])), allowRegisterEstimates,
    });
    // Snapshots are the Alternatives engine's actual dated marks, not commitments.
    const valuations = groupedSnapshots.map(snapshot => ({
      id: snapshot.id, assetId: snapshot.portfolioId,
      valuationDate: parseSnapshotAsOf(snapshot.asOfDate), amount: snapshot.totalValue,
    })).filter(mark => !!mark.valuationDate);
    return nearestStatements ? nearestRecordedHistory({ from, to, today, valuations, build }) : build(from, to);
  });
}