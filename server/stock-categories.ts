export type StockIdentity = {
  securityId?: string | null;
  isin?: string | null;
  ticker?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  rawRowJson?: unknown;
};

export type StoredStockAssignment = {
  securityId: string | null;
  normalizedIsin: string | null;
  normalizedTicker: string | null;
  categoryId: string;
  categoryName?: string;
  ownerKey?: string | null;
  allocatedQuantity?: number | null;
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

export function stockCategoryOwnerKey(identity: StockIdentity): string {
  if (identity.entityId) return `id:${identity.entityId}`;
  const name = String(identity.entityName || "").trim().toLocaleUpperCase("en");
  return name && name !== "—" ? `name:${name}` : "__unassigned__";
}

function matchingIdentityAssignments<T extends StoredStockAssignment>(
  holding: StockIdentity,
  assignments: T[],
): T[] {
  if (holding.securityId) {
    const bySecurity = assignments.filter((row) => row.securityId === holding.securityId);
    if (bySecurity.length) return bySecurity;
  }
  const isin = assignmentIdentity(holding).normalizedIsin;
  if (isin) {
    const byIsin = assignments.filter((row) => row.normalizedIsin === isin);
    if (byIsin.length) return byIsin;
  }
  const ticker = normalizeStockTicker(holding.ticker);
  return ticker ? assignments.filter((row) => row.normalizedTicker === ticker) : [];
}

/** Owner-specific quantity allocations override a legacy whole-security assignment. */
export function findStockAssignments<T extends StoredStockAssignment>(
  holding: StockIdentity,
  assignments: T[],
): T[] {
  const matches = matchingIdentityAssignments(holding, assignments);
  const ownerKey = stockCategoryOwnerKey(holding);
  const ownerRows = matches.filter((row) => row.ownerKey === ownerKey);
  return ownerRows.length ? ownerRows : matches.filter((row) => !row.ownerKey);
}

/** Security master identity wins, followed only by exact ISIN then exact ticker. */
export function findStockAssignment<T extends StoredStockAssignment>(
  holding: StockIdentity,
  assignments: T[],
): T | null {
  return findStockAssignments(holding, assignments)[0] || null;
}

export function validateStockCategoryAllocations(
  ownedQuantity: number,
  allocations: Array<{ categoryId: string; quantity: number }>,
): string | null {
  if (!Number.isFinite(ownedQuantity) || ownedQuantity < 0) return "Owned quantity is invalid";
  const seen = new Set<string>();
  let total = 0;
  for (const allocation of allocations) {
    if (!allocation.categoryId || seen.has(allocation.categoryId)) return "Each strategy can appear only once";
    seen.add(allocation.categoryId);
    if (!Number.isFinite(allocation.quantity) || allocation.quantity <= 0) {
      return "Allocated quantities must be greater than zero";
    }
    total += allocation.quantity;
  }
  if (total > ownedQuantity + 1e-8) {
    return `Allocated quantity ${total} exceeds owned quantity ${ownedQuantity}`;
  }
  return null;
}

export function isStockCategoryPortfolio(type: string): boolean {
  return type === "DIRECT_EQUITY" || type === "FOREIGN_STOCKS";
}