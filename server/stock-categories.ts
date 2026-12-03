export type StockIdentity = {
  id?: string;
  quantity?: number | null;
  currency?: string | null;
  securityId?: string | null;
  isin?: string | null;
  ticker?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  rawRowJson?: unknown;
};

/** Allocations belong to an owner/security, not to each duplicate position row. */
export function stockAllocationScope<T extends StockIdentity>(holding: T, holdings: T[]) {
  const identity = assignmentIdentity(holding);
  const positions = holdings.filter(row => {
    if (stockCategoryOwnerKey(row) !== stockCategoryOwnerKey(holding) ||
      (row.currency || "INR") !== (holding.currency || "INR")) return false;
    const other = assignmentIdentity(row);
    if (identity.securityId && other.securityId) return identity.securityId === other.securityId;
    if (identity.normalizedIsin && other.normalizedIsin) return identity.normalizedIsin === other.normalizedIsin;
    return !!identity.normalizedTicker && identity.normalizedTicker === other.normalizedTicker;
  });
  return {
    positionCount: positions.length,
    quantity: positions.reduce((total, row) => total + Math.max(0, Number(row.quantity) || 0), 0),
  };
}

export function validateSharedStockAllocation(
  scope: { positionCount: number; quantity: number },
  allocations: Array<{ categoryId: string; quantity: number }>,
): string | null {
  const invalid = validateStockCategoryAllocations(scope.quantity, allocations);
  if (invalid) return invalid;
  if (scope.positionCount > 1 && allocations.length &&
    (allocations.length !== 1 || Math.abs(allocations[0].quantity - scope.quantity) > 1e-6)) {
    return "This owner has multiple positions in this stock. Assign all shares to one strategy; a partial split needs position-specific history.";
  }
  return null;
}

/** Never apply the same finite allocation independently to two positions. */
export function projectSharedStockAllocations<T extends StoredStockAssignment>(
  holding: StockIdentity, holdings: StockIdentity[], assignments: T[],
): T[] {
  const scope = stockAllocationScope(holding, holdings);
  if (scope.positionCount <= 1) return assignments;
  if (assignments.length !== 1) return [];
  const assignment = assignments[0];
  if (assignment.allocatedQuantity == null) return assignments;
  if (Math.abs(assignment.allocatedQuantity - scope.quantity) > 1e-6) return [];
  return [{ ...assignment, allocatedQuantity: Number(holding.quantity) || 0 }];
}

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