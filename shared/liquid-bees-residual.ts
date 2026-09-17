export function isLiquidBeesHolding(row: { name?: string | null; isin?: string | null }): boolean {
  return row.isin?.trim().toUpperCase() === "INF732E01037" ||
    /\bliquid\s*bees\b/i.test(row.name || "") ||
    /\bnippon\s+india\s+etf\s+liq(?:uid)?\b/i.test(row.name || "");
}

export function isLiquidBeesResidual(row: { name?: string | null; isin?: string | null; quantity?: number | null }): boolean {
  return isLiquidBeesHolding(row) && row.quantity != null && row.quantity > 0 && row.quantity < 1;
}