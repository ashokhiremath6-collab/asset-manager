export type StockIdentity = {
  securityId?: string | null;
  isin?: string | null;
  ticker?: string | null;
  rawRowJson?: unknown;
};

export type StoredStockAssignment = {
  securityId: string | null;
  normalizedIsin: string | null;
  normalizedTicker: string | null;
  categoryId: string;
  categoryName?: string;
};

export function normalizeCategoryName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

export function normalizeStockIsin(value?: string | null): string | null {
  const normalized = value?.trim().toUpperCase() || "";
  return normalized || null;
}

export function normalizeStockTicker(value?: string | null): string | null {
  const normalized = value?.trim().toUpperCase() || "";
  return normalized || null;
}

export function assignmentIdentity(identity: StockIdentity) {
  const evidence = identity.rawRowJson && typeof identity.rawRowJson === "object"
    ? identity.rawRowJson as Record<string, unknown>
    : null;
  const evidenceIsin = typeof evidence?.ISIN === "string" ? evidence.ISIN : null;
  return {
    securityId: identity.securityId || null,
    normalizedIsin: normalizeStockIsin(identity.isin || evidenceIsin),
    normalizedTicker: normalizeStockTicker(identity.ticker),
  };
}

/** Security master identity wins, followed only by exact ISIN then exact ticker. */
export function findStockAssignment<T extends StoredStockAssignment>(
  holding: StockIdentity,
  assignments: T[],
): T | null {
  if (holding.securityId) {
    const bySecurity = assignments.find((row) => row.securityId === holding.securityId);
    if (bySecurity) return bySecurity;
  }
  const isin = assignmentIdentity(holding).normalizedIsin;
  if (isin) {
    const byIsin = assignments.find((row) => row.normalizedIsin === isin);
    if (byIsin) return byIsin;
  }
  const ticker = normalizeStockTicker(holding.ticker);
  return ticker
    ? assignments.find((row) => row.normalizedTicker === ticker) || null
    : null;
}

export function isStockCategoryPortfolio(type: string): boolean {
  return type === "DIRECT_EQUITY" || type === "FOREIGN_STOCKS";
}