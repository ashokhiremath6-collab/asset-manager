export type DashboardActivityItem = {
  id: string; date: string; action: string; name: string; assetClass: string;
  currency: string; amount: number | null; amountInr: number | null;
  entityId?: string | null; entityName?: string | null;
  portfolioId?: string | null; accountName?: string | null;
  contractNoteImportId?: string | null; isin?: string | null; ticker?: string | null;
  source?: string; isCorrection?: boolean; isReversal?: boolean;
  fxDate?: string | null; fxRateToInr?: number | null;
};

export type DashboardActivityGroup = {
  item: DashboardActivityItem; fills: DashboardActivityItem[]; mixedFx: boolean;
};

const sumKnown = (items: DashboardActivityItem[], key: "amount" | "amountInr") =>
  items.every(item => typeof item[key] === "number" && Number.isFinite(item[key]))
    ? items.reduce((sum, item) => sum + item[key]!, 0) : null;

/** Presentation only: no matching, reconciliation, filtering or source mutation. */
export function groupDashboardActivity(items: DashboardActivityItem[]): DashboardActivityGroup[] {
  const groups: DashboardActivityGroup[] = [];
  const byTrade = new Map<string, DashboardActivityGroup>();
  for (const item of items) {
    // Legacy responses without exact source/book identity remain itemized.
    const groupable = !!item.contractNoteImportId && !!item.portfolioId && !!item.currency &&
      !item.isCorrection && !item.isReversal && (item.action === "BUY" || item.action === "SELL");
    const key = groupable ? JSON.stringify([
      item.contractNoteImportId, item.portfolioId, item.entityId || null, item.entityName || null,
      item.currency, item.date, item.action, item.assetClass,
      item.isin || null, item.ticker || null, item.name,
    ]) : null;
    const existing = key ? byTrade.get(key) : undefined;
    if (existing) existing.fills.push(item);
    else {
      const group = { item, fills: [item], mixedFx: false };
      groups.push(group);
      if (key) byTrade.set(key, group);
    }
  }
  return groups.map(group => {
    if (group.fills.length === 1) return group;
    const first = group.item;
    const mixedFx = group.fills.some(fill => fill.fxDate !== first.fxDate || fill.fxRateToInr !== first.fxRateToInr);
    return { ...group, mixedFx, item: {
      ...first, id: `contract-note-summary:${first.id}`,
      amount: sumKnown(group.fills, "amount"), amountInr: sumKnown(group.fills, "amountInr"),
      ...(mixedFx ? { fxDate: null, fxRateToInr: null } : {}),
    } };
  });
}
