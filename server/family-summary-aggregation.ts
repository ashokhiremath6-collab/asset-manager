import { aggregateDashboardAssetClasses } from "./dashboard-aggregation";
import { aggregateValuationMarks } from "./valuation-projection";

export type FamilyValuedAccount = {
  id: string;
  name: string;
  type: string;
  assetClass: string;
  valueInr: number;
  snapshotDate: string | null;
  fallbackEntityName: string | null;
  fallbackGroupId: string | null;
  valuationSource?: any;
  priceDate?: string | null;
  valuationStale?: boolean;
  positions: Array<{
    entityName: string | null;
    valueInr: number;
    investedValueInr: number | null;
    valuation: any;
  }>;
};

type Group = {
  id: string; name: string; isConsolidated: boolean; [key: string]: any;
};
type Member = { groupId: string; entityName: string };

/**
 * Display-only family aggregation of the asset reader's valued INR results.
 * No snapshot selection, pricing, FX conversion, record writes or estimated
 * XIRRs. Holding owners take precedence; only the provided account residual
 * uses its portfolio/primary-family fallback.
 */
export function aggregateFamilyAssetValues(
  groups: readonly Group[],
  members: readonly Member[],
  accounts: readonly FamilyValuedAccount[],
) {
  const branches = groups.filter(group => !group.isConsolidated);
  const primary = branches.find(group =>
    !["supriya", "varun"].some(name => group.name.toLowerCase().includes(name))) ?? branches[0];
  const branchIds = new Set(branches.map(group => group.id));
  const memberGroups = new Map(members.filter(member => branchIds.has(member.groupId))
    .map(member => [member.entityName.trim().toLowerCase(), member.groupId]));
  const ownerGroup = (name: string | null) =>
    name ? memberGroups.get(name.trim().toLowerCase()) : undefined;
  const buckets = new Map(branches.map(group => [group.id, {
    values: {} as Record<string, number>,
    portfolios: new Map<string, any>(),
    marks: [] as any[],
  }]));
  const unassigned: any[] = [];

  for (const account of accounts) {
    const fallback = ownerGroup(account.fallbackEntityName) ??
      (account.fallbackGroupId && branchIds.has(account.fallbackGroupId) ? account.fallbackGroupId : primary?.id);
    const add = (value: number, entityName: string | null, cost: number | null, marks: any[]) => {
      const gid = ownerGroup(entityName) ?? fallback;
      const bucket = gid ? buckets.get(gid) : undefined;
      const key = `${account.id}:${entityName ?? "unassigned"}`;
      if (!bucket) {
        unassigned.push({
          id: key, name: account.name, type: account.type, typeLabel: account.assetClass,
          currentValue: value, snapshotDate: account.snapshotDate, entityName,
          valuationSource: account.valuationSource, priceDate: account.priceDate,
          valuationStale: account.valuationStale,
          valuationCoverage: aggregateValuationMarks(marks),
          aggregateValuation: aggregateValuationMarks(marks),
        });
        return;
      }
      bucket.values[account.assetClass] = (bucket.values[account.assetClass] ?? 0) + value;
      bucket.marks.push(...marks);
      const existing = bucket.portfolios.get(key);
      if (existing) {
        existing.currentValue += value;
        existing.investedValue += cost ?? 0;
        existing.__marks.push(...marks);
      } else {
        bucket.portfolios.set(key, {
          id: key, name: account.name, type: account.type, typeLabel: account.assetClass,
          currentValue: value, investedValue: cost ?? 0,
          snapshotDate: account.snapshotDate, entityName,
          // The reader does not yet supply a verified XIRR for this owner slice.
          // Neither a weighted return, a yield nor simple gain is a substitute.
          irr: null,
          valuationSource: account.valuationSource, priceDate: account.priceDate,
          valuationStale: account.valuationStale, __marks: [...marks],
        });
      }
    };
    let positionTotal = 0;
    for (const position of account.positions) {
      positionTotal += position.valueInr;
      add(position.valueInr, position.entityName ?? account.fallbackEntityName,
        position.investedValueInr, position.valuation ? [position.valuation] : []);
    }
    const residual = account.valueInr - positionTotal;
    if (residual !== 0 || account.positions.length === 0) {
      add(residual, account.fallbackEntityName, null, []);
    }
  }

  const result = branches.map(group => {
    const bucket = buckets.get(group.id)!;
    const { totalValue } = aggregateDashboardAssetClasses(bucket.values);
    const portfolios = [...bucket.portfolios.values()].map(({ __marks, ...row }) => ({
      ...row,
      // Only supplied cost is summed. Unknown cost does not establish a gain.
      gain: null, gainPct: null,
      valuationCoverage: aggregateValuationMarks(__marks),
      aggregateValuation: aggregateValuationMarks(__marks),
    })).sort((a, b) => b.currentValue - a.currentValue);
    const assets = Object.entries(bucket.values).map(([label, value]) => ({
      type: accounts.find(account => account.assetClass === label)?.type ?? label, label, value,
    })).sort((a, b) => b.value - a.value);
    const invested = portfolios.reduce((sum, row) => sum + row.investedValue, 0);
    const coverage = aggregateValuationMarks(bucket.marks);
    return {
      ...group, totalCurrent: totalValue, totalInvested: invested,
      gain: null, gainPct: null, assets, portfolios,
      valuationCoverage: coverage, aggregateValuation: coverage,
    };
  });
  const values: Record<string, number> = {};
  for (const account of accounts) values[account.assetClass] = (values[account.assetClass] ?? 0) + account.valueInr;
  const { totalValue: knownValueInr } = aggregateDashboardAssetClasses(values);
  const consolidatedGroup = groups.find(group => group.isConsolidated);
  const consolidated = consolidatedGroup ? {
    ...consolidatedGroup,
    totalCurrent: knownValueInr,
    totalInvested: result.reduce((sum, group) => sum + group.totalInvested, 0),
    gain: null, gainPct: null, portfolios: [],
    assets: Object.entries(values).map(([label, value]) => ({
      type: accounts.find(account => account.assetClass === label)?.type ?? label, label, value,
    })).sort((a, b) => b.value - a.value),
  } : null;
  return { groups: result, consolidated, unassigned, knownValueInr };
}
