/** Re-imported account statements share one investment, never one investment per upload. */
export function alternativePortfolioGroups<T extends {
  id: string; name: string; entityId?: string | null; currency?: string | null;
}>(portfolios: T[]) {
  const groups = new Map<string, T[]>();
  for (const portfolio of portfolios) {
    const key = `${portfolio.name.trim().replace(/\s+/g, " ").toUpperCase()}::${portfolio.entityId || ""}::${(portfolio.currency || "INR").trim().toUpperCase()}`;
    const group = groups.get(key) || [];
    group.push(portfolio); groups.set(key, group);
  }
  return [...groups.values()];
}
